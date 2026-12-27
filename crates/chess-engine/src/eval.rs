//! Hand-written tapered evaluation with strictly separated centipawn terms.
//!
//! Phase D Grandmaster upgrades:
//! - Endgame mop-up gradient (corner-push + king-proximity) for clean K+R/K+Q mating technique.
//! - Passed pawn endgame dynamics: friendly/enemy king proximity, blockade discount, protected & connected passers.
//! - Opposite-colored bishops (OCB) endgame scaling (0.55× non-passed-pawn advantage).
//! - Middlegame structure: knight outposts, backward pawns, uncastled center-king penalty, fianchetto holes.
//! - Preserves `terms.total() == white_cp` and zero-fabrication explainability verbatim.

use chess_core::{
    bishop_attacks, king_attacks, knight_attacks, pawn_attacks_from, rook_attacks, Color,
    PieceKind, Position, Square, CASTLE_BK, CASTLE_BQ, CASTLE_WK, CASTLE_WQ,
};
use serde::{Deserialize, Serialize};

/// Base material values in centipawns indexed by `PieceKind::index()`.
pub const PIECE_VALUES: [i32; 6] = [100, 320, 330, 500, 900, 0];

/// Tapered game phase weights indexed by `PieceKind::index()` (max phase = 24).
const PHASE_WEIGHTS: [i32; 6] = [0, 1, 1, 2, 4, 0];
const MAX_PHASE: i32 = 24;

const BISHOP_PAIR_BONUS: i32 = 30;
const DOUBLED_PAWN_PENALTY: i32 = 14;
const ISOLATED_PAWN_PENALTY: i32 = 16;
const BACKWARD_PAWN_MG: i32 = 12;
const BACKWARD_PAWN_EG: i32 = 10;
const CONNECTED_PAWN_BONUS: i32 = 8;

/// Passed pawn bonus by relative rank (0..8), split into (middlegame, endgame).
const PASSED_PAWN_MG: [i32; 8] = [0, 5, 10, 20, 35, 60, 100, 0];
const PASSED_PAWN_EG: [i32; 8] = [0, 10, 20, 40, 70, 115, 180, 0];

const KNIGHT_OUTPOST_MG: i32 = 22;
const KNIGHT_OUTPOST_EG: i32 = 14;
const KNIGHT_OUTPOST_CENTER_MG: i32 = 8;
const KNIGHT_OUTPOST_CENTER_EG: i32 = 4;

const ROOK_OPEN_FILE_BONUS: i32 = 22;
const ROOK_SEMI_OPEN_FILE_BONUS: i32 = 12;
const QUEEN_OPEN_FILE_BONUS: i32 = 8;
const ROOK_SEVENTH_RANK_BONUS: i32 = 20;

const SHIELD_PAWN_CLOSE_BONUS: i32 = 16;
const SHIELD_PAWN_FAR_BONUS: i32 = 8;
const KING_OPEN_FILE_PENALTY: i32 = 18;
const KING_SEMI_OPEN_FILE_PENALTY: i32 = 10;
const UNCASTLED_CENTER_KING_PENALTY: i32 = 32;
const FIANCHETTO_HOLE_PENALTY: i32 = 18;

const LIGHT_SQUARES: u64 = 0x55AA_55AA_55AA_55AA;
const DARK_SQUARES: u64 = !LIGHT_SQUARES;

/// File bitmasks (`FILE_MASK[0]` = a-file, `FILE_MASK[7]` = h-file).
const FILE_MASK: [u64; 8] = [
    0x0101_0101_0101_0101,
    0x0202_0202_0202_0202,
    0x0404_0404_0404_0404,
    0x0808_0808_0808_0808,
    0x1010_1010_1010_1010,
    0x2020_2020_2020_2020,
    0x4040_4040_4040_4040,
    0x8080_8080_8080_8080,
];

/// Separated centipawn evaluation terms from White's perspective (`+` = White better).
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct EvalTerms {
    pub material: i32,
    pub piece_square: i32,
    pub mobility: i32,
    pub pawn_structure: i32,
    pub king_safety: i32,
    pub file_control: i32,
}

impl EvalTerms {
    /// Exact sum of all separated evaluation terms (White's perspective).
    #[inline]
    pub const fn total(&self) -> i32 {
        self.material
            + self.piece_square
            + self.mobility
            + self.pawn_structure
            + self.king_safety
            + self.file_control
    }

    /// Flip perspective to the requested color (`+` = better for `color`).
    #[inline]
    pub const fn for_color(&self, color: Color) -> Self {
        match color {
            Color::White => *self,
            Color::Black => Self {
                material: -self.material,
                piece_square: -self.piece_square,
                mobility: -self.mobility,
                pawn_structure: -self.pawn_structure,
                king_safety: -self.king_safety,
                file_control: -self.file_control,
            },
        }
    }
}

