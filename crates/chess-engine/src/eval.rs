//! Hand-written tapered evaluation with strictly separated centipawn terms.
//!
//! Design principles (Sovereign Chess Architecture & Integration Addendum v1.2):
//! - Every heuristic term is stored independently in `EvalTerms` and summed verbatim
//!   (`terms.total() == white_cp`). Downstream crates (`chess-tutor`, `chess-opponent`)
//!   never fabricate explanations that the engine did not compute.
//! - Structural position features (`open_files`, `passed_pawns_*`, king pressure) are
//!   surfaced alongside the numeric terms so opponent plans (`open-file`, `attack-king`,
//!   `push-passed-pawn`) share the exact same board perception as the evaluator.

use chess_core::{
    bishop_attacks, king_attacks, knight_attacks, pawn_attacks_from, rook_attacks, Color,
    PieceKind, Position, Square,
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
const CONNECTED_PAWN_BONUS: i32 = 8;

/// Passed pawn bonus by relative rank (0..8), split into (middlegame, endgame).
const PASSED_PAWN_MG: [i32; 8] = [0, 5, 10, 20, 35, 60, 100, 0];
const PASSED_PAWN_EG: [i32; 8] = [0, 10, 20, 40, 70, 115, 180, 0];

const ROOK_OPEN_FILE_BONUS: i32 = 22;
const ROOK_SEMI_OPEN_FILE_BONUS: i32 = 12;
const QUEEN_OPEN_FILE_BONUS: i32 = 8;
const ROOK_SEVENTH_RANK_BONUS: i32 = 20;

const SHIELD_PAWN_CLOSE_BONUS: i32 = 16;
const SHIELD_PAWN_FAR_BONUS: i32 = 8;
const KING_OPEN_FILE_PENALTY: i32 = 18;
const KING_SEMI_OPEN_FILE_PENALTY: i32 = 10;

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
/// Directly supports `chess-opponent` plans (`open-file`, `attack-king`, `push-passed-pawn`)
/// and `chess-tutor` plain-language move explanations.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PositionFeatures {
    /// File indices `0..8` (`a`..`h`) containing no pawns of either color.
    pub open_files: Vec<u8>,
    /// File indices `0..8` containing no White pawns, at least one Black pawn.
    pub semi_open_files_white: Vec<u8>,
    /// File indices `0..8` containing no Black pawns, at least one White pawn.
    pub semi_open_files_black: Vec<u8>,
    /// Squares of White passed pawns.
    pub passed_pawns_white: Vec<Square>,
    /// Squares of Black passed pawns.
    pub passed_pawns_black: Vec<Square>,
    /// Enemy attack pressure against White's king ring (higher = more danger to White).
    pub white_king_pressure: i32,
    /// Enemy attack pressure against Black's king ring (higher = more danger to Black).
    pub black_king_pressure: i32,
}

/// Complete evaluation output with separated terms, game phase, and structural features.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EvalBreakdown {
    /// Net score in centipawns from White's perspective (`terms.total()`).
    pub white_cp: i32,
    /// Net score in centipawns from `pos.side_to_move`'s perspective.
    pub side_to_move_cp: i32,
    /// Tapered game phase in `0..=24` (`24` = full opening/middlegame, `0` = pure endgame).
    pub phase: u8,
    /// Separated centipawn terms from White's perspective.
    pub terms: EvalTerms,
    /// Concrete board features discovered during evaluation.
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

    // 2. Tapered Piece-Square Tables (MG/EG interpolated)
    terms.piece_square = eval_piece_squares(pos, phase);

    // 3. Piece Mobility (safe non-own-occupied squares for N, B, R, Q)
    let (mobility_cp, white_king_pressure, black_king_pressure) = eval_mobility_and_king_pressure(pos);
    terms.mobility = mobility_cp;
    features.white_king_pressure = white_king_pressure;
    features.black_king_pressure = black_king_pressure;

    // 4. Pawn Structure (doubled, isolated, connected, passed)
    terms.pawn_structure = eval_pawns(pos, phase, &mut features);

    // 5. File Control (open/semi-open files & rook on 7th rank)
    terms.file_control = eval_files(pos, &mut features);

    // 6. King Safety (pawn shield, open files near king, enemy ring pressure; tapered by MG phase)
    terms.king_safety = eval_king_safety(
        pos,
        phase,
        white_king_pressure,
        black_king_pressure,
    );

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

