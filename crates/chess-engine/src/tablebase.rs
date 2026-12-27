//! Exact retrograde tablebase for KQvK, KRvK, KPvK (and KB/KN draws);
//! KBNvK/KBBvK live in `tablebase_extra` and are dispatched from
//! `probe_tablebase` below.
//!
//! Rust port of the former TypeScript solver (`src/engine/tablebase.ts`),
//! preserving its algorithm, state indexing, scan/queue order, and
//! best-move scoring so WDL/DTM values match the TS-verified results.
//! Each signature is solved on first probe and cached for the process
//! lifetime. The strong side is normalized to White (the board is flipped
//! vertically when Black owns the extra piece).
//!
//! State index layout (identical to the TS version):
//! `((wk * 64 + bk) * 65 + (piece_sq + 1)) * 2 + (black_to_move as usize)`
//! where squares are 0 = a1 .. 63 = h8 and `piece_sq = -1` (index slot 0)
//! is unused padding kept for layout parity.

use chess_core::{Color, PieceKind, Position, Square};
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

/// Win/draw/loss from the perspective of the side to move.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TablebaseWdl {
    Win,
    Draw,
    Loss,
}

/// Probe result; JSON shape matches the TypeScript `TablebaseResult`
/// interface (plus `bestUci`) so the UI boundary stays unchanged.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TablebaseResult {
    pub wdl: TablebaseWdl,
    /// Plies to mate under optimal play; `None` for draws.
    pub dtm: Option<i16>,
    pub best_san: Option<String>,
    pub best_uci: Option<String>,
    pub signature: String,
}

// Internal WDL encoding, as in the TS solver:
// 0 = unknown/draw, 1 = win for side to move, 2 = loss for side to move.
const WDL_DRAW: i8 = 0;
const WDL_WIN: i8 = 1;
const WDL_LOSS: i8 = 2;

const TOTAL_STATES: usize = 64 * 64 * 65 * 2;

struct SolvedTable {
    wdl: Vec<i8>,
    /// Plies to mate; -1 = unresolved/draw, -2 = terminal draw (stalemate).
    dtm: Vec<i16>,
}

static QUEEN_TABLE: OnceLock<SolvedTable> = OnceLock::new();
static ROOK_TABLE: OnceLock<SolvedTable> = OnceLock::new();
static PAWN_TABLE: OnceLock<SolvedTable> = OnceLock::new();

fn table(kind: PieceKind) -> &'static SolvedTable {
    match kind {
        PieceKind::Queen => QUEEN_TABLE.get_or_init(|| solve(PieceKind::Queen)),
        PieceKind::Rook => ROOK_TABLE.get_or_init(|| solve(PieceKind::Rook)),
        PieceKind::Pawn => PAWN_TABLE.get_or_init(|| solve(PieceKind::Pawn)),
        _ => unreachable!("tablebase only solves KQ/KR/KP vs K"),
    }
}

fn state_index(wk: usize, bk: usize, piece_sq: usize, black_to_move: bool) -> usize {
    ((wk * 64 + bk) * 65 + (piece_sq + 1)) * 2 + black_to_move as usize
}

/// Builds the normalized position: White king, Black king, one White piece.
fn build_position(wk: usize, bk: usize, piece_sq: usize, kind: PieceKind, turn: Color) -> Position {
    let mut pieces = [[0u64; 6]; 2];
    pieces[Color::White.index()][PieceKind::King.index()] = 1u64 << wk;
    pieces[Color::Black.index()][PieceKind::King.index()] = 1u64 << bk;
    pieces[Color::White.index()][kind.index()] = 1u64 << piece_sq;
    Position {
        pieces,
        occupancy: [(1u64 << wk) | (1u64 << piece_sq), 1u64 << bk],
        side_to_move: turn,
        castling: 0,
        ep_square: None,
        halfmove_clock: 0,
        fullmove_number: 1,
        // Hash/history are unused by legal move generation and check tests,
        // the only Position operations the solver performs.
        hash: 0,
        history: Vec::new(),
    }
}