/// Inspectable board features extracted during evaluation.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PositionFeatures {
    pub open_files: Vec<u8>,
    pub semi_open_files_white: Vec<u8>,
    pub semi_open_files_black: Vec<u8>,
    pub passed_pawns_white: Vec<Square>,
    pub passed_pawns_black: Vec<Square>,
    pub white_king_pressure: i32,
    pub black_king_pressure: i32,
}

/// Complete evaluation output with separated terms, game phase, and structural features.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EvalBreakdown {
    pub white_cp: i32,
    pub side_to_move_cp: i32,
    pub phase: u8,
    pub terms: EvalTerms,
    pub features: PositionFeatures,
}

/// Fast side-to-move centipawn score used inside search leaf nodes.
/// Guaranteed to equal `evaluate(pos).side_to_move_cp`.
#[inline]
pub fn evaluate_fast(pos: &Position) -> i32 {
    evaluate(pos).side_to_move_cp
}

/// Full hand-written evaluation returning separated centipawn terms and board features.
pub fn evaluate(pos: &Position) -> EvalBreakdown {
    let phase = compute_phase(pos);
    let mut terms = EvalTerms::default();
    let mut features = PositionFeatures::default();

    // 1. Material + Bishop Pair
    terms.material = eval_material(pos);

    // 2. Tapered Piece-Square Tables + Knight Outposts + Endgame Mop-Up
    terms.piece_square = eval_piece_squares_and_mop_up(pos, phase);

    // 3. Piece Mobility (safe non-own-occupied squares for N, B, R, Q)
    let (mobility_cp, white_king_pressure, black_king_pressure) = eval_mobility_and_king_pressure(pos);
    terms.mobility = mobility_cp;
    features.white_king_pressure = white_king_pressure;
    features.black_king_pressure = black_king_pressure;

    // 4. Pawn Structure (doubled, isolated, backward, connected, passed + EG king proximity/blockade)
    terms.pawn_structure = eval_pawns(pos, phase, &mut features);

    // 5. File Control (open/semi-open files & rook on 7th rank)
    terms.file_control = eval_files(pos, &mut features);

    // 6. King Safety (pawn shield, open files, uncastled center king, fianchetto holes, enemy ring pressure)
    terms.king_safety = eval_king_safety(
        pos,
        phase,
        white_king_pressure,
        black_king_pressure,
    );

    // 7. Opposite-Colored Bishops (OCB) Endgame Scaling
    if is_opposite_colored_bishops(pos, phase) {
        terms.material = (terms.material * 55) / 100;
        terms.piece_square = (terms.piece_square * 55) / 100;
        terms.mobility = (terms.mobility * 55) / 100;
        terms.king_safety = (terms.king_safety * 55) / 100;
        terms.file_control = (terms.file_control * 55) / 100;
    }

    let white_cp = terms.total();
    let side_to_move_cp = match pos.side_to_move {
        Color::White => white_cp,
        Color::Black => -white_cp,
    };

    EvalBreakdown {
        white_cp,
        side_to_move_cp,
        phase: phase as u8,
        terms,
        features,
    }
}

fn is_opposite_colored_bishops(pos: &Position, phase: i32) -> bool {
    if phase != 2 {
        return false;
    }
    let wb = pos.bitboard(Color::White, PieceKind::Bishop);
    let bb = pos.bitboard(Color::Black, PieceKind::Bishop);
    if wb.count_ones() != 1 || bb.count_ones() != 1 {
        return false;
    }
    let w_light = (wb & LIGHT_SQUARES) != 0;
    let b_light = (bb & LIGHT_SQUARES) != 0;
    w_light != b_light
}

fn compute_phase(pos: &Position) -> i32 {
    let mut phase = 0i32;
    for color in [Color::White, Color::Black] {
        for kind in PieceKind::ALL {
            let count = pos.bitboard(color, kind).count_ones() as i32;
            phase += count * PHASE_WEIGHTS[kind.index()];
        }
    }
    phase.min(MAX_PHASE)
}

#[inline]
fn taper(mg: i32, eg: i32, phase: i32) -> i32 {
    (mg * phase + eg * (MAX_PHASE - phase)) / MAX_PHASE
}

#[inline]
fn center_manhattan(sq: Square) -> i32 {
    let f = sq.file() as i32;
    let r = sq.rank() as i32;
    (3 - f).max(f - 4) + (3 - r).max(r - 4)
}

fn non_king_material(pos: &Position, color: Color) -> i32 {
    let mut total = 0i32;
    for kind in [
        PieceKind::Pawn,
        PieceKind::Knight,
        PieceKind::Bishop,
        PieceKind::Rook,
        PieceKind::Queen,
    ] {
        total += (pos.bitboard(color, kind).count_ones() as i32) * PIECE_VALUES[kind.index()];
    }
    total
}

fn eval_material(pos: &Position) -> i32 {
    let mut score = 0i32;
    for kind in PieceKind::ALL {
        let w = pos.bitboard(Color::White, kind).count_ones() as i32;
        let b = pos.bitboard(Color::Black, kind).count_ones() as i32;
        score += (w - b) * PIECE_VALUES[kind.index()];
    }
    if pos.bitboard(Color::White, PieceKind::Bishop).count_ones() >= 2 {
        score += BISHOP_PAIR_BONUS;
    }
    if pos.bitboard(Color::Black, PieceKind::Bishop).count_ones() >= 2 {
        score -= BISHOP_PAIR_BONUS;
    }
    score
}

