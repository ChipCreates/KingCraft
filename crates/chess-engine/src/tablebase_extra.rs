//! Exact retrograde tablebase extension: KBNvK and KBBvK.
//!
//! Rust port of the former TypeScript solver
//! (`src/engine/tablebaseExtra.ts`), preserving its algorithm: canonical
//! states under the 8 board symmetries (strong king folded into the
//! a1-d1-d4 triangle), retrograde propagation with on-the-fly predecessor
//! generation. Solved lazily on first probe of a signature; each
//! signature is retained after its first solve (wdl i8 + dtm i16 over
//! 5,242,880 slots ~= 15.7 MB per signature, 31.5 MB for both, plus a
//! transient i16 out-degree array of ~= 10.5 MB while solving). Retaining
//! both avoids re-solving when probes alternate signatures; the TS solver
//! retained one and paid a full re-solve on every switch.
//!
//! Known maxima (asserted in tests): KBNvK longest mate is 33 moves
//! (DTM 66 plies), KBBvK is 19 moves (DTM 38 plies).

use crate::tablebase::{TablebaseResult, TablebaseWdl};
use chess_core::{Color, PieceKind, Position, Square};
use std::sync::OnceLock;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Pair {
    Bn,
    Bb,
}

/// Turn encoding: 0 = strong side ("white" after normalization) to move,
/// 1 = bare king ("black") to move.
#[derive(Clone, Copy, Debug)]
struct State {
    wk: u8,
    bk: u8,
    p1: u8, // bishop
    p2: u8, // knight (BN) or second bishop (BB, p1 < p2)
    turn: u8,
}

struct SolvedPair {
    pair: Pair,
    wdl: Vec<i8>,  // 0 draw/unresolved, 1 win for side to move, 2 loss
    dtm: Vec<i16>, // plies to mate, -1 = draw
    max_dtm_plies: i16,
    legal_states: usize,
}

/// Coverage + longest-mate stats; solves the signature if needed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TablebaseExtraStats {
    pub max_dtm_plies: i16,
    pub legal_states: usize,
}

static BN_TABLE: OnceLock<SolvedPair> = OnceLock::new();
static BB_TABLE: OnceLock<SolvedPair> = OnceLock::new();

const fn file_of(sq: u8) -> i32 {
    (sq % 8) as i32
}
const fn rank_of(sq: u8) -> i32 {
    (sq / 8) as i32
}
const fn sq_of(f: i32, r: i32) -> u8 {
    (r * 8 + f) as u8
}
const fn on_board(f: i32, r: i32) -> bool {
    f >= 0 && f < 8 && r >= 0 && r < 8
}
fn adjacent(a: u8, b: u8) -> bool {
    (file_of(a) - file_of(b)).abs() <= 1 && (rank_of(a) - rank_of(b)).abs() <= 1
}

// Dihedral transforms of (file, rank), as in the TS solver.
const fn transform(t: usize, f: i32, r: i32) -> (i32, i32) {
    match t {
        0 => (f, r),
        1 => (7 - f, r),
        2 => (f, 7 - r),
        3 => (7 - f, 7 - r),
        4 => (r, f),
        5 => (7 - r, f),
        6 => (r, 7 - f),
        _ => (7 - r, 7 - f),
    }
}

const TRANS_SQ: [[u8; 64]; 8] = {
    let mut table = [[0u8; 64]; 8];
    let mut t = 0;
    while t < 8 {
        let mut sq = 0u8;
        while sq < 64 {
            let (f, r) = transform(t, file_of(sq), rank_of(sq));
            table[t][sq as usize] = sq_of(f, r);
            sq += 1;
        }
        t += 1;
    }
    table
};

const KING_DELTAS: [(i32, i32); 8] = [
    (1, 0),
    (1, 1),
    (0, 1),
    (-1, 1),
    (-1, 0),
    (-1, -1),
    (0, -1),
    (1, -1),
];
const KNIGHT_DELTAS: [(i32, i32); 8] = [
    (1, 2),
    (2, 1),
    (2, -1),
    (1, -2),
    (-1, -2),
    (-2, -1),
    (-2, 1),
    (-1, 2),
];
const BISHOP_DIRS: [(i32, i32); 4] = [(1, 1), (1, -1), (-1, 1), (-1, -1)];

fn step_moves(sq: u8, deltas: &[(i32, i32); 8]) -> impl Iterator<Item = u8> + '_ {
    deltas.iter().filter_map(move |&(df, dr)| {
        let (f, r) = (file_of(sq) + df, rank_of(sq) + dr);
        on_board(f, r).then(|| sq_of(f, r))
    })
}

