//! Stateless iterative-deepening alpha-beta search with transposition table,
//! quiescence search, and deterministic seeded tie-breaking.
//!
//! Architecture rules:
//! - Pure stateless entry point: `search(&Position, SearchLimits, u64) -> SearchResult`.
//! - Takes explicit node and depth limits for repeatable strength across platforms/Web Workers.
//! - Returns scored candidate moves (`Vec<CandidateMove>`) with separated evaluation terms.
//! - No speculative UCI trait in v1.

use chess_core::{Move, PieceKind, Position};
use serde::{Deserialize, Serialize};

use crate::eval::{evaluate, evaluate_fast, EvalBreakdown, PIECE_VALUES};
use crate::tt::{score_from_tt, Bound, TranspositionTable};

pub const MATE_SCORE: i32 = 30_000;
pub const MATE_THRESHOLD: i32 = 29_000;
const INF: i32 = 32_000;
const MAX_PLY: usize = 64;

/// Deterministic search limits for repeatable strength.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchLimits {
    /// Maximum iterative deepening depth (clamped to `1..=32`).
    pub max_depth: u8,
    /// Hard node cap across alpha-beta + quiescence nodes (minimum 1).
    pub max_nodes: u64,
    /// Transposition table entry count (rounded up to a power of two).
    pub tt_entries: usize,
}

impl Default for SearchLimits {
    fn default() -> Self {
        Self {
            max_depth: 5,
            max_nodes: 25_000,
            tt_entries: 65_536,
        }
    }
}

impl SearchLimits {
    pub const fn with_nodes(max_nodes: u64) -> Self {
        Self {
            max_depth: 12,
            max_nodes,
            tt_entries: 65_536,
        }
    }

    pub const fn with_depth(max_depth: u8) -> Self {
        Self {
            max_depth,
            max_nodes: 500_000,
            tt_entries: 65_536,
        }
    }
}

/// A legal root move scored by search alongside its principal variation and separated eval terms.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CandidateMove {
    pub mv: Move,
    pub san: String,
    /// Search score in centipawns from the side-to-move's perspective.
    pub score_cp: i32,
    /// Mate distance in full moves if `score_cp` represents a forced mate (`+` = winning, `-` = losing).
    pub mate_in: Option<i16>,
    /// Principal variation starting with `mv`.
    pub pv: Vec<Move>,
    /// Separated static evaluation terms of the position immediately after `mv` is played.
    pub eval_after: EvalBreakdown,
}

/// Output of a stateless `search()` call.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchResult {
    pub best_move: Option<Move>,
    /// All legal moves ranked best-first with deterministic seeded tie-breaking.
    pub candidates: Vec<CandidateMove>,
    pub depth_reached: u8,
    pub nodes: u64,
    pub qnodes: u64,
    pub tt_hits: u64,
    pub seed: u64,
    /// Separated static evaluation of the root position before moving.
    pub static_eval: EvalBreakdown,
}