fn eval_piece_squares_and_mop_up(pos: &Position, phase: i32) -> i32 {
    let mut mg = 0i32;
    let mut eg = 0i32;

    let w_pawns = pos.bitboard(Color::White, PieceKind::Pawn);
    let b_pawns = pos.bitboard(Color::Black, PieceKind::Pawn);
    let w_pawn_atk = all_pawn_attacks(w_pawns, Color::White);
    let b_pawn_atk = all_pawn_attacks(b_pawns, Color::Black);

    for color in [Color::White, Color::Black] {
        let sign = if color == Color::White { 1 } else { -1 };
        let own_pawn_atk = if color == Color::White { w_pawn_atk } else { b_pawn_atk };
        let enemy_pawns = if color == Color::White { b_pawns } else { w_pawns };

        for kind in PieceKind::ALL {
            let mut bb = pos.bitboard(color, kind);
            while bb != 0 {
                let sq = Square(bb.trailing_zeros() as u8);
                bb &= bb - 1;
                let table_idx = pst_index(sq, color);
                mg += sign * pst_mg(kind, table_idx);
                eg += sign * pst_eg(kind, table_idx);

                // Knight outpost bonus
                if kind == PieceKind::Knight {
                    let f = sq.file() as usize;
                    let r = sq.rank() as usize;
                    let rel_rank = if color == Color::White { r } else { 7 - r };
                    if (3..=5).contains(&rel_rank) && (own_pawn_atk & sq.bit()) != 0 {
                        let adj_ahead = adjacent_files_ahead_mask(sq, color);
                        if (enemy_pawns & adj_ahead) == 0 {
                            let center_mg = if (2..=5).contains(&f) { KNIGHT_OUTPOST_CENTER_MG } else { 0 };
                            let center_eg = if (2..=5).contains(&f) { KNIGHT_OUTPOST_CENTER_EG } else { 0 };
                            mg += sign * (KNIGHT_OUTPOST_MG + center_mg);
                            eg += sign * (KNIGHT_OUTPOST_EG + center_eg);
                        }
                    }
                }
            }
        }
    }

    let mut mop_up = 0i32;
    if phase <= 6 {
        let w_mat = non_king_material(pos, Color::White);
        let b_mat = non_king_material(pos, Color::Black);
        let wk = pos.king_square(Color::White);
        let bk = pos.king_square(Color::Black);
        let king_manhattan = (wk.file() as i32 - bk.file() as i32).abs()
            + (wk.rank() as i32 - bk.rank() as i32).abs();

        if w_mat >= 400 && w_mat - b_mat >= 400 && b_mat <= 200 {
            mop_up += center_manhattan(bk) * 14 + (14 - king_manhattan) * 8;
        } else if b_mat >= 400 && b_mat - w_mat >= 400 && w_mat <= 200 {
            mop_up -= center_manhattan(wk) * 14 + (14 - king_manhattan) * 8;
        }
    }

    taper(mg, eg, phase) + mop_up
}

fn eval_mobility_and_king_pressure(pos: &Position) -> (i32, i32, i32) {
    let occ = pos.all_occupied();
    let w_king_zone = king_zone(pos.king_square(Color::White));
    let b_king_zone = king_zone(pos.king_square(Color::Black));

    let w_pawn_attacks = all_pawn_attacks(pos.bitboard(Color::White, PieceKind::Pawn), Color::White);
    let b_pawn_attacks = all_pawn_attacks(pos.bitboard(Color::Black, PieceKind::Pawn), Color::Black);

    let mut mobility = 0i32;
    let mut pressure_on_white = 0i32;
    let mut pressure_on_black = 0i32;

    for color in [Color::White, Color::Black] {
        let sign = if color == Color::White { 1 } else { -1 };
        let own = pos.occupancy[color.index()];
        let enemy_pawn_ctrl = if color == Color::White {
            b_pawn_attacks
        } else {
            w_pawn_attacks
        };
        let target_king_zone = if color == Color::White {
            b_king_zone
        } else {
            w_king_zone
        };

        let piece_specs = [
            (PieceKind::Knight, 4, 2, 4),
            (PieceKind::Bishop, 4, 2, 5),
            (PieceKind::Rook, 3, 3, 6),
            (PieceKind::Queen, 2, 5, 10),
        ];

        for (kind, mob_weight, atk_weight, baseline) in piece_specs {
            let mut bb = pos.bitboard(color, kind);
            while bb != 0 {
                let sq = Square(bb.trailing_zeros() as u8);
                bb &= bb - 1;
                let attacks = match kind {
                    PieceKind::Knight => knight_attacks(sq),
                    PieceKind::Bishop => bishop_attacks(sq, occ),
                    PieceKind::Rook => rook_attacks(sq, occ),
                    PieceKind::Queen => bishop_attacks(sq, occ) | rook_attacks(sq, occ),
                    _ => 0,
                };
                let safe_moves = (attacks & !own & !enemy_pawn_ctrl).count_ones() as i32;
                mobility += sign * (safe_moves - baseline) * mob_weight;

                let zone_hits = (attacks & target_king_zone).count_ones() as i32;
                if zone_hits > 0 {
                    let p = zone_hits * atk_weight;
                    if color == Color::White {
                        pressure_on_black += p;
                    } else {
                        pressure_on_white += p;
                    }
                }
            }
        }
    }

    (mobility, pressure_on_white, pressure_on_black)
}