/// Strong-king triangle: file <= rank, file <= 3 (10 squares).
const fn in_triangle(sq: u8) -> bool {
    file_of(sq) <= rank_of(sq) && file_of(sq) <= 3
}

const TRI_IDX: [i8; 64] = {
    let mut idx = [-1i8; 64];
    let mut next = 0i8;
    let mut sq = 0u8;
    while sq < 64 {
        if in_triangle(sq) {
            idx[sq as usize] = next;
            next += 1;
        }
        sq += 1;
    }
    idx
};

// in_triangle admits 26 squares, but the canonical (lexicographically
// smallest) image always lands in the first 10 (a1-d4 triangle), which
// is all decode() can produce: TOTAL reserves 10 king slots.
const TRI_SQUARES: [u8; 26] = {
    let mut squares = [0u8; 26];
    let mut sq = 0u8;
    while sq < 64 {
        if in_triangle(sq) {
            squares[TRI_IDX[sq as usize] as usize] = sq;
        }
        sq += 1;
    }
    squares
};

const TOTAL: usize = 10 * 64 * 64 * 64 * 2;

fn index_of(s: &State) -> usize {
    ((((TRI_IDX[s.wk as usize] as usize * 64 + s.bk as usize) * 64 + s.p1 as usize) * 64
        + s.p2 as usize)
        << 1)
        | s.turn as usize
}

/// Canonical index directly from squares, allocation-free (hot path).
fn canonical_index(wk: u8, bk: u8, p1: u8, p2: u8, turn: u8, pair: Pair) -> usize {
    let mut best = u32::MAX;
    for map in &TRANS_SQ {
        let nwk = map[wk as usize];
        if TRI_IDX[nwk as usize] < 0 {
            continue;
        }
        let (mut np1, mut np2) = (map[p1 as usize], map[p2 as usize]);
        if pair == Pair::Bb && np2 < np1 {
            std::mem::swap(&mut np1, &mut np2);
        }
        let code =
            (((nwk as u32 * 64 + map[bk as usize] as u32) * 64 + np1 as u32) * 64) + np2 as u32;
        if code < best {
            best = code;
        }
    }
    let cp2 = (best & 63) as usize;
    let cp1 = ((best >> 6) & 63) as usize;
    let cbk = ((best >> 12) & 63) as usize;
    let cwk = (best >> 18) as usize;
    ((((TRI_IDX[cwk] as usize * 64 + cbk) * 64 + cp1) * 64 + cp2) << 1) | turn as usize
}

fn decode(idx: usize) -> State {
    let turn = (idx & 1) as u8;
    let rest = idx >> 1;
    State {
        wk: TRI_SQUARES[rest >> 18],
        bk: ((rest >> 12) & 63) as u8,
        p1: ((rest >> 6) & 63) as u8,
        p2: (rest & 63) as u8,
        turn,
    }
}

/// Is `sq` attacked by the bishop on `b` (blockers as given)?
fn bishop_attacks(b: u8, sq: u8, blockers: [i32; 2]) -> bool {
    let df = file_of(sq) - file_of(b);
    let dr = rank_of(sq) - rank_of(b);
    if df == 0 || df.abs() != dr.abs() {
        return false;
    }
    let (sf, sr) = (df.signum(), dr.signum());
    let (mut f, mut r) = (file_of(b) + sf, rank_of(b) + sr);
    while f != file_of(sq) || r != rank_of(sq) {
        if blockers.contains(&(sq_of(f, r) as i32)) {
            return false;
        }
        f += sf;
        r += sr;
    }
    true
}

fn knight_attacks(n: u8, sq: u8) -> bool {
    let df = (file_of(sq) - file_of(n)).abs();
    let dr = (rank_of(sq) - rank_of(n)).abs();
    (df == 1 && dr == 2) || (df == 2 && dr == 1)
}

/// Is the bare king in check in this state?
fn black_in_check(s: &State, pair: Pair) -> bool {
    if bishop_attacks(s.p1, s.bk, [s.wk as i32, s.p2 as i32]) {
        return true;
    }
    match pair {
        Pair::Bn => knight_attacks(s.p2, s.bk),
        Pair::Bb => bishop_attacks(s.p2, s.bk, [s.wk as i32, s.p1 as i32]),
    }
}