/// Stateless entry point for `chess-engine`.
///
/// Given a position, node/depth limits, and a seed, runs iterative deepening alpha-beta
/// search with a fresh transposition table and quiescence search, returning all scored
/// legal candidate moves ordered best-first.
pub fn search(pos: &Position, limits: SearchLimits, seed: u64) -> SearchResult {
    let static_eval = evaluate(pos);
    let legal_moves = pos.legal_moves();

    if legal_moves.is_empty() {
        return SearchResult {
            best_move: None,
            candidates: Vec::new(),
            depth_reached: 0,
            nodes: 0,
            qnodes: 0,
            tt_hits: 0,
            seed,
            static_eval,
        };
    }

    let max_depth = limits.max_depth.clamp(1, 32);
    let max_nodes = limits.max_nodes.max(1);

    // Precompute deterministic per-move tie-break keys from (seed, position hash, move).
    let tie_keys: Vec<(Move, u64)> = legal_moves
        .iter()
        .map(|&mv| (mv, deterministic_move_tie_key(seed, pos.hash, mv)))
        .collect();

    let mut ctx = SearchContext {
        tt: TranspositionTable::new(limits.tt_entries),
        killers: [[None; 2]; MAX_PLY],
        history: [[0i32; 64]; 64],
        nodes: 0,
        qnodes: 0,
        tt_hits: 0,
        max_nodes,
        aborted: false,
    };

    // Baseline 1-ply ordering so even tiny node caps return valid scored candidates.
    let mut best_candidates: Vec<(Move, i32, Vec<Move>)> = legal_moves
        .iter()
        .map(|&mv| {
            let next = pos.make_move(mv);
            let score = if next.legal_moves().is_empty() {
                if next.in_check() {
                    MATE_SCORE - 1
                } else {
                    0
                }
            } else {
                -evaluate_fast(&next)
            };
            (mv, score, vec![mv])
        })
        .collect();
    sort_root_scores(&mut best_candidates, &tie_keys);

    let mut depth_reached = 0u8;

    for depth in 1..=max_depth {
        if ctx.nodes >= ctx.max_nodes {
            break;
        }

        // Order root moves from the previous completed iteration.
        let ordered_root: Vec<Move> = best_candidates.iter().map(|(m, _, _)| *m).collect();
        let mut iter_scores: Vec<(Move, i32, Vec<Move>)> = Vec::with_capacity(ordered_root.len());

        for &mv in &ordered_root {
            if ctx.nodes >= ctx.max_nodes && depth > 1 {
                ctx.aborted = true;
                break;
            }
            let next = pos.make_move(mv);
            let mut child_pv = Vec::new();

            // Score every root move with a full window so downstream crates
            // (chess-opponent levels/plans and chess-tutor Level 2 30cp margin)
            // receive accurate centipawn values for all legal candidates.
            let score = -ctx.negamax(&next, depth - 1, -INF, INF, 1, &mut child_pv);
            if ctx.aborted {
                break;
            }

            let mut pv = Vec::with_capacity(child_pv.len() + 1);
            pv.push(mv);
            pv.extend(child_pv);
            iter_scores.push((mv, score, pv));
        }

        if !ctx.aborted && iter_scores.len() == ordered_root.len() {
            sort_root_scores(&mut iter_scores, &tie_keys);
            if let Some(&(best_mv, best_sc, _)) = iter_scores.first() {
                ctx.tt
                    .store(pos.hash, depth, best_sc, 0, Bound::Exact, Some(best_mv));
            }
            best_candidates = iter_scores;
            depth_reached = depth;

            // Stop deepening early if a forced mate is already proven at the root.
            if let Some(&(_, top_score, _)) = best_candidates.first() {
                if top_score.abs() > MATE_THRESHOLD {
                    break;
                }
            }
        } else {
            break;
        }
    }

    let candidates: Vec<CandidateMove> = best_candidates
        .into_iter()
        .map(|(mv, score_cp, pv)| {
            let after = pos.make_move(mv);
            CandidateMove {
                mv,
                san: pos.move_to_san(mv),
                score_cp,
                mate_in: mate_distance_moves(score_cp),
                pv,
                eval_after: evaluate(&after),
            }
        })
        .collect();

    let best_move = candidates.first().map(|c| c.mv);

    SearchResult {
        best_move,
        candidates,
        depth_reached,
        nodes: ctx.nodes,
        qnodes: ctx.qnodes,
        tt_hits: ctx.tt_hits,
        seed,
        static_eval,
    }
}

struct SearchContext {
    tt: TranspositionTable,
    killers: [[Option<Move>; 2]; MAX_PLY],
    history: [[i32; 64]; 64],
    nodes: u64,
    qnodes: u64,
    tt_hits: u64,
    max_nodes: u64,
    aborted: bool,
}

