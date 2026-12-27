//! Stateless iterative-deepening alpha-beta search with transposition table,
//! quiescence search, and deterministic seeded tie-breaking.
//!
//! Phase D upgrades:
//! - Bounded Root Window / Smart Multi-PV (`root_window_margin`)
//! - Principal Variation Search (PVS)
//! - Static Exchange Evaluation (SEE) with X-ray slider discovery in Q-search & move ordering
//! - TT probing and storing inside Quiescence Search (depth 0)
//! - Null-Move Pruning (NMP) with non-pawn zugzwang guard
//! - Late Move Reductions (LMR) for quiet non-checking moves

use chess_core::{
    bishop_attacks, king_attacks, knight_attacks, pawn_attacks_from, rook_attacks, Color, Move,
    PieceKind, Position, Square,
};
use serde::{Deserialize, Serialize};

use crate::eval::{evaluate, evaluate_fast, EvalBreakdown, PIECE_VALUES};
use crate::tt::{score_from_tt, Bound, TranspositionTable};

pub const MATE_SCORE: i32 = 30_000;
pub const MATE_THRESHOLD: i32 = 29_000;
const INF: i32 = 32_000;
const MAX_PLY: usize = 64;

const SEE_VALUES: [i32; 6] = [100, 320, 330, 500, 900, 20_000];

/// Deterministic search limits for repeatable strength.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchLimits {
    /// Maximum iterative deepening depth (clamped to `1..=32`).
    pub max_depth: u8,
    /// Hard node cap across alpha-beta + quiescence nodes (minimum 1).
    pub max_nodes: u64,
    /// Transposition table entry count (rounded up to a power of two).
    pub tt_entries: usize,
    /// Optional bounded root window margin in centipawns.
    /// `None` scores every root move with a full window; `Some(m)` prunes root moves
    /// strictly worse than `best_root_score - m` while keeping exact scores within `m`.
    #[serde(default)]
    pub root_window_margin: Option<i32>,
}

impl Default for SearchLimits {
    fn default() -> Self {
        Self {
            max_depth: 5,
            max_nodes: 25_000,
            tt_entries: 65_536,
            root_window_margin: None,
        }
    }
}

impl SearchLimits {
    pub const fn with_nodes(max_nodes: u64) -> Self {
        Self {
            max_depth: 12,
            max_nodes,
            tt_entries: 65_536,
            root_window_margin: None,
        }
    }

    pub const fn with_depth(max_depth: u8) -> Self {
        Self {
            max_depth,
            max_nodes: 500_000,
            tt_entries: 65_536,
            root_window_margin: None,
        }
    }
}

/// A legal root move scored by search alongside its principal variation and separated eval terms.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CandidateMove {
    pub mv: Move,
    pub san: String,
    pub score_cp: i32,
    pub mate_in: Option<i16>,
    pub pv: Vec<Move>,
    pub eval_after: EvalBreakdown,
}

/// Output of a stateless `search()` call.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchResult {
    pub best_move: Option<Move>,
    pub candidates: Vec<CandidateMove>,
    pub depth_reached: u8,
    pub nodes: u64,
    pub qnodes: u64,
    pub tt_hits: u64,
    pub seed: u64,
    pub static_eval: EvalBreakdown,
}