fn eval_pawns(pos: &Position, phase: i32, features: &mut PositionFeatures) -> i32 {
    let w_pawns = pos.bitboard(Color::White, PieceKind::Pawn);
    let b_pawns = pos.bitboard(Color::Black, PieceKind::Pawn);
    let w_pawn_atk = all_pawn_attacks(w_pawns, Color::White);
    let b_pawn_atk = all_pawn_attacks(b_pawns, Color::Black);
    let w_king = pos.king_square(Color::White);
    let b_king = pos.king_square(Color::Black);

    let mut mg = 0i32;
    let mut eg = 0i32;

    for color in [Color::White, Color::Black] {
        let sign = if color == Color::White { 1 } else { -1 };
        let own_pawns = if color == Color::White { w_pawns } else { b_pawns };
        let enemy_pawns = if color == Color::White { b_pawns } else { w_pawns };
        let own_atk = if color == Color::White { w_pawn_atk } else { b_pawn_atk };
        let enemy_atk = if color == Color::White { b_pawn_atk } else { w_pawn_atk };
        let own_king = if color == Color::White { w_king } else { b_king };
        let enemy_king = if color == Color::White { b_king } else { w_king };
        let enemy_occ = pos.occupancy[color.opposite().index()];

        for f in 0..8 {
            let count = (own_pawns & FILE_MASK[f]).count_ones() as i32;
            if count > 1 {
                let pen = (count - 1) * DOUBLED_PAWN_PENALTY;
                mg -= sign * pen;
                eg -= sign * pen;
            }
        }

        let mut passed_sqs: Vec<Square> = Vec::new();
        let mut bb = own_pawns;
        while bb != 0 {
            let sq = Square(bb.trailing_zeros() as u8);
            bb &= bb - 1;
            let file = sq.file() as usize;
            let rank = sq.rank() as usize;
            let rel_rank = if color == Color::White { rank } else { 7 - rank };

            let adj_files = adjacent_files_mask(file);
            let is_defended = (own_atk & sq.bit()) != 0;

            if own_pawns & adj_files == 0 {
                mg -= sign * ISOLATED_PAWN_PENALTY;
                eg -= sign * ISOLATED_PAWN_PENALTY;
            } else if !is_defended && rel_rank < 7 {
                let support_behind = adjacent_files_at_or_behind_mask(sq, color);
                let stop_sq = if color == Color::White {
                    Square(sq.0 + 8)
                } else {
                    Square(sq.0 - 8)
                };
                if (own_pawns & support_behind) == 0 && (enemy_atk & stop_sq.bit()) != 0 {
                    mg -= sign * BACKWARD_PAWN_MG;
                    eg -= sign * BACKWARD_PAWN_EG;
                }
            }

            if is_defended {
                mg += sign * CONNECTED_PAWN_BONUS;
                eg += sign * CONNECTED_PAWN_BONUS;
            }

            let front_span = passed_pawn_mask(sq, color);
            if enemy_pawns & front_span == 0 {
                let mut mg_bonus = PASSED_PAWN_MG[rel_rank];
                let mut eg_bonus = PASSED_PAWN_EG[rel_rank];
                if is_defended {
                    mg_bonus += 12;
                    eg_bonus += 22;
                }
                if rel_rank < 7 {
                    let stop_sq = if color == Color::White {
                        Square(sq.0 + 8)
                    } else {
                        Square(sq.0 - 8)
                    };
                    if (enemy_occ & stop_sq.bit()) != 0 {
                        mg_bonus -= (PASSED_PAWN_MG[rel_rank] * 25) / 100;
                        eg_bonus -= (PASSED_PAWN_EG[rel_rank] * 35) / 100;
                    }
                    if rel_rank >= 3 {
                        let own_dist = (own_king.file() as i32 - stop_sq.file() as i32)
                            .abs()
                            .max((own_king.rank() as i32 - stop_sq.rank() as i32).abs());
                        let enemy_dist = (enemy_king.file() as i32 - stop_sq.file() as i32)
                            .abs()
                            .max((enemy_king.rank() as i32 - stop_sq.rank() as i32).abs());
                        eg_bonus += (enemy_dist * 5 - own_dist * 2) * (rel_rank as i32 - 2);
                    }
                }
                mg += sign * mg_bonus;
                eg += sign * eg_bonus;
                passed_sqs.push(sq);
                if color == Color::White {
                    features.passed_pawns_white.push(sq);
                } else {
                    features.passed_pawns_black.push(sq);
                }
            }
        }

        // Connected passed pawns bonus (5th/6th/7th ranks)
        for &sq in &passed_sqs {
            let f = sq.file() as i32;
            let r = sq.rank() as i32;
            let rel_rank = if color == Color::White { r } else { 7 - r };
            if rel_rank >= 4 {
                let has_adj_passed = passed_sqs
                    .iter()
                    .any(|o| (o.file() as i32 - f).abs() == 1 && (o.rank() as i32 - r).abs() <= 1);
                if has_adj_passed {
                    mg += sign * if rel_rank >= 5 { 25 } else { 14 };
                    eg += sign * if rel_rank >= 5 { 55 } else { 30 };
                }
            }
        }
    }

    taper(mg, eg, phase)
}