fn is_legal_state(s: &State, pair: Pair) -> bool {
    let squares = [s.wk, s.bk, s.p1, s.p2];
    for i in 0..4 {
        for j in i + 1..4 {
            if squares[i] == squares[j] {
                return false;
            }
        }
    }
    if adjacent(s.wk, s.bk) {
        return false;
    }
    if pair == Pair::Bb && s.p1 > s.p2 {
        return false;
    }
    // Side not to move may not be in check. The strong king is only
    // attacked by the bare king (adjacency, excluded above).
    if s.turn == 0 && black_in_check(s, pair) {
        return false;
    }
    true
}

struct MoveInfo {
    successors: Vec<State>,
    /// A move leaving the table to a known draw (bare king captures a minor).
    has_draw_exit: bool,
}

fn legal_successors(s: &State, pair: Pair) -> MoveInfo {
    let mut successors = Vec::new();
    let mut has_draw_exit = false;
    if s.turn == 0 {
        for to in step_moves(s.wk, &KING_DELTAS) {
            if to == s.bk || to == s.p1 || to == s.p2 || adjacent(to, s.bk) {
                continue;
            }
            successors.push(State {
                wk: to,
                turn: 1,
                ..*s
            });
        }
        // Bishop(s): (from, which) with which 1 = p1, 2 = p2.
        let bishops: [(u8, u8); 2] = match pair {
            Pair::Bn => [(s.p1, 1), (s.p1, 0)],
            Pair::Bb => [(s.p1, 1), (s.p2, 2)],
        };
        for (from, which) in bishops {
            if which == 0 {
                continue;
            }
            for (df, dr) in BISHOP_DIRS {
                let (mut f, mut r) = (file_of(from) + df, rank_of(from) + dr);
                while on_board(f, r) {
                    let to = sq_of(f, r);
                    if to == s.wk || to == s.bk || to == s.p1 || to == s.p2 {
                        break;
                    }
                    let mut next = State { turn: 1, ..*s };
                    if which == 1 {
                        next.p1 = to;
                    } else {
                        next.p2 = to;
                    }
                    if pair == Pair::Bb && next.p1 > next.p2 {
                        std::mem::swap(&mut next.p1, &mut next.p2);
                    }
                    successors.push(next);
                    f += df;
                    r += dr;
                }
            }
        }
        if pair == Pair::Bn {
            for to in step_moves(s.p2, &KNIGHT_DELTAS) {
                if to == s.wk || to == s.bk || to == s.p1 {
                    continue;
                }
                successors.push(State {
                    p2: to,
                    turn: 1,
                    ..*s
                });
            }
        }
    } else {
        // Bare king: destination must not be adjacent to wk or under attack.
        for to in step_moves(s.bk, &KING_DELTAS) {
            if to == s.wk || adjacent(to, s.wk) {
                continue;
            }
            let captures = to == s.p1 || to == s.p2;
            // Attack test on the resulting placement (captured piece removed).
            let p1 = if to == s.p1 { -1 } else { s.p1 as i32 };
            let p2 = if to == s.p2 { -1 } else { s.p2 as i32 };
            let attacked = (p1 >= 0 && bishop_attacks(p1 as u8, to, [s.wk as i32, p2]))
                || match pair {
                    Pair::Bn => p2 >= 0 && knight_attacks(p2 as u8, to),
                    Pair::Bb => p2 >= 0 && bishop_attacks(p2 as u8, to, [s.wk as i32, p1]),
                };
            if attacked {
                continue;
            }
            if captures {
                has_draw_exit = true; // KBvK / KNvK is a draw
            } else {
                successors.push(State {
                    bk: to,
                    turn: 0,
                    ..*s
                });
            }
        }
    }
    MoveInfo {
        successors,
        has_draw_exit,
    }
}