/// Stateless entry point for `chess-engine`.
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

    let mut best_candidates: Vec<(Move, i32, Vec<Move>, bool)> = legal_moves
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
            (mv, score, vec![mv], true)
        })
        .collect();
    sort_root_scores(&mut best_candidates, &tie_keys);

    let mut depth_reached = 0u8;

    for depth in 1..=max_depth {
        if ctx.nodes >= ctx.max_nodes {
            break;
        }

        let ordered_root: Vec<Move> = best_candidates.iter().map(|(m, _, _, _)| *m).collect();
        let mut iter_scores: Vec<(Move, i32, Vec<Move>, bool)> = Vec::with_capacity(ordered_root.len());
        let mut best_root_score = -INF;

        for (i, &mv) in ordered_root.iter().enumerate() {
            if ctx.nodes >= ctx.max_nodes && depth > 1 {
                ctx.aborted = true;
                break;
            }
            let next = pos.make_move(mv);
            let mut child_pv = Vec::new();

            // Null-window/bounded results are upper bounds, not exact
            // scores; track exactness so bounds never tie with exact scores.
            let (score, exact) = match (i, limits.root_window_margin, depth) {
                (0, _, _) | (_, None, _) | (_, _, 1) => (
                    -ctx.negamax(&next, depth - 1, -INF, INF, 1, &mut child_pv, true),
                    true,
                ),
                (_, Some(_), _) if best_root_score <= -MATE_THRESHOLD => (
                    -ctx.negamax(&next, depth - 1, -INF, INF, 1, &mut child_pv, true),
                    true,
                ),
                (_, Some(0), _) => {
                    let mut sc = -ctx.negamax(
                        &next,
                        depth - 1,
                        -best_root_score - 1,
                        -best_root_score,
                        1,
                        &mut child_pv,
                        true,
                    );
                    let mut exact = false;
                    if !ctx.aborted && sc > best_root_score {
                        sc = -ctx.negamax(
                            &next,
                            depth - 1,
                            -INF,
                            -best_root_score,
                            1,
                            &mut child_pv,
                            true,
                        );
                        exact = true;
                    }
                    (sc, exact)
                }
                (_, Some(margin), _) => {
                    let floor_alpha = (best_root_score - margin - 1).max(-INF + 1);
                    let sc = -ctx.negamax(&next, depth - 1, -INF, -floor_alpha, 1, &mut child_pv, true);
                    (sc, sc > floor_alpha)
                }
            };

            if ctx.aborted {
                break;
            }
            if score > best_root_score {
                best_root_score = score;
            }

            let mut pv = Vec::with_capacity(child_pv.len() + 1);
            pv.push(mv);
            pv.extend(child_pv);
            iter_scores.push((mv, score, pv, exact));
        }

        if !ctx.aborted && iter_scores.len() == ordered_root.len() {
            sort_root_scores(&mut iter_scores, &tie_keys);
            if let Some(&(best_mv, best_sc, _, _)) = iter_scores.first() {
                ctx.tt
                    .store(pos.hash, depth, best_sc, 0, Bound::Exact, Some(best_mv));
            }
            best_candidates = iter_scores;
            depth_reached = depth;

            if let Some(&(_, top_score, _, _)) = best_candidates.first() {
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
        .map(|(mv, score_cp, pv, _exact)| {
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
        allow_null: bool,
    ) -> i32 {
        pv.clear();

        if self.nodes >= self.max_nodes {
            self.aborted = true;
            return 0;
        }
        self.nodes += 1;

        // Draw scoring: automatic draws (fivefold / 75-move / dead position)
        // are terminal 0. Claimable draws (threefold / 50-move) also score 0
        // inside search: the side to move can claim, so a node that is losing
        // for them is worth at least a draw, and standard repetition scoring
        // keeps the engine from avoiding/assuming claims incorrectly at root
        // (root claim decisions are handled by game orchestration).
        if ply > 0
            && (pos.halfmove_clock >= 100
                || pos.is_threefold_repetition()
                || pos.is_insufficient_material())
        {
            return 0;
        }

        let in_check = pos.in_check();
        if in_check && (ply as usize) < MAX_PLY - 4 && depth < 16 {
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

        // Null-Move Pruning (NMP)
        if allow_null
            && ply > 0
            && !in_check
            && depth >= 3
            && beta < MATE_THRESHOLD
            && alpha > -MATE_THRESHOLD
            && pos.has_non_pawn_material(pos.side_to_move)
        {
            let r = if depth >= 6 { 3 } else { 2 };
            let null_next = pos.make_null_move();
            let mut null_pv = Vec::new();
            let null_depth = depth.saturating_sub(1 + r);
            let null_score =
                -self.negamax(&null_next, null_depth, -beta, -beta + 1, ply + 1, &mut null_pv, false);
            if self.aborted {
                return 0;
            }
            if null_score >= beta {
                return beta;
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

        for (move_idx, mv) in moves.into_iter().enumerate() {
            let next = pos.make_move(mv);
            let score = if move_idx == 0 {
                -self.negamax(&next, depth - 1, -beta, -alpha, ply + 1, &mut child_pv, true)
            } else {
                let is_quiet = !mv.is_capture && mv.promotion.is_none();
                let gives_check = is_quiet && next.in_check();
                let mut sc = 0;
                let mut needs_full_depth_scout = true;

                // Late Move Reductions (LMR)
                if depth >= 3 && move_idx >= 3 && !in_check && is_quiet && !gives_check {
                    let reduction: u8 = if depth >= 5 && move_idx >= 8 { 2 } else { 1 };
                    let reduced_depth = depth.saturating_sub(1 + reduction).max(1);
                    sc = -self.negamax(
                        &next,
                        reduced_depth,
                        -alpha - 1,
                        -alpha,
                        ply + 1,
                        &mut child_pv,
                        true,
                    );
                    if self.aborted {
                        return 0;
                    }
                    needs_full_depth_scout = sc > alpha;
                }

                if needs_full_depth_scout {
                    // Principal Variation Search (PVS) zero-window scout
                    sc = -self.negamax(
                        &next,
                        depth - 1,
                        -alpha - 1,
                        -alpha,
                        ply + 1,
                        &mut child_pv,
                        true,
                    );
                    if self.aborted {
                        return 0;
                    }
                }

                if sc > alpha && sc < beta {
                    sc = -self.negamax(&next, depth - 1, -beta, -alpha, ply + 1, &mut child_pv, true);
                }
                sc
            };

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

    /// Quiescence search with TT probing/storing, SEE capture ordering, and losing-capture pruning.
    fn quiescence(&mut self, pos: &Position, mut alpha: i32, beta: i32, ply: u16) -> i32 {
        if self.nodes >= self.max_nodes {
            self.aborted = true;
            return 0;
        }
        self.nodes += 1;
        self.qnodes += 1;

        let orig_alpha = alpha;
        let mut tt_move: Option<Move> = None;
        if let Some(entry) = self.tt.probe(pos.hash) {
            self.tt_hits += 1;
            tt_move = entry.best_move;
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

        let in_check = pos.in_check();
        let mut stand_pat = -INF;

        if !in_check {
            stand_pat = evaluate_fast(pos);
            if stand_pat >= beta {
                self.tt.store(pos.hash, 0, stand_pat, ply, Bound::Lower, None);
                return stand_pat;
            }
            if stand_pat > alpha {
                alpha = stand_pat;
            }
        }

        if (ply as usize) >= MAX_PLY - 1 {
            return if in_check { evaluate_fast(pos) } else { stand_pat };
        }

        let moves = if in_check {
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

        let mut scored: Vec<(Move, i32, i32)> = moves
            .into_iter()
            .map(|mv| {
                let see = if !in_check { static_exchange_eval(pos, mv) } else { 0 };
                let promo_boost = mv.promotion.map(|p| PIECE_VALUES[p.index()] * 4).unwrap_or(0);
                let prio = if Some(mv) == tt_move {
                    2_000_000
                } else if !in_check {
                    promo_boost + see * 16 + score_tactical_move(pos, mv)
                } else {
                    promo_boost + score_tactical_move(pos, mv)
                };
                (mv, see, prio)
            })
            .collect();
        scored.sort_by_key(|&(_, _, prio)| std::cmp::Reverse(prio));

        let mut best_score = if in_check { -INF } else { stand_pat };
        let mut best_move = None;

        for (mv, see, _) in scored {
            if !in_check && mv.promotion.is_none() {
                if see < 0 {
                    continue;
                }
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
            if score > best_score {
                best_score = score;
                best_move = Some(mv);
                if score > alpha {
                    alpha = score;
                    if alpha >= beta {
                        self.tt.store(pos.hash, 0, best_score, ply, Bound::Lower, best_move);
                        return best_score;
                    }
                }
            }
        }

        let bound = if best_score <= orig_alpha {
            Bound::Upper
        } else {
            Bound::Exact
        };
        self.tt.store(pos.hash, 0, best_score, ply, bound, best_move);
        best_score
    }

    fn order_moves(&self, pos: &Position, moves: &mut [Move], tt_move: Option<Move>, ply: usize) {
        let k0 = if ply < MAX_PLY { self.killers[ply][0] } else { None };
        let k1 = if ply < MAX_PLY { self.killers[ply][1] } else { None };

        moves.sort_by_key(|&mv| {
            let priority = if Some(mv) == tt_move {
                2_000_000
            } else if mv.is_capture || mv.promotion.is_some() {
                let see = static_exchange_eval(pos, mv);
                if see >= 0 {
                    1_000_000 + see * 16 + score_tactical_move(pos, mv)
                } else {
                    -100_000 + see
                }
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

/// Bitboard Static Exchange Evaluation (SEE) with X-ray slider discovery.
pub fn static_exchange_eval(pos: &Position, mv: Move) -> i32 {
    if !mv.is_capture && mv.promotion.is_none() {
        return 0;
    }
    let Some(mover) = pos.piece_at(mv.from) else {
        return 0;
    };

    let mut pieces = pos.pieces;
    let mut occ = pos.all_occupied();
    let target = mv.to;
    let target_bit = target.bit();

    let mut initial_gain = 0i32;
    if mv.is_en_passant {
        initial_gain = SEE_VALUES[PieceKind::Pawn.index()];
        let cap_sq = Square(if mover.color == Color::White {
            target.0 - 8
        } else {
            target.0 + 8
        });
        let cap_bit = cap_sq.bit();
        pieces[mover.color.opposite().index()][PieceKind::Pawn.index()] &= !cap_bit;
        occ &= !cap_bit;
    } else if let Some(victim) = pos.piece_at(target) {
        initial_gain = SEE_VALUES[victim.kind.index()];
        pieces[victim.color.index()][victim.kind.index()] &= !target_bit;
    }

    let placed_kind = mv.promotion.unwrap_or(mover.kind);
    if let Some(promo) = mv.promotion {
        initial_gain += SEE_VALUES[promo.index()] - SEE_VALUES[PieceKind::Pawn.index()];
    }

    let from_bit = mv.from.bit();
    pieces[mover.color.index()][mover.kind.index()] &= !from_bit;
    occ &= !from_bit;
    occ |= target_bit;

    let mut gains = [0i32; 32];
    gains[0] = initial_gain;
    let mut depth = 1usize;
    let mut on_target_val = SEE_VALUES[placed_kind.index()];
    let mut side = mover.color.opposite();

    while depth < 31 {
        let Some((atk_bit, atk_kind)) = smallest_attacker(&pieces, occ, target, side) else {
            break;
        };
        gains[depth] = on_target_val - gains[depth - 1];
        if (-gains[depth - 1]).max(gains[depth]) < 0 {
            depth += 1;
            break;
        }
        pieces[side.index()][atk_kind.index()] &= !atk_bit;
        occ &= !atk_bit;
        on_target_val = SEE_VALUES[atk_kind.index()];
        side = side.opposite();
        depth += 1;
    }

    for i in (1..depth).rev() {
        gains[i - 1] = -((-gains[i - 1]).max(gains[i]));
    }
    gains[0]
}

fn smallest_attacker(
    pieces: &[[u64; 6]; 2],
    occ: u64,
    target: Square,
    side: Color,
) -> Option<(u64, PieceKind)> {
    let c = side.index();
    let pawns = pieces[c][PieceKind::Pawn.index()] & pawn_attacks_from(target, side.opposite());
    if pawns != 0 {
        return Some((pawns & pawns.wrapping_neg(), PieceKind::Pawn));
    }
    let knights = pieces[c][PieceKind::Knight.index()] & knight_attacks(target);
    if knights != 0 {
        return Some((knights & knights.wrapping_neg(), PieceKind::Knight));
    }
    let diag = bishop_attacks(target, occ);
    let bishops = pieces[c][PieceKind::Bishop.index()] & diag;
    if bishops != 0 {
        return Some((bishops & bishops.wrapping_neg(), PieceKind::Bishop));
    }
    let ortho = rook_attacks(target, occ);
    let rooks = pieces[c][PieceKind::Rook.index()] & ortho;
    if rooks != 0 {
        return Some((rooks & rooks.wrapping_neg(), PieceKind::Rook));
    }
    let queens = pieces[c][PieceKind::Queen.index()] & (diag | ortho);
    if queens != 0 {
        return Some((queens & queens.wrapping_neg(), PieceKind::Queen));
    }
    let kings = pieces[c][PieceKind::King.index()] & king_attacks(target);
    if kings != 0 {
        return Some((kings & kings.wrapping_neg(), PieceKind::King));
    }
    None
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

fn sort_root_scores(scores: &mut [(Move, i32, Vec<Move>, bool)], tie_keys: &[(Move, u64)]) {
    scores.sort_by(|a, b| {
        b.3.cmp(&a.3).then_with(|| b.1.cmp(&a.1)).then_with(|| {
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
            max_depth: 4,
            max_nodes: 20_000,
            tt_entries: 8_192,
            root_window_margin: Some(120),
        };
        let a = search(&pos, limits, 12345);
        let b = search(&pos, limits, 12345);
        assert_eq!(a, b);
    }

    #[test]
    fn see_flags_losing_queen_capture_into_pawn() {
        let pos = Position::from_fen("4k3/8/4p3/3p4/8/8/3Q4/4K3 w - - 0 1").unwrap();
        let mv = pos.parse_uci("d2d5").unwrap();
        assert!(static_exchange_eval(&pos, mv) < -700);
    }

    #[test]
    fn returns_empty_candidates_on_checkmate() {
        let pos = Position::from_fen(
            "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3",
        )
        .unwrap();
        let res = search(&pos, SearchLimits::with_depth(2), 1);
        assert!(res.best_move.is_none());
        assert!(res.candidates.is_empty());
    }
}