impl SearchContext {
    fn negamax(
        &mut self,
        pos: &Position,
        mut depth: u8,
        mut alpha: i32,
        beta: i32,
        ply: u16,
        pv: &mut Vec<Move>,
    ) -> i32 {
        pv.clear();

        if self.nodes >= self.max_nodes {
            self.aborted = true;
            return 0;
        }
        self.nodes += 1;

        // Draw checks inside the search tree (50-move rule, repetition, insufficient material).
        if ply > 0
            && (pos.halfmove_clock >= 100
                || pos.is_threefold_repetition()
                || pos.is_insufficient_material())
        {
            return 0;
        }

        let in_check = pos.in_check();
        if in_check && (ply as usize) < MAX_PLY - 4 && depth < 16 {
            // Check extension prevents horizon blindness on forcing check sequences.
            depth += 1;
        }

        if depth == 0 || (ply as usize) >= MAX_PLY - 1 {
            return self.quiescence(pos, alpha, beta, ply);
        }

        let orig_alpha = alpha;
        let mut tt_move: Option<Move> = None;

        if let Some(entry) = self.tt.probe(pos.hash) {
            self.tt_hits += 1;
            tt_move = entry.best_move;
            if entry.depth >= depth {
                let tt_score = score_from_tt(entry.score, ply);
                match entry.bound {
                    Bound::Exact => return tt_score,
                    Bound::Lower => {
                        if tt_score >= beta {
                            return tt_score;
                        }
                        if tt_score > alpha {
                            alpha = tt_score;
                        }
                    }
                    Bound::Upper => {
                        if tt_score <= alpha {
                            return tt_score;
                        }
                    }
                }
            }
        }

        let mut moves = pos.legal_moves();
        if moves.is_empty() {
            return if in_check {
                -MATE_SCORE + ply as i32
            } else {
                0
            };
        }

        self.order_moves(pos, &mut moves, tt_move, ply as usize);

        let mut best_score = -INF;
        let mut best_move = None;
        let mut child_pv = Vec::new();

        for mv in moves {
            let next = pos.make_move(mv);
            let score = -self.negamax(&next, depth - 1, -beta, -alpha, ply + 1, &mut child_pv);

            if self.aborted {
                return 0;
            }

            if score > best_score {
                best_score = score;
                best_move = Some(mv);

                if score > alpha {
                    alpha = score;
                    pv.clear();
                    pv.push(mv);
                    pv.extend_from_slice(&child_pv);
                }

                if alpha >= beta {
                    if !mv.is_capture && mv.promotion.is_none() {
                        let p = ply as usize;
                        if p < MAX_PLY && self.killers[p][0] != Some(mv) {
                            self.killers[p][1] = self.killers[p][0];
                            self.killers[p][0] = Some(mv);
                        }
                        let bonus = (depth as i32) * (depth as i32);
                        let h = &mut self.history[mv.from.index()][mv.to.index()];
                        *h = (*h + bonus).min(100_000);
                    }
                    break;
                }
            }
        }

        let bound = if best_score <= orig_alpha {
            Bound::Upper
        } else if best_score >= beta {
            Bound::Lower
        } else {
            Bound::Exact
        };

        self.tt
            .store(pos.hash, depth, best_score, ply, bound, best_move);
        best_score
    }

    /// Quiescence search over captures and promotions (plus full evasions when in check).
    fn quiescence(&mut self, pos: &Position, mut alpha: i32, beta: i32, ply: u16) -> i32 {
        if self.nodes >= self.max_nodes {
            self.aborted = true;
            return 0;
        }
        self.nodes += 1;
        self.qnodes += 1;

        let in_check = pos.in_check();

        if !in_check {
            let stand_pat = evaluate_fast(pos);
            if stand_pat >= beta {
                return beta;
            }
            if stand_pat > alpha {
                alpha = stand_pat;
            }
        }

        if (ply as usize) >= MAX_PLY - 1 {
            return evaluate_fast(pos);
        }

        let mut moves = if in_check {
            pos.legal_moves()
        } else {
            pos.legal_captures()
        };

        if moves.is_empty() {
            return if in_check {
                -MATE_SCORE + ply as i32
            } else {
                alpha
            };
        }

        moves.sort_by_key(|&mv| std::cmp::Reverse(score_tactical_move(pos, mv)));

        for mv in moves {
            // Simple delta pruning guard when not in check and not promoting.
            if !in_check && mv.promotion.is_none() {
                let stand_pat = evaluate_fast(pos);
                let victim_val = captured_piece_value(pos, mv);
                if stand_pat + victim_val + 200 < alpha {
                    continue;
                }
            }

            let next = pos.make_move(mv);
            let score = -self.quiescence(&next, -beta, -alpha, ply + 1);
            if self.aborted {
                return 0;
            }
            if score >= beta {
                return beta;
            }
            if score > alpha {
                alpha = score;
            }
        }

        alpha
    }

    fn order_moves(&self, pos: &Position, moves: &mut [Move], tt_move: Option<Move>, ply: usize) {
        let k0 = if ply < MAX_PLY { self.killers[ply][0] } else { None };
        let k1 = if ply < MAX_PLY { self.killers[ply][1] } else { None };

        moves.sort_by_key(|&mv| {
            let priority = if Some(mv) == tt_move {
                1_000_000
            } else if mv.is_capture || mv.promotion.is_some() {
                500_000 + score_tactical_move(pos, mv)
            } else if Some(mv) == k0 {
                400_000
            } else if Some(mv) == k1 {
                350_000
            } else {
                self.history[mv.from.index()][mv.to.index()]
            };
            std::cmp::Reverse(priority)
        });
    }
}