/// All in-table predecessors of a canonical state (canonicalized, deduped).
fn predecessors(s: &State, pair: Pair) -> Vec<usize> {
    let mut out: Vec<usize> = Vec::new();
    let consider = |pred: State, out: &mut Vec<usize>| {
        if is_legal_state(&pred, pair) {
            out.push(canonical_index(
                pred.wk, pred.bk, pred.p1, pred.p2, pred.turn, pair,
            ));
        }
    };
    if s.turn == 1 {
        // Strong side just moved wk / bishop / knight to its current square.
        for from in step_moves(s.wk, &KING_DELTAS) {
            if from == s.bk || from == s.p1 || from == s.p2 || adjacent(from, s.bk) {
                continue;
            }
            consider(
                State {
                    wk: from,
                    turn: 0,
                    ..*s
                },
                &mut out,
            );
        }
        let bishops: [(u8, u8); 2] = match pair {
            Pair::Bn => [(s.p1, 1), (s.p1, 0)],
            Pair::Bb => [(s.p1, 1), (s.p2, 2)],
        };
        for (to, which) in bishops {
            if which == 0 {
                continue;
            }
            for (df, dr) in BISHOP_DIRS {
                let (mut f, mut r) = (file_of(to) + df, rank_of(to) + dr);
                while on_board(f, r) {
                    let from = sq_of(f, r);
                    if from == s.wk || from == s.bk || from == s.p1 || from == s.p2 {
                        break;
                    }
                    let mut pred = State { turn: 0, ..*s };
                    if which == 1 {
                        pred.p1 = from;
                    } else {
                        pred.p2 = from;
                    }
                    if pair == Pair::Bb && pred.p1 > pred.p2 {
                        std::mem::swap(&mut pred.p1, &mut pred.p2);
                    }
                    consider(pred, &mut out);
                    f += df;
                    r += dr;
                }
            }
        }
        if pair == Pair::Bn {
            for from in step_moves(s.p2, &KNIGHT_DELTAS) {
                if from == s.wk || from == s.bk || from == s.p1 {
                    continue;
                }
                consider(
                    State {
                        p2: from,
                        turn: 0,
                        ..*s
                    },
                    &mut out,
                );
            }
        }
    } else {
        // Bare king just moved (without capture) to its current square.
        // The move must have been legal: destination (current bk) not under
        // attack in the predecessor placement — same attackers as now.
        if !black_in_check(s, pair) {
            for from in step_moves(s.bk, &KING_DELTAS) {
                if from == s.wk || from == s.p1 || from == s.p2 || adjacent(from, s.wk) {
                    continue;
                }
                consider(
                    State {
                        bk: from,
                        turn: 1,
                        ..*s
                    },
                    &mut out,
                );
            }
        }
    }
    out.sort_unstable();
    out.dedup();
    out
}

fn solve_pair(pair: Pair) -> SolvedPair {
    let mut wdl = vec![0i8; TOTAL];
    let mut dtm = vec![-1i16; TOTAL];
    // -1 = illegal/non-canonical. Distinct successors < 100, +1000 draw-exit
    // pin fits i16.
    let mut out_degree = vec![-1i16; TOTAL];
    let mut queue: Vec<u32> = Vec::new();
    let mut legal_states = 0usize;

    for idx in 0..TOTAL {
        let s = decode(idx);
        if !is_legal_state(&s, pair) {
            continue;
        }
        if canonical_index(s.wk, s.bk, s.p1, s.p2, s.turn, pair) != idx {
            continue;
        }
        legal_states += 1;
        let info = legal_successors(&s, pair);
        if info.successors.is_empty() && !info.has_draw_exit {
            if s.turn == 1 && black_in_check(&s, pair) {
                wdl[idx] = 2; // checkmated
                dtm[idx] = 0;
                queue.push(idx as u32);
            }
            // else stalemate: draw, never propagates
            out_degree[idx] = 0;
            continue;
        }
        // Count distinct canonical successors: predecessor generation
        // dedupes by canonical index, so symmetric duplicate moves must
        // decrement only once.
        let mut distinct: Vec<usize> = info
            .successors
            .iter()
            .map(|succ| canonical_index(succ.wk, succ.bk, succ.p1, succ.p2, succ.turn, pair))
            .collect();
        distinct.sort_unstable();
        distinct.dedup();
        // A draw exit means this state can never become a loss: pin
        // out_degree above any possible decrement count.
        out_degree[idx] = distinct.len() as i16 + if info.has_draw_exit { 1000 } else { 0 };
    }

    let mut head = 0usize;
    let mut max_dtm_plies = 0i16;
    while head < queue.len() {
        let idx = queue[head] as usize;
        head += 1;
        let s = decode(idx);
        for pred_idx in predecessors(&s, pair) {
            if out_degree[pred_idx] < 0 || wdl[pred_idx] != 0 {
                continue;
            }
            if wdl[idx] == 2 {
                wdl[pred_idx] = 1;
                dtm[pred_idx] = dtm[idx] + 1;
                max_dtm_plies = max_dtm_plies.max(dtm[pred_idx]);
                queue.push(pred_idx as u32);
            } else if wdl[idx] == 1 {
                out_degree[pred_idx] -= 1;
                if out_degree[pred_idx] == 0 {
                    wdl[pred_idx] = 2;
                    dtm[pred_idx] = dtm[idx] + 1;
                    max_dtm_plies = max_dtm_plies.max(dtm[pred_idx]);
                    queue.push(pred_idx as u32);
                }
            }
        }
    }

    SolvedPair {
        pair,
        wdl,
        dtm,
        max_dtm_plies,
        legal_states,
    }
}