fn eval_files(pos: &Position, features: &mut PositionFeatures) -> i32 {
    let w_pawns = pos.bitboard(Color::White, PieceKind::Pawn);
    let b_pawns = pos.bitboard(Color::Black, PieceKind::Pawn);
    let mut score = 0i32;

    for f in 0..8usize {
        let mask = FILE_MASK[f];
        let has_w_pawn = (w_pawns & mask) != 0;
        let has_b_pawn = (b_pawns & mask) != 0;

        if !has_w_pawn && !has_b_pawn {
            features.open_files.push(f as u8);
        } else if !has_w_pawn && has_b_pawn {
            features.semi_open_files_white.push(f as u8);
        } else if has_w_pawn && !has_b_pawn {
            features.semi_open_files_black.push(f as u8);
        }

        let w_rooks = (pos.bitboard(Color::White, PieceKind::Rook) & mask).count_ones() as i32;
        let b_rooks = (pos.bitboard(Color::Black, PieceKind::Rook) & mask).count_ones() as i32;
        let w_queens = (pos.bitboard(Color::White, PieceKind::Queen) & mask).count_ones() as i32;
        let b_queens = (pos.bitboard(Color::Black, PieceKind::Queen) & mask).count_ones() as i32;

        if !has_w_pawn && !has_b_pawn {
            score += (w_rooks - b_rooks) * ROOK_OPEN_FILE_BONUS;
            score += (w_queens - b_queens) * QUEEN_OPEN_FILE_BONUS;
        } else {
            if !has_w_pawn {
                score += w_rooks * ROOK_SEMI_OPEN_FILE_BONUS;
            }
            if !has_b_pawn {
                score -= b_rooks * ROOK_SEMI_OPEN_FILE_BONUS;
            }
        }
    }

    let w_rook_7th = (pos.bitboard(Color::White, PieceKind::Rook) & (0xFFu64 << 48)).count_ones() as i32;
    let b_rook_2nd = (pos.bitboard(Color::Black, PieceKind::Rook) & (0xFFu64 << 8)).count_ones() as i32;
    score += (w_rook_7th - b_rook_2nd) * ROOK_SEVENTH_RANK_BONUS;

    score
}

fn eval_king_safety(
    pos: &Position,
    phase: i32,
    white_king_pressure: i32,
    black_king_pressure: i32,
) -> i32 {
    if phase == 0 {
        return 0;
    }
    let w_safety = single_king_safety(pos, Color::White) - white_king_pressure * 3;
    let b_safety = single_king_safety(pos, Color::Black) - black_king_pressure * 3;
    let mg_diff = w_safety - b_safety;
    (mg_diff * phase) / MAX_PHASE
}