fn eval_piece_squares(pos: &Position, phase: i32) -> i32 {
    let mut mg = 0i32;
    let mut eg = 0i32;

    for color in [Color::White, Color::Black] {
        let sign = if color == Color::White { 1 } else { -1 };
        for kind in PieceKind::ALL {
            let mut bb = pos.bitboard(color, kind);
            while bb != 0 {
                let sq = bb.trailing_zeros() as usize;
                bb &= bb - 1;
                // Tables are oriented from White's POV with index 0 = a8 .. 63 = h1.
                let table_idx = pst_index(Square(sq as u8), color);
                mg += sign * pst_mg(kind, table_idx);
                eg += sign * pst_eg(kind, table_idx);
            }
        }
    }

    taper(mg, eg, phase)
}

fn eval_mobility_and_king_pressure(pos: &Position) -> (i32, i32, i32) {
    let occ = pos.all_occupied();
    let w_king_zone = king_zone(pos.king_square(Color::White));
    let b_king_zone = king_zone(pos.king_square(Color::Black));

    // Enemy pawn-attacked squares reduce safe mobility for minor/major pieces.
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
            (PieceKind::Knight, 4, 2, 4), // (kind, weight_cp, king_atk_weight, baseline)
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

    let mut mg = 0i32;
    let mut eg = 0i32;

    for color in [Color::White, Color::Black] {
        let sign = if color == Color::White { 1 } else { -1 };
        let own_pawns = if color == Color::White { w_pawns } else { b_pawns };
        let enemy_pawns = if color == Color::White { b_pawns } else { w_pawns };

        // Doubled pawns per file
        for f in 0..8 {
            let count = (own_pawns & FILE_MASK[f]).count_ones() as i32;
            if count > 1 {
                let pen = (count - 1) * DOUBLED_PAWN_PENALTY;
                mg -= sign * pen;
                eg -= sign * pen;
            }
        }

        let mut bb = own_pawns;
        while bb != 0 {
            let sq = Square(bb.trailing_zeros() as u8);
            bb &= bb - 1;
            let file = sq.file() as usize;
            let rank = sq.rank() as usize;

            // Isolated pawn check
            let adj_files = adjacent_files_mask(file);
            if own_pawns & adj_files == 0 {
                mg -= sign * ISOLATED_PAWN_PENALTY;
                eg -= sign * ISOLATED_PAWN_PENALTY;
            }

            // Connected / pawn-defended check
            let defenders = pawn_attacks_from(sq, color.opposite());
            if own_pawns & defenders != 0 {
                mg += sign * CONNECTED_PAWN_BONUS;
                eg += sign * CONNECTED_PAWN_BONUS;
            }

            // Passed pawn check
            let front_span = passed_pawn_mask(sq, color);
            if enemy_pawns & front_span == 0 {
                let rel_rank = if color == Color::White { rank } else { 7 - rank };
                mg += sign * PASSED_PAWN_MG[rel_rank];
                eg += sign * PASSED_PAWN_EG[rel_rank];
                if color == Color::White {
                    features.passed_pawns_white.push(sq);
                } else {
                    features.passed_pawns_black.push(sq);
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

    // Rook on the 7th rank (rank index 6 for White, rank index 1 for Black)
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
    // King safety dominates in the middlegame and fades smoothly to 0 in the endgame.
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

        // Check immediate pawn shield squares in front of the king
        let r1 = kr + dir;
        let r2 = kr + dir * 2;
        if (0..8).contains(&r1) && (own_pawns & (1u64 << (r1 * 8 + f))) != 0 {
            score += SHIELD_PAWN_CLOSE_BONUS;
        } else if (0..8).contains(&r2) && (own_pawns & (1u64 << (r2 * 8 + f))) != 0 {
            score += SHIELD_PAWN_FAR_BONUS;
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

/// Maps a board `Square` into a 64-entry PST indexed with a8=0 .. h1=63 from the piece's POV.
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

// Piece-Square Tables (White POV: index 0 = a8, index 63 = h1; symmetric left-to-right).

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
    fn detects_open_files_and_passed_pawns() {
        // White has a passed pawn on d5 and a rook on the open e-file.
        let pos = Position::from_fen("6k1/5ppp/8/3P4/8/8/5PPP/4R1K1 w - - 0 1").unwrap();
        let ev = evaluate(&pos);
        assert!(ev.features.open_files.contains(&4)); // e-file
        assert_eq!(ev.features.passed_pawns_white, vec![Square::from_algebraic("d5").unwrap()]);
        assert!(ev.terms.file_control > 0);
        assert!(ev.terms.pawn_structure > 0);
    }
}