fn solved(pair: Pair) -> &'static SolvedPair {
    match pair {
        Pair::Bn => BN_TABLE.get_or_init(|| solve_pair(Pair::Bn)),
        Pair::Bb => BB_TABLE.get_or_init(|| solve_pair(Pair::Bb)),
    }
}

/// Coverage + longest-mate stats for `KBNvK` / `KBBvK`; solves if needed.
/// `None` for other signatures.
pub fn tablebase_extra_stats(signature: &str) -> Option<TablebaseExtraStats> {
    let pair = match signature {
        "KBNvK" => Pair::Bn,
        "KBBvK" => Pair::Bb,
        _ => return None,
    };
    let solved = solved(pair);
    Some(TablebaseExtraStats {
        max_dtm_plies: solved.max_dtm_plies,
        legal_states: solved.legal_states,
    })
}

/// Normalized (pair, state) for a position, or `None` unless it is
/// KBN/KBB vs K with either color strong. The strong side becomes "white"
/// by swapping king identities and mirroring ranks when Black is strong
/// (bishop color parity and knight geometry are mirror-invariant under
/// the canonical symmetry fold).
fn normalized_state(pos: &Position) -> Option<(Pair, State)> {
    let mut wk = None;
    let mut bk = None;
    let mut white: Vec<(PieceKind, u8)> = Vec::new();
    let mut black: Vec<(PieceKind, u8)> = Vec::new();
    for sq in 0..64u8 {
        if let Some(piece) = pos.piece_at(Square(sq)) {
            match (piece.kind, piece.color) {
                (PieceKind::King, Color::White) => wk = Some(sq),
                (PieceKind::King, Color::Black) => bk = Some(sq),
                (_, Color::White) => white.push((piece.kind, sq)),
                (_, Color::Black) => black.push((piece.kind, sq)),
            }
        }
    }
    let (wk, bk) = (wk?, bk?);
    let (strong, strong_is_white) = if white.len() == 2 && black.is_empty() {
        (white, true)
    } else if black.len() == 2 && white.is_empty() {
        (black, false)
    } else {
        return None;
    };
    let mut kinds: Vec<PieceKind> = strong.iter().map(|&(k, _)| k).collect();
    kinds.sort_by_key(|k| k.san_char());
    let pair = match kinds.as_slice() {
        [PieceKind::Bishop, PieceKind::Knight] => Pair::Bn,
        [PieceKind::Bishop, PieceKind::Bishop] => Pair::Bb,
        _ => return None,
    };
    let flip = |sq: u8| {
        if strong_is_white {
            sq
        } else {
            sq_of(file_of(sq), 7 - rank_of(sq))
        }
    };
    let bishop = strong.iter().find(|&&(k, _)| k == PieceKind::Bishop)?;
    let other = strong.iter().find(|&&entry| entry != *bishop)?;
    let (mut p1, mut p2) = (flip(bishop.1), flip(other.1));
    if pair == Pair::Bb && p2 < p1 {
        std::mem::swap(&mut p1, &mut p2);
    }
    Some((
        pair,
        State {
            wk: flip(if strong_is_white { wk } else { bk }),
            bk: flip(if strong_is_white { bk } else { wk }),
            p1,
            p2,
            turn: if (pos.side_to_move == Color::White) == strong_is_white {
                0
            } else {
                1
            },
        },
    ))
}

fn lookup(solved: &SolvedPair, pair: Pair, state: &State) -> (i8, i16) {
    let idx = canonical_index(state.wk, state.bk, state.p1, state.p2, state.turn, pair);
    (solved.wdl[idx], solved.dtm[idx])
}