fn single_king_safety(pos: &Position, color: Color) -> i32 {
    let ksq = pos.king_square(color);
    let kf = ksq.file() as i8;
    let kr = ksq.rank() as i8;
    let own_pawns = pos.bitboard(color, PieceKind::Pawn);
    let enemy_pawns = pos.bitboard(color.opposite(), PieceKind::Pawn);
    let dir: i8 = if color == Color::White { 1 } else { -1 };

    let mut score = 0i32;

    for df in -1..=1 {
        let f = kf + df;
        if !(0..8).contains(&f) {
            continue;
        }
        let file_mask = FILE_MASK[f as usize];
        let has_own = (own_pawns & file_mask) != 0;
        let has_enemy = (enemy_pawns & file_mask) != 0;

        if !has_own && !has_enemy {
            score -= KING_OPEN_FILE_PENALTY;
        } else if !has_own {
            score -= KING_SEMI_OPEN_FILE_PENALTY;
        }

        let r1 = kr + dir;
        let r2 = kr + dir * 2;
        if (0..8).contains(&r1) && (own_pawns & (1u64 << (r1 * 8 + f))) != 0 {
            score += SHIELD_PAWN_CLOSE_BONUS;
        } else if (0..8).contains(&r2) && (own_pawns & (1u64 << (r2 * 8 + f))) != 0 {
            score += SHIELD_PAWN_FAR_BONUS;
        }
    }

    let enemy_queens = pos.bitboard(color.opposite(), PieceKind::Queen) != 0;
    let own_bishops = pos.bitboard(color, PieceKind::Bishop);
    let enemy_bishops = pos.bitboard(color.opposite(), PieceKind::Bishop);
    let own_light_b = (own_bishops & LIGHT_SQUARES) != 0;
    let own_dark_b = (own_bishops & DARK_SQUARES) != 0;
    let enemy_light_b = (enemy_bishops & LIGHT_SQUARES) != 0;
    let enemy_dark_b = (enemy_bishops & DARK_SQUARES) != 0;

    match color {
        Color::White => {
            if enemy_queens && (pos.castling & (CASTLE_WK | CASTLE_WQ)) == 0 && kr == 0 && (kf == 3 || kf == 4) {
                score -= UNCASTLED_CENTER_KING_PENALTY;
            }
            if kf >= 5 && kr <= 1 && (own_pawns & (1u64 << 14)) == 0 && (own_pawns & (1u64 << 22)) != 0 && !own_light_b && (enemy_queens || enemy_light_b) {
                score -= FIANCHETTO_HOLE_PENALTY;
            }
            if kf <= 2 && kr <= 1 && (own_pawns & (1u64 << 9)) == 0 && (own_pawns & (1u64 << 17)) != 0 && !own_dark_b && (enemy_queens || enemy_dark_b) {
                score -= FIANCHETTO_HOLE_PENALTY;
            }
        }
        Color::Black => {
            if enemy_queens && (pos.castling & (CASTLE_BK | CASTLE_BQ)) == 0 && kr == 7 && (kf == 3 || kf == 4) {
                score -= UNCASTLED_CENTER_KING_PENALTY;
            }
            if kf >= 5 && kr >= 6 && (own_pawns & (1u64 << 54)) == 0 && (own_pawns & (1u64 << 46)) != 0 && !own_dark_b && (enemy_queens || enemy_dark_b) {
                score -= FIANCHETTO_HOLE_PENALTY;
            }
            if kf <= 2 && kr >= 6 && (own_pawns & (1u64 << 49)) == 0 && (own_pawns & (1u64 << 41)) != 0 && !own_light_b && (enemy_queens || enemy_light_b) {
                score -= FIANCHETTO_HOLE_PENALTY;
            }
        }
    }

    score
}

fn king_zone(sq: Square) -> u64 {
    king_attacks(sq) | sq.bit()
}

fn all_pawn_attacks(pawns: u64, color: Color) -> u64 {
    let not_a = !FILE_MASK[0];
    let not_h = !FILE_MASK[7];
    match color {
        Color::White => ((pawns & not_a) << 7) | ((pawns & not_h) << 9),
        Color::Black => ((pawns & not_h) >> 7) | ((pawns & not_a) >> 9),
    }
}

fn adjacent_files_mask(file: usize) -> u64 {
    let mut m = 0u64;
    if file > 0 {
        m |= FILE_MASK[file - 1];
    }
    if file < 7 {
        m |= FILE_MASK[file + 1];
    }
    m
}

fn adjacent_files_ahead_mask(sq: Square, color: Color) -> u64 {
    let file = sq.file() as usize;
    let rank = sq.rank() as usize;
    let adj = adjacent_files_mask(file);
    let ranks = match color {
        Color::White => {
            if rank >= 7 {
                0
            } else {
                !0u64 << ((rank + 1) * 8)
            }
        }
        Color::Black => {
            if rank == 0 {
                0
            } else {
                (1u64 << (rank * 8)) - 1
            }
        }
    };
    adj & ranks
}

fn adjacent_files_at_or_behind_mask(sq: Square, color: Color) -> u64 {
    let file = sq.file() as usize;
    let rank = sq.rank() as usize;
    let adj = adjacent_files_mask(file);
    let ranks = match color {
        Color::White => {
            if rank >= 7 {
                !0u64
            } else {
                (1u64 << ((rank + 1) * 8)) - 1
            }
        }
        Color::Black => !0u64 << (rank * 8),
    };
    adj & ranks
}

fn passed_pawn_mask(sq: Square, color: Color) -> u64 {
    let file = sq.file() as usize;
    let rank = sq.rank() as usize;
    let files = FILE_MASK[file] | adjacent_files_mask(file);
    let ranks = match color {
        Color::White => {
            if rank >= 7 {
                0
            } else {
                !0u64 << ((rank + 1) * 8)
            }
        }
        Color::Black => {
            if rank == 0 {
                0
            } else {
                (1u64 << (rank * 8)) - 1
            }
        }
    };
    files & ranks
}

#[inline]
fn pst_index(sq: Square, color: Color) -> usize {
    let rank = sq.rank() as usize;
    let file = sq.file() as usize;
    let visual_rank = match color {
        Color::White => 7 - rank,
        Color::Black => rank,
    };
    visual_rank * 8 + file
}