/// Extracts (white king, black king, extra piece) from a successor of a
/// normalized position. The extra piece is always White there; it is
/// `None` when the strong piece was captured (KvK draw).
fn extract_normalized(pos: &Position) -> (usize, usize, Option<(usize, PieceKind)>) {
    let wk = pos.king_square(Color::White).index();
    let bk = pos.king_square(Color::Black).index();
    let mut piece = None;
    for kind in PieceKind::ALL {
        if kind == PieceKind::King {
            continue;
        }
        let bb = pos.bitboard(Color::White, kind);
        if bb != 0 {
            piece = Some((bb.trailing_zeros() as usize, kind));
            break;
        }
    }
    (wk, bk, piece)
}

fn solve(kind: PieceKind) -> SolvedTable {
    let mut wdl = vec![WDL_DRAW; TOTAL_STATES];
    let mut dtm = vec![-1i16; TOTAL_STATES];
    let mut out_degree = vec![0i16; TOTAL_STATES];
    // Reverse edges (successor -> predecessors), collected in scan order
    // and counting-sorted below, mirroring the TS `reverse` adjacency.
    let mut edges: Vec<(u32, u32)> = Vec::new();
    let mut queue: Vec<u32> = Vec::new();

    for wk in 0..64usize {
        for bk in 0..64usize {
            if wk == bk {
                continue;
            }
            // Kings may not be adjacent.
            let df = (wk % 8).abs_diff(bk % 8);
            let dr = (wk / 8).abs_diff(bk / 8);
            if df <= 1 && dr <= 1 {
                continue;
            }
            for piece_sq in 0..64usize {
                if piece_sq == wk || piece_sq == bk {
                    continue;
                }
                if kind == PieceKind::Pawn && (piece_sq < 8 || piece_sq >= 56) {
                    continue;
                }
                for turn in [Color::White, Color::Black] {
                    let idx = state_index(wk, bk, piece_sq, turn == Color::Black);
                    let pos = build_position(wk, bk, piece_sq, kind, turn);
                    // Skip illegal states: side not to move may not be in check.
                    if pos.is_king_attacked(turn.opposite()) {
                        continue;
                    }
                    let moves = pos.legal_moves();
                    if moves.is_empty() {
                        if pos.in_check() {
                            // Checkmate: side to move loses, dtm 0.
                            wdl[idx] = WDL_LOSS;
                            dtm[idx] = 0;
                            queue.push(idx as u32);
                        } else {
                            // Stalemate: terminal draw marker. (Insufficient
                            // material cannot occur with Q/R/P on the board,
                            // so this matches the TS `gameStatus` draw arm.)
                            dtm[idx] = -2;
                        }
                        continue;
                    }
                    let mut degree: i16 = 0;
                    let mut promo_escape_less: i16 = 0;
                    for mv in moves {
                        let next = pos.make_move(mv);
                        let (nwk, nbk, npiece) = extract_normalized(&next);
                        let (npiece_sq, npiece_kind) = match npiece {
                            Some(p) => p,
                            None => {
                                // Strong piece captured: KvK draw. Counts as a
                                // move that never decrements, so the state can
                                // never become a loss.
                                degree += 1;
                                continue;
                            }
                        };
                        if npiece_kind != kind {
                            // Promotion leaves this table; KQ/KR promotion is
                            // resolved against the promoted piece's table.
                            // KB/KN promotions are known draws (the TS solver
                            // solved those tables only to read back all-draw
                            // values; the degree accounting is unchanged).
                            let (succ_wdl, succ_dtm) = match npiece_kind {
                                PieceKind::Queen | PieceKind::Rook => {
                                    let promo_table = table(npiece_kind);
                                    let succ_idx = state_index(
                                        nwk,
                                        nbk,
                                        npiece_sq,
                                        next.side_to_move == Color::Black,
                                    );
                                    (promo_table.wdl[succ_idx], promo_table.dtm[succ_idx])
                                }
                                _ => (WDL_DRAW, -1),
                            };
                            if succ_wdl == WDL_LOSS {
                                // Opponent to move is lost in the promoted
                                // table: this is a win. First such promotion
                                // wins, exactly as in the TS solver.
                                if wdl[idx] != WDL_WIN {
                                    wdl[idx] = WDL_WIN;
                                    dtm[idx] = succ_dtm + 1;
                                    queue.push(idx as u32);
                                }
                            } else if succ_wdl == WDL_WIN {
                                // Promotion walks into a position winning for
                                // the opponent: escape-less for loss detection.
                                degree += 1;
                                promo_escape_less += 1;
                            }
                            continue;
                        }
                        let succ_idx = state_index(
                            nwk,
                            nbk,
                            npiece_sq,
                            next.side_to_move == Color::Black,
                        );
                        edges.push((succ_idx as u32, idx as u32));
                        degree += 1;
                    }
                    out_degree[idx] = degree;
                    if wdl[idx] == WDL_DRAW && degree > 0 && degree == promo_escape_less {
                        wdl[idx] = WDL_LOSS;
                        dtm[idx] = 1;
                        queue.push(idx as u32);
                    }
                }
            }
        }
    }

    // Counting-sort edges by successor; stable, so each successor's
    // predecessor list keeps TS scan order.
    let mut offsets = vec![0u32; TOTAL_STATES + 1];
    for &(succ, _) in &edges {
        offsets[succ as usize + 1] += 1;
    }
    for i in 0..TOTAL_STATES {
        offsets[i + 1] += offsets[i];
    }
    let mut reverse = vec![0u32; edges.len()];
    let mut cursor = offsets[..TOTAL_STATES].to_vec();
    for &(succ, pred) in &edges {
        reverse[cursor[succ as usize] as usize] = pred;
        cursor[succ as usize] += 1;
    }
    drop(edges);
    drop(cursor);

    // Retrograde propagation.
    let mut head = 0usize;
    while head < queue.len() {
        let idx = queue[head] as usize;
        head += 1;
        for &pred_u32 in &reverse[offsets[idx] as usize..offsets[idx + 1] as usize] {
            let pred = pred_u32 as usize;
            if wdl[pred] != WDL_DRAW || dtm[pred] == -2 {
                continue;
            }
            if wdl[idx] == WDL_LOSS {
                // Predecessor can move to a position lost for the opponent.
                wdl[pred] = WDL_WIN;
                dtm[pred] = dtm[idx] + 1;
                queue.push(pred_u32);
            } else if wdl[idx] == WDL_WIN {
                out_degree[pred] -= 1;
                if out_degree[pred] == 0 {
                    wdl[pred] = WDL_LOSS;
                    dtm[pred] = dtm[idx] + 1;
                    queue.push(pred_u32);
                }
            }
        }
    }

    SolvedTable { wdl, dtm }
}