/// Probe KBNvK / KBBvK (either color strong). `None` for other material.
/// First probe of a signature solves it exactly and caches it.
pub fn probe_tablebase_extra(pos: &Position) -> Option<TablebaseResult> {
    let (pair, state) = normalized_state(pos)?;
    let solved = solved(pair);
    let (value, dtm) = lookup(&solved, pair, &state);
    let wdl = match value {
        1 => TablebaseWdl::Win,
        2 => TablebaseWdl::Loss,
        _ => TablebaseWdl::Draw,
    };

    // Best move by successor lookup in the real position (TS scoring).
    let mut best_san: Option<String> = None;
    let mut best_uci: Option<String> = None;
    let mut best_score = i32::MIN;
    for mv in pos.legal_moves() {
        let next = pos.make_move(mv);
        // Successor outside the table means a minor was captured: draw.
        let (succ_wdl, succ_dtm) = match normalized_state(&next) {
            Some((next_pair, next_state)) if next_pair == pair => {
                lookup(&solved, pair, &next_state)
            }
            _ => (0, -1),
        };
        let score = match succ_wdl {
            2 => 3000 - succ_dtm as i32,
            0 => 2000,
            _ => 1000 + succ_dtm as i32,
        };
        if score > best_score {
            best_score = score;
            best_san = Some(pos.move_to_san(mv));
            best_uci = Some(mv.uci());
        }
    }

    Some(TablebaseResult {
        wdl,
        dtm: if dtm >= 0 { Some(dtm) } else { None },
        best_san,
        best_uci,
        signature: match pair {
            Pair::Bn => "KBNvK".to_string(),
            Pair::Bb => "KBBvK".to_string(),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tablebase::probe_tablebase;

    fn probe(fen: &str) -> TablebaseResult {
        let pos = Position::from_fen(fen).expect("valid test FEN");
        probe_tablebase(&pos).expect("tablebase position")
    }

    #[test]
    fn kbn_longest_mate_33_moves() {
        let stats = tablebase_extra_stats("KBNvK").expect("KBN stats");
        assert_eq!(stats.max_dtm_plies, 66);
        println!(
            "KBNvK max_dtm={} legal_states={}",
            stats.max_dtm_plies, stats.legal_states
        );
        assert!(stats.legal_states > 3_000_000);
    }

    #[test]
    fn kbb_longest_mate_19_moves() {
        let stats = tablebase_extra_stats("KBBvK").expect("KBB stats");
        assert_eq!(stats.max_dtm_plies, 38);
        println!(
            "KBBvK max_dtm={} legal_states={}",
            stats.max_dtm_plies, stats.legal_states
        );
        assert!(stats.legal_states > 0);
    }

    #[test]
    fn kbn_mate_in_1() {
        // BK a8, WK c6, Bd6, Nd7: Nb6# (WK covers b7, Bd6 covers b8).
        let r = probe("k7/3N4/1K6/1B6/8/8/8/8 w - - 0 1");
        assert_eq!(r.wdl, TablebaseWdl::Win);
        assert_eq!(r.dtm, Some(1));
        assert_eq!(r.signature, "KBNvK");
        assert!(
            r.best_san.as_deref().is_some_and(|s| s.ends_with("#")),
            "{:?}",
            r.best_san
        );
    }

    #[test]
    fn kbn_checkmated_side_to_move_loses_dtm0() {
        let r = probe("k7/3N4/1KB5/8/8/8/8/8 b - - 0 1");
        assert_eq!(r.wdl, TablebaseWdl::Loss);
        assert_eq!(r.dtm, Some(0));
        assert_eq!(r.best_san, None);
    }

    #[test]
    fn kbb_checkmated_side_to_move_loses_dtm0() {
        let r = probe("k7/1B6/1K1B4/8/8/8/8/8 b - - 0 1");
        assert_eq!(r.wdl, TablebaseWdl::Loss);
        assert_eq!(r.dtm, Some(0));
        assert_eq!(r.signature, "KBBvK");
    }

    #[test]
    fn kbb_same_colour_bishops_draw() {
        let r = probe("4k3/8/8/3B4/4B3/8/8/4K3 w - - 0 1");
        assert_eq!(r.wdl, TablebaseWdl::Draw);
        assert_eq!(r.dtm, None);
    }

    #[test]
    fn kbn_black_strong_mate_in_1() {
        // Mirror of the KBN mate-in-1 with colors swapped.
        let r = probe("8/8/8/8/1b6/1k6/3n4/K7 b - - 0 1");
        assert_eq!(r.wdl, TablebaseWdl::Win);
        assert_eq!(r.dtm, Some(1));
        assert_eq!(r.signature, "KBNvK");
    }

    #[test]
    fn unsupported_material_returns_none() {
        assert_eq!(tablebase_extra_stats("KQvK"), None);
        let pos = Position::from_fen("4k3/8/8/8/8/8/8/3QK3 w - - 0 1").unwrap();
        assert_eq!(probe_tablebase_extra(&pos), None);
    }
}