fn pst_mg(kind: PieceKind, idx: usize) -> i32 {
    match kind {
        PieceKind::Pawn => PAWN_MG[idx],
        PieceKind::Knight => KNIGHT_MG[idx],
        PieceKind::Bishop => BISHOP_MG[idx],
        PieceKind::Rook => ROOK_MG[idx],
        PieceKind::Queen => QUEEN_MG[idx],
        PieceKind::King => KING_MG[idx],
    }
}

fn pst_eg(kind: PieceKind, idx: usize) -> i32 {
    match kind {
        PieceKind::Pawn => PAWN_EG[idx],
        PieceKind::Knight => KNIGHT_EG[idx],
        PieceKind::Bishop => BISHOP_EG[idx],
        PieceKind::Rook => ROOK_EG[idx],
        PieceKind::Queen => QUEEN_EG[idx],
        PieceKind::King => KING_EG[idx],
    }
}

#[rustfmt::skip]
const PAWN_MG: [i32; 64] = [
     0,  0,  0,  0,  0,  0,  0,  0,
    50, 50, 50, 50, 50, 50, 50, 50,
    12, 12, 22, 32, 32, 22, 12, 12,
     6,  6, 12, 26, 26, 12,  6,  6,
     0,  0,  4, 22, 22,  4,  0,  0,
     4, -4, -8,  2,  2, -8, -4,  4,
     6, 10, 10,-20,-20, 10, 10,  6,
     0,  0,  0,  0,  0,  0,  0,  0,
];

#[rustfmt::skip]
const PAWN_EG: [i32; 64] = [
     0,  0,  0,  0,  0,  0,  0,  0,
    80, 80, 80, 80, 80, 80, 80, 80,
    50, 50, 50, 50, 50, 50, 50, 50,
    30, 30, 30, 30, 30, 30, 30, 30,
    16, 16, 16, 16, 16, 16, 16, 16,
     8,  8,  8,  8,  8,  8,  8,  8,
     4,  4,  4,  4,  4,  4,  4,  4,
     0,  0,  0,  0,  0,  0,  0,  0,
];

#[rustfmt::skip]
const KNIGHT_MG: [i32; 64] = [
   -45,-35,-25,-25,-25,-25,-35,-45,
   -35,-15,  0,  5,  5,  0,-15,-35,
   -25,  5, 14, 18, 18, 14,  5,-25,
   -25,  8, 18, 24, 24, 18,  8,-25,
   -25,  5, 16, 22, 22, 16,  5,-25,
   -25,  6, 12, 16, 16, 12,  6,-25,
   -35,-15,  0,  4,  4,  0,-15,-35,
   -45,-35,-25,-25,-25,-25,-35,-45,
];

#[rustfmt::skip]
const KNIGHT_EG: [i32; 64] = [
   -40,-30,-20,-20,-20,-20,-30,-40,
   -30,-15,  0,  4,  4,  0,-15,-30,
   -20,  2, 12, 16, 16, 12,  2,-20,
   -20,  4, 16, 20, 20, 16,  4,-20,
   -20,  4, 16, 20, 20, 16,  4,-20,
   -20,  2, 12, 16, 16, 12,  2,-20,
   -30,-15,  0,  4,  4,  0,-15,-30,
   -40,-30,-20,-20,-20,-20,-30,-40,
];

#[rustfmt::skip]
const BISHOP_MG: [i32; 64] = [
   -20,-10,-10,-10,-10,-10,-10,-20,
   -10,  2,  0,  0,  0,  0,  2,-10,
   -10,  4,  8, 12, 12,  8,  4,-10,
   -10,  6, 10, 14, 14, 10,  6,-10,
   -10,  4, 12, 14, 14, 12,  4,-10,
   -10, 10, 10, 10, 10, 10, 10,-10,
   -10,  8,  0,  0,  0,  0,  8,-10,
   -20,-10,-10,-10,-10,-10,-10,-20,
];

#[rustfmt::skip]
const BISHOP_EG: [i32; 64] = [
   -16, -8, -8, -8, -8, -8, -8,-16,
    -8,  0,  2,  2,  2,  2,  0, -8,
    -8,  2,  8, 10, 10,  8,  2, -8,
    -8,  2, 10, 12, 12, 10,  2, -8,
    -8,  2, 10, 12, 12, 10,  2, -8,
    -8,  2,  8, 10, 10,  8,  2, -8,
    -8,  0,  2,  2,  2,  2,  0, -8,
   -16, -8, -8, -8, -8, -8, -8,-16,
];

#[rustfmt::skip]
const ROOK_MG: [i32; 64] = [
     0,  0,  2,  4,  4,  2,  0,  0,
     6, 12, 12, 12, 12, 12, 12,  6,
    -4,  0,  0,  0,  0,  0,  0, -4,
    -4,  0,  0,  0,  0,  0,  0, -4,
    -4,  0,  0,  0,  0,  0,  0, -4,
    -4,  0,  0,  0,  0,  0,  0, -4,
    -4,  0,  0,  0,  0,  0,  0, -4,
     0,  0,  2,  8,  8,  2,  0,  0,
];