fn captured_piece_value(pos: &Position, mv: Move) -> i32 {
    if mv.is_en_passant {
        PIECE_VALUES[PieceKind::Pawn.index()]
    } else if let Some(victim) = pos.piece_at(mv.to) {
        PIECE_VALUES[victim.kind.index()]
    } else {
        0
    }
}

/// MVV-LVA + promotion scoring for move ordering.
fn score_tactical_move(pos: &Position, mv: Move) -> i32 {
    let victim = captured_piece_value(pos, mv);
    let attacker = pos
        .piece_at(mv.from)
        .map(|p| PIECE_VALUES[p.kind.index()])
        .unwrap_or(0);
    let promo = mv
        .promotion
        .map(|p| PIECE_VALUES[p.index()])
        .unwrap_or(0);
    victim * 10 - attacker + promo * 8
}

/// Deterministic SplitMix64 hash combining seed, position Zobrist key, and move encoding.
/// Ensures exact replayability for any `(Position, SearchLimits, seed)` triple.
fn deterministic_move_tie_key(seed: u64, pos_hash: u64, mv: Move) -> u64 {
    let encoded_mv = (mv.from.0 as u64)
        | ((mv.to.0 as u64) << 6)
        | ((mv.promotion.map(|p| p.index() as u64 + 1).unwrap_or(0)) << 12);
    let mut x = seed
        .wrapping_add(pos_hash.rotate_left(17))
        .wrapping_add(encoded_mv.wrapping_mul(0x9e37_79b9_7f4a_7c15));
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    x ^ (x >> 31)
}

fn sort_root_scores(scores: &mut [(Move, i32, Vec<Move>)], tie_keys: &[(Move, u64)]) {
    scores.sort_by(|a, b| {
        b.1.cmp(&a.1).then_with(|| {
            let ka = tie_keys.iter().find(|(m, _)| *m == a.0).map(|(_, k)| *k).unwrap_or(0);
            let kb = tie_keys.iter().find(|(m, _)| *m == b.0).map(|(_, k)| *k).unwrap_or(0);
            kb.cmp(&ka)
        })
    });
}

fn mate_distance_moves(score_cp: i32) -> Option<i16> {
    if score_cp > MATE_THRESHOLD {
        let plies = (MATE_SCORE - score_cp).max(1);
        Some(((plies + 1) / 2) as i16)
    } else if score_cp < -MATE_THRESHOLD {
        let plies = (MATE_SCORE + score_cp).max(1);
        Some(-(((plies + 1) / 2) as i16))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_back_rank_mate_in_one() {
        // Sample lesson position from Chess tutor design document.
        let pos = Position::from_fen("6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1").unwrap();
        let res = search(&pos, SearchLimits::with_depth(2), 42);
        let best = res.candidates.first().expect("has best move");
        assert_eq!(best.san, "Re8#");
        assert_eq!(best.mate_in, Some(1));
    }

    #[test]
    fn captures_hanging_queen_without_horizon_effect() {
        let pos = Position::from_fen("4k3/8/8/3q4/8/8/3R4/4K3 w - - 0 1").unwrap();
        let res = search(&pos, SearchLimits::with_depth(2), 7);
        let best = res.candidates.first().expect("has best move");
        assert_eq!(best.san, "Rxd5");
        assert!(best.score_cp > 400);
    }

    #[test]
    fn identical_seed_and_limits_are_bit_for_bit_deterministic() {
        let pos = Position::start_position();
        let limits = SearchLimits {
            max_depth: 3,
            max_nodes: 10_000,
            tt_entries: 4_096,
        };
        let a = search(&pos, limits, 12345);
        let b = search(&pos, limits, 12345);
        assert_eq!(a, b);
    }

    #[test]
    fn returns_empty_candidates_on_checkmate() {
        // Fool's mate final position
        let pos = Position::from_fen(
            "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3",
        )
        .unwrap();
        let res = search(&pos, SearchLimits::with_depth(2), 1);
        assert!(res.best_move.is_none());
        assert!(res.candidates.is_empty());
    }
}