/// Probes the exact tablebase. Returns `None` unless the position is
/// KvK, K + single piece vs K, or KBN/KBB vs K.
pub fn probe_tablebase(pos: &Position) -> Option<TablebaseResult> {
    if pos.bitboard(Color::White, PieceKind::King) == 0
        || pos.bitboard(Color::Black, PieceKind::King) == 0
    {
        return None;
    }
    let wk = pos.king_square(Color::White).index();
    let bk = pos.king_square(Color::Black).index();
    let mut pieces: Vec<(PieceKind, Color, usize)> = Vec::new();
    for sq in 0..64u8 {
        if let Some(piece) = pos.piece_at(Square(sq)) {
            if piece.kind != PieceKind::King {
                pieces.push((piece.kind, piece.color, sq as usize));
            }
        }
    }
    if pieces.is_empty() {
        return Some(TablebaseResult {
            wdl: TablebaseWdl::Draw,
            dtm: None,
            best_san: None,
            best_uci: None,
            signature: "KvK".to_string(),
        });
    }
    if pieces.len() == 2 {
        // KBNvK / KBBvK exact solver (canonical symmetry retrograde).
        return crate::tablebase_extra::probe_tablebase_extra(pos);
    }
    if pieces.len() != 1 {
        return None;
    }
    let (kind, color, piece_sq) = pieces[0];
    if kind == PieceKind::Bishop || kind == PieceKind::Knight {
        return Some(TablebaseResult {
            wdl: TablebaseWdl::Draw,
            dtm: None,
            best_san: None,
            best_uci: None,
            signature: format!("K{}vK", kind.san_char()),
        });
    }
    if kind != PieceKind::Queen && kind != PieceKind::Rook && kind != PieceKind::Pawn {
        return None;
    }

    // Normalize the strong side to White by flipping the board if needed.
    let flip = color == Color::Black;
    let flip_sq = |sq: usize| if flip { (7 - sq / 8) * 8 + sq % 8 } else { sq };
    let nwk = flip_sq(if flip { bk } else { wk });
    let nbk = flip_sq(if flip { wk } else { bk });
    let npiece = flip_sq(piece_sq);
    let nblack_to_move = (pos.side_to_move == Color::Black) != flip;

    let solved = table(kind);
    let idx = state_index(nwk, nbk, npiece, nblack_to_move);
    let wdl = match solved.wdl[idx] {
        WDL_WIN => TablebaseWdl::Win,
        WDL_LOSS => TablebaseWdl::Loss,
        _ => TablebaseWdl::Draw,
    };

    // Best move: successor table lookup (no recursion), TS scoring.
    let mut best_san: Option<String> = None;
    let mut best_uci: Option<String> = None;
    let mut best_score = f64::NEG_INFINITY;
    for mv in pos.legal_moves() {
        let next = pos.make_move(mv);
        // Capture of the strong piece (KvK) scores as a draw, 2.0.
        let mut score = 2.0f64;
        let mut succ: Option<(PieceKind, Color, usize)> = None;
        let mut nwk2 = 0usize;
        let mut nbk2 = 0usize;
        for sq in 0..64u8 {
            if let Some(piece) = next.piece_at(Square(sq)) {
                match (piece.kind, piece.color) {
                    (PieceKind::King, Color::White) => nwk2 = sq as usize,
                    (PieceKind::King, Color::Black) => nbk2 = sq as usize,
                    _ => succ = Some((piece.kind, piece.color, sq as usize)),
                }
            }
        }
        if let Some((next_kind, next_color, npiece2)) = succ {
            let (succ_wdl, succ_dtm) =
                if next_kind == PieceKind::Bishop || next_kind == PieceKind::Knight {
                    (WDL_DRAW, -1)
                } else {
                    let flip2 = next_color == Color::Black;
                    let f = |sq: usize| if flip2 { (7 - sq / 8) * 8 + sq % 8 } else { sq };
                    let t = table(next_kind);
                    let succ_black_to_move = (next.side_to_move == Color::Black) != flip2;
                    let succ_idx = state_index(
                        f(if flip2 { nbk2 } else { nwk2 }),
                        f(if flip2 { nwk2 } else { nbk2 }),
                        f(npiece2),
                        succ_black_to_move,
                    );
                    (t.wdl[succ_idx], t.dtm[succ_idx])
                };
            score = match succ_wdl {
                WDL_LOSS => 3.0,
                WDL_DRAW => 2.0,
                _ => 1.0,
            };
            if succ_wdl == WDL_LOSS {
                score += (100 - succ_dtm).max(0) as f64 / 1000.0;
            }
        }
        if score > best_score {
            best_score = score;
            best_san = Some(pos.move_to_san(mv));
            best_uci = Some(mv.uci());
        }
    }

    Some(TablebaseResult {
        wdl,
        dtm: if solved.dtm[idx] >= 0 {
            Some(solved.dtm[idx])
        } else {
            None
        },
        best_san,
        best_uci,
        signature: format!("K{}vK", kind.san_char()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn probe(fen: &str) -> TablebaseResult {
        let pos = Position::from_fen(fen).expect("valid test FEN");
        probe_tablebase(&pos).expect("tablebase position")
    }

    // DTM values verified against the TypeScript solver before the port
    // (probeTablebase via tsx, 2026-12-27): KQ dtm 9, KR dtm 13, KP dtm 13.
    #[test]
    fn kq_vs_k_dtm_9() {
        let r = probe("8/8/8/4k3/8/3QK3/8/8 w - - 0 1");
        assert_eq!(r.wdl, TablebaseWdl::Win);
        assert_eq!(r.dtm, Some(9));
        assert_eq!(r.signature, "KQvK");
        assert_eq!(r.best_san.as_deref(), Some("Qd7"));
    }

    #[test]
    fn kr_vs_k_dtm_13() {
        let r = probe("8/8/8/8/3R4/5k2/8/4K3 w - - 0 1");
        assert_eq!(r.wdl, TablebaseWdl::Win);
        assert_eq!(r.dtm, Some(13));
        assert_eq!(r.signature, "KRvK");
        assert_eq!(r.best_san.as_deref(), Some("Kd2"));
    }

    #[test]
    fn kp_vs_k_dtm_13() {
        let r = probe("4k3/8/3KP3/8/8/8/8/8 w - - 0 1");
        assert_eq!(r.wdl, TablebaseWdl::Win);
        assert_eq!(r.dtm, Some(13));
        assert_eq!(r.signature, "KPvK");
        assert_eq!(r.best_san.as_deref(), Some("e7"));
    }

    #[test]
    fn checkmate_and_stalemate_terminals() {
        // Black to move is checkmated by Qg7 (WK g6 covers the escapes).
        let mated = probe("7k/6Q1/6K1/8/8/8/8/8 b - - 0 1");
        assert_eq!(mated.wdl, TablebaseWdl::Loss);
        assert_eq!(mated.dtm, Some(0));
        assert_eq!(mated.best_san, None);
        // Classic Qf7 stalemate.
        let stale = probe("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
        assert_eq!(stale.wdl, TablebaseWdl::Draw);
        assert_eq!(stale.dtm, None);
    }

    #[test]
    fn bare_kings_and_minor_piece_are_draws() {
        let kvk = probe("8/8/8/4k3/8/4K3/8/8 w - - 0 1");
        assert_eq!(kvk.wdl, TablebaseWdl::Draw);
        assert_eq!(kvk.signature, "KvK");
        let kb = probe("8/8/8/4k3/8/3BK3/8/8 w - - 0 1");
        assert_eq!(kb.wdl, TablebaseWdl::Draw);
        assert_eq!(kb.signature, "KBvK");
        let kn = probe("8/8/8/4k3/8/3NK3/8/8 b - - 0 1");
        assert_eq!(kn.wdl, TablebaseWdl::Draw);
        assert_eq!(kn.signature, "KNvK");
    }

    #[test]
    fn black_strong_side_is_normalized() {
        // Mirror of the KQ dtm-9 position with colors swapped: Black owns
        // the queen and is to move, so the side to move still wins in 9.
        let r = probe("8/8/3qk3/8/4K3/8/8/8 b - - 0 1");
        assert_eq!(r.wdl, TablebaseWdl::Win);
        assert_eq!(r.dtm, Some(9));
        assert_eq!(r.signature, "KQvK");
    }

    #[test]
    fn unsupported_material_returns_none() {
        let start = Position::start_position();
        assert_eq!(probe_tablebase(&start), None);
        let two_pieces = Position::from_fen("8/8/8/4k3/8/3QK3/8/7R w - - 0 1").unwrap();
        assert_eq!(probe_tablebase(&two_pieces), None);
    }
}