#[rustfmt::skip]
const ROOK_EG: [i32; 64] = [
     6,  6,  6,  6,  6,  6,  6,  6,
    10, 10, 10, 10, 10, 10, 10, 10,
     0,  0,  0,  0,  0,  0,  0,  0,
     0,  0,  0,  0,  0,  0,  0,  0,
     0,  0,  0,  0,  0,  0,  0,  0,
     0,  0,  0,  0,  0,  0,  0,  0,
     0,  0,  0,  0,  0,  0,  0,  0,
     0,  0,  0,  2,  2,  0,  0,  0,
];

#[rustfmt::skip]
const QUEEN_MG: [i32; 64] = [
   -20,-10,-10, -5, -5,-10,-10,-20,
   -10,  0,  0,  0,  0,  0,  0,-10,
   -10,  0,  5,  5,  5,  5,  0,-10,
    -5,  0,  5,  8,  8,  5,  0, -5,
    -5,  0,  5,  8,  8,  5,  0, -5,
   -10,  2,  5,  5,  5,  5,  2,-10,
   -10,  0,  2,  0,  0,  2,  0,-10,
   -20,-10,-10, -5, -5,-10,-10,-20,
];

#[rustfmt::skip]
const QUEEN_EG: [i32; 64] = [
   -16, -8, -8, -4, -4, -8, -8,-16,
    -8,  0,  0,  0,  0,  0,  0, -8,
    -8,  0,  6,  6,  6,  6,  0, -8,
    -4,  0,  6, 10, 10,  6,  0, -4,
    -4,  0,  6, 10, 10,  6,  0, -4,
    -8,  0,  6,  6,  6,  6,  0, -8,
    -8,  0,  0,  0,  0,  0,  0, -8,
   -16, -8, -8, -4, -4, -8, -8,-16,
];

#[rustfmt::skip]
const KING_MG: [i32; 64] = [
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -20,-30,-30,-40,-40,-30,-30,-20,
   -10,-20,-20,-20,-20,-20,-20,-10,
    18, 20,  0,  0,  0,  0, 20, 18,
    22, 30, 10,  0,  0, 10, 30, 22,
];

#[rustfmt::skip]
const KING_EG: [i32; 64] = [
   -36,-24,-18,-14,-14,-18,-24,-36,
   -24, -8,  0,  4,  4,  0, -8,-24,
   -18,  0, 14, 18, 18, 14,  0,-18,
   -14,  4, 18, 24, 24, 18,  4,-14,
   -14,  4, 18, 24, 24, 18,  4,-14,
   -18,  0, 14, 18, 18, 14,  0,-18,
   -24, -8,  0,  4,  4,  0, -8,-24,
   -36,-24,-18,-14,-14,-18,-24,-36,
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn start_position_is_symmetric_and_zero() {
        let pos = Position::start_position();
        let ev = evaluate(&pos);
        assert_eq!(ev.phase, 24);
        assert_eq!(ev.terms.material, 0);
        assert_eq!(ev.terms.piece_square, 0);
        assert_eq!(ev.terms.mobility, 0);
        assert_eq!(ev.terms.pawn_structure, 0);
        assert_eq!(ev.terms.king_safety, 0);
        assert_eq!(ev.terms.file_control, 0);
        assert_eq!(ev.white_cp, 0);
        assert_eq!(ev.side_to_move_cp, 0);
    }

    #[test]
    fn separated_terms_sum_exactly_to_total() {
        let fens = [
            "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4",
            "6k1/5ppp/8/3P4/8/8/5PPP/4R1K1 w - - 0 1",
            "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
            "8/4k3/8/8/8/8/4K3/R7 w - - 0 1",
            "8/8/2k5/3b4/8/3B4/2P2K2/8 w - - 0 1",
        ];
        for fen in fens {
            let pos = Position::from_fen(fen).unwrap();
            let ev = evaluate(&pos);
            assert_eq!(ev.terms.total(), ev.white_cp);
            let expected_stm = if pos.side_to_move == Color::White {
                ev.white_cp
            } else {
                -ev.white_cp
            };
            assert_eq!(ev.side_to_move_cp, expected_stm);
        }
    }

    #[test]
    fn mop_up_rewards_pushing_lone_king_to_corner() {
        let center_king = Position::from_fen("8/8/8/4k3/8/4K3/8/R7 w - - 0 1").unwrap();
        let corner_king = Position::from_fen("7k/8/5K2/8/8/8/8/R7 w - - 0 1").unwrap();
        assert!(evaluate(&corner_king).white_cp > evaluate(&center_king).white_cp + 60);
    }

    #[test]
    fn opposite_colored_bishops_scale_down_non_passed_advantage() {
        let ocb = Position::from_fen("8/6k1/8/3b4/8/4B3/5PPK/8 w - - 0 1").unwrap();
        let scb = Position::from_fen("8/6k1/8/4b3/8/4B3/5PPK/8 w - - 0 1").unwrap();
        assert!(evaluate(&ocb).terms.material < evaluate(&scb).terms.material);
    }
}
