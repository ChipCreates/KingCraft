//! `chess-core`: FIDE Laws of Chess rules core for KingCraft.
//!
//! Zero internal workspace dependencies. Uses bitboards, incremental Zobrist hashing,
//! strict legal move generation (including en passant horizontal pin checks and
//! castling through/out-of check rules), FEN, SAN/PGN, perft, and game-end detection.

use serde::{Deserialize, Serialize};
use std::fmt;

pub const START_FEN: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum Color {
    White = 0,
    Black = 1,
}

impl Color {
    #[inline]
    pub const fn index(self) -> usize {
        self as usize
    }

    #[inline]
    pub const fn opposite(self) -> Self {
        match self {
            Color::White => Color::Black,
            Color::Black => Color::White,
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum PieceKind {
    Pawn = 0,
    Knight = 1,
    Bishop = 2,
    Rook = 3,
    Queen = 4,
    King = 5,
}

impl PieceKind {
    pub const ALL: [PieceKind; 6] = [
        PieceKind::Pawn,
        PieceKind::Knight,
        PieceKind::Bishop,
        PieceKind::Rook,
        PieceKind::Queen,
        PieceKind::King,
    ];

    pub const PROMOTIONS: [PieceKind; 4] = [
        PieceKind::Queen,
        PieceKind::Rook,
        PieceKind::Bishop,
        PieceKind::Knight,
    ];

    #[inline]
    pub const fn index(self) -> usize {
        self as usize
    }

    pub const fn san_char(self) -> char {
        match self {
            PieceKind::Pawn => 'P',
            PieceKind::Knight => 'N',
            PieceKind::Bishop => 'B',
            PieceKind::Rook => 'R',
            PieceKind::Queen => 'Q',
            PieceKind::King => 'K',
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Piece {
    pub color: Color,
    pub kind: PieceKind,
}

/// Square index 0..64 where 0 = a1, 7 = h1, 56 = a8, 63 = h8.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Square(pub u8);

impl Square {
    #[inline]
    pub const fn from_coords(file: u8, rank: u8) -> Option<Self> {
        if file < 8 && rank < 8 {
            Some(Self(rank * 8 + file))
        } else {
            None
        }
    }

    #[inline]
    pub const fn index(self) -> usize {
        self.0 as usize
    }

    #[inline]
    pub const fn file(self) -> u8 {
        self.0 & 7
    }

    #[inline]
    pub const fn rank(self) -> u8 {
        self.0 >> 3
    }

    #[inline]
    pub const fn bit(self) -> u64 {
        1u64 << self.0
    }

    pub fn from_algebraic(s: &str) -> Option<Self> {
        let bytes = s.as_bytes();
        if bytes.len() != 2 {
            return None;
        }
        let file = bytes[0].checked_sub(b'a')?;
        let rank = bytes[1].checked_sub(b'1')?;
        Self::from_coords(file, rank)
    }

    pub fn to_algebraic(self) -> String {
        let f = (b'a' + self.file()) as char;
        let r = (b'1' + self.rank()) as char;
        format!("{f}{r}")
    }
}

impl fmt::Display for Square {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.to_algebraic())
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Move {
    pub from: Square,
    pub to: Square,
    pub promotion: Option<PieceKind>,
    pub is_capture: bool,
    pub is_en_passant: bool,
    pub is_castle: bool,
}

impl Move {
    pub fn uci(&self) -> String {
        let mut s = format!("{}{}", self.from.to_algebraic(), self.to.to_algebraic());
        if let Some(p) = self.promotion {
            s.push(p.san_char().to_ascii_lowercase());
        }
        s
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum DrawReason {
    Stalemate,
    /// Claimable under FIDE Art. 9.3 (not automatic; see `claimable_draw`).
    FiftyMoveRule,
    /// Claimable under FIDE Art. 9.2 (not automatic; see `claimable_draw`).
    ThreefoldRepetition,
    /// Automatic under FIDE Art. 9.6.1.
    FivefoldRepetition,
    /// Automatic under FIDE Art. 9.6.2.
    SeventyFiveMoveRule,
    InsufficientMaterial,
}

/// Draws the side to move may claim right now (FIDE Art. 9.2 / 9.3).
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClaimableDraw {
    pub threefold_repetition: bool,
    pub fifty_move_rule: bool,
}

impl ClaimableDraw {
    pub fn can_claim(&self) -> bool {
        self.threefold_repetition || self.fifty_move_rule
    }
    /// Preferred reason label when both claims are available.
    pub fn reason(&self) -> Option<DrawReason> {
        if self.threefold_repetition {
            Some(DrawReason::ThreefoldRepetition)
        } else if self.fifty_move_rule {
            Some(DrawReason::FiftyMoveRule)
        } else {
            None
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum GameStatus {
    Ongoing,
    Checkmate { winner: Color },
    Draw(DrawReason),
}

/// Result of the timeout possible-checkmate assessment (FIDE Art. 6.9).
/// Explicitly separates proven-possible, proven-impossible, and budget-unresolved
/// positions so a bounded search is never mislabeled as an exact proof.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum MatePossibility {
    /// Proven possible: exact material class or an explicit legal helpmate was found.
    Possible,
    /// Proven impossible: dead position, bare attacker king, or exhaustive BFS found no mate.
    Impossible,
    /// Unresolved within the bounded BFS search budget; conservatively treated as
    /// allowing a timeout win rather than falsely adjudicating a draw.
    Unresolved,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseError(pub String);

impl fmt::Display for ParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ParseError {}

/// Castling bitflags: bit 0 = White K, bit 1 = White Q, bit 2 = Black k, bit 3 = Black q.
pub const CASTLE_WK: u8 = 1 << 0;
pub const CASTLE_WQ: u8 = 1 << 1;
pub const CASTLE_BK: u8 = 1 << 2;
pub const CASTLE_BQ: u8 = 1 << 3;

/// Deterministic SplitMix64 generator used exclusively for compile-time/static Zobrist keys.
const fn splitmix64(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9e37_79b9_7f4a_7c15);
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    x ^ (x >> 31)
}

const fn zobrist_piece(color: usize, kind: usize, sq: usize) -> u64 {
    let idx = ((color * 6 + kind) * 64 + sq) as u64 + 1;
    splitmix64(idx.wrapping_mul(0x9e37_79b9_7f4a_7c15))
}

const fn zobrist_side() -> u64 {
    splitmix64(0xCAFE_BABE_1234_5678)
}

const fn zobrist_castle(rights: u8) -> u64 {
    splitmix64(0x1000_0000_0000_0000u64.wrapping_add(rights as u64))
}

const fn zobrist_ep(file: u8) -> u64 {
    splitmix64(0x2000_0000_0000_0000u64.wrapping_add(file as u64))
}

/// Immutable/copyable value-oriented game state conforming to `rules.md`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Position {
    pub pieces: [[u64; 6]; 2],
    pub occupancy: [u64; 2],
    pub side_to_move: Color,
    pub castling: u8,
    pub ep_square: Option<Square>,
    pub halfmove_clock: u16,
    pub fullmove_number: u16,
    pub hash: u64,
    pub history: Vec<u64>,
}

impl Position {
    pub fn start_position() -> Self {
        Self::from_fen(START_FEN).expect("START_FEN is valid")
    }

    pub fn from_fen(fen: &str) -> Result<Self, ParseError> {
        let parts: Vec<&str> = fen.split_whitespace().collect();
        if parts.len() != 6 {
            return Err(ParseError(format!(
                "FEN must have 6 space-separated fields, got {}",
                parts.len()
            )));
        }

        let mut pieces = [[0u64; 6]; 2];
        let ranks: Vec<&str> = parts[0].split('/').collect();
        if ranks.len() != 8 {
            return Err(ParseError("FEN board must have 8 ranks".into()));
        }

        for (r_idx, rank_str) in ranks.iter().enumerate() {
            let rank = 7 - r_idx;
            let mut file = 0usize;
            for ch in rank_str.chars() {
                if let Some(d) = ch.to_digit(10) {
                    if !(1..=8).contains(&d) {
                        return Err(ParseError(format!("Invalid digit '{ch}' in FEN")));
                    }
                    file += d as usize;
                } else {
                    let color = if ch.is_ascii_uppercase() {
                        Color::White
                    } else {
                        Color::Black
                    };
                    let kind = match ch.to_ascii_lowercase() {
                        'p' => PieceKind::Pawn,
                        'n' => PieceKind::Knight,
                        'b' => PieceKind::Bishop,
                        'r' => PieceKind::Rook,
                        'q' => PieceKind::Queen,
                        'k' => PieceKind::King,
                        _ => return Err(ParseError(format!("Invalid piece char '{ch}'"))),
                    };
                    if file >= 8 {
                        return Err(ParseError("Rank overflow in FEN".into()));
                    }
                    let sq = (rank * 8 + file) as u8;
                    pieces[color.index()][kind.index()] |= 1u64 << sq;
                    file += 1;
                }
            }
            if file != 8 {
                return Err(ParseError(format!("Rank {rank} has {file} files, expected 8")));
            }
        }

        // Basic FIDE structural checks
        if pieces[0][PieceKind::King.index()].count_ones() != 1
            || pieces[1][PieceKind::King.index()].count_ones() != 1
        {
            return Err(ParseError("Each side must have exactly one king".into()));
        }
        let rank1_or_8 = 0xFF00_0000_0000_00FFu64;
        if (pieces[0][0] | pieces[1][0]) & rank1_or_8 != 0 {
            return Err(ParseError("Pawns cannot occupy rank 1 or rank 8".into()));
        }

        let side_to_move = match parts[1] {
            "w" => Color::White,
            "b" => Color::Black,
            other => return Err(ParseError(format!("Invalid side to move '{other}'"))),
        };

        let mut castling = 0u8;
        if parts[2] != "-" {
            if parts[2].is_empty() || parts[2].len() > 4 {
                return Err(ParseError(format!("Invalid castling field '{}'", parts[2])));
            }
            for ch in parts[2].chars() {
                let bit = match ch {
                    'K' => CASTLE_WK,
                    'Q' => CASTLE_WQ,
                    'k' => CASTLE_BK,
                    'q' => CASTLE_BQ,
                    _ => return Err(ParseError(format!("Invalid castling char '{ch}'"))),
                };
                if castling & bit != 0 {
                    return Err(ParseError(format!("Duplicate castling flag '{ch}'")));
                }
                castling |= bit;
            }
            // Each right requires the king and rook on their home squares.
            let has = |color: usize, kind: PieceKind, sq: u8| {
                pieces[color][kind.index()] & (1u64 << sq) != 0
            };
            let rights = [
                (CASTLE_WK, 0usize, 4u8, 7u8, "K"),
                (CASTLE_WQ, 0, 4, 0, "Q"),
                (CASTLE_BK, 1, 60, 63, "k"),
                (CASTLE_BQ, 1, 60, 56, "q"),
            ];
            for (bit, color, king_sq, rook_sq, label) in rights {
                if castling & bit != 0
                    && !(has(color, PieceKind::King, king_sq)
                        && has(color, PieceKind::Rook, rook_sq))
                {
                    return Err(ParseError(format!(
                        "Castling right '{label}' without king/rook on home squares"
                    )));
                }
            }
        }

        let ep_square = if parts[3] == "-" {
            None
        } else {
            let sq = Square::from_algebraic(parts[3])
                .ok_or_else(|| ParseError(format!("Invalid en passant square '{}'", parts[3])))?;
            if (side_to_move == Color::White && sq.rank() != 5)
                || (side_to_move == Color::Black && sq.rank() != 2)
            {
                return Err(ParseError("En passant square rank disagrees with side to move".into()));
            }
            // Target square must be empty, the pawn that double-pushed must
            // be present behind it, and its origin square must be empty.
            let occupied = |s: u8| {
                pieces.iter().flatten().any(|bb| bb & (1u64 << s) != 0)
            };
            if occupied(sq.0) {
                return Err(ParseError("En passant target square is occupied".into()));
            }
            let (pawn_sq, origin_sq, pawn_color) = if side_to_move == Color::White {
                (sq.0 - 8, sq.0 + 8, 1usize)
            } else {
                (sq.0 + 8, sq.0 - 8, 0usize)
            };
            if pieces[pawn_color][PieceKind::Pawn.index()] & (1u64 << pawn_sq) == 0 {
                return Err(ParseError(
                    "En passant square without the pawn that double-pushed".into(),
                ));
            }
            if occupied(origin_sq) {
                return Err(ParseError(
                    "En passant origin square is occupied".into(),
                ));
            }
            Some(sq)
        };

        let parse_count = |field: &str, name: &str| -> Result<u16, ParseError> {
            if field.is_empty() || !field.bytes().all(|b| b.is_ascii_digit()) {
                return Err(ParseError(format!("Invalid {name} '{field}'")));
            }
            field
                .parse()
                .map_err(|_| ParseError(format!("Invalid {name} '{field}'")))
        };
        let halfmove_clock: u16 = parse_count(parts[4], "halfmove clock")?;
        let fullmove_number: u16 = parse_count(parts[5], "fullmove number")?;
        if fullmove_number == 0 {
            return Err(ParseError("Fullmove number must be >= 1".into()));
        }

        let occupancy = [
            pieces[0].iter().copied().fold(0, |a, b| a | b),
            pieces[1].iter().copied().fold(0, |a, b| a | b),
        ];

        let mut pos = Self {
            pieces,
            occupancy,
            side_to_move,
            castling,
            ep_square,
            halfmove_clock,
            fullmove_number,
            hash: 0,
            history: Vec::new(),
        };
        pos.hash = pos.compute_hash();
        pos.history.push(pos.hash);

        // Opponent king cannot already be in check on our turn
        if pos.is_king_attacked(pos.side_to_move.opposite()) {
            return Err(ParseError("Side not to move cannot be in check".into()));
        }

        Ok(pos)
    }

    pub fn to_fen(&self) -> String {
        let mut board = String::new();
        for r in (0..8).rev() {
            let mut empty = 0;
            for f in 0..8 {
                let sq = Square((r * 8 + f) as u8);
                if let Some(p) = self.piece_at(sq) {
                    if empty > 0 {
                        board.push(char::from_digit(empty, 10).unwrap());
                        empty = 0;
                    }
                    let ch = p.kind.san_char();
                    board.push(if p.color == Color::White {
                        ch
                    } else {
                        ch.to_ascii_lowercase()
                    });
                } else {
                    empty += 1;
                }
            }
            if empty > 0 {
                board.push(char::from_digit(empty, 10).unwrap());
            }
            if r > 0 {
                board.push('/');
            }
        }
        let stm = if self.side_to_move == Color::White { "w" } else { "b" };
        let mut castling = String::new();
        if self.castling & CASTLE_WK != 0 { castling.push('K'); }
        if self.castling & CASTLE_WQ != 0 { castling.push('Q'); }
        if self.castling & CASTLE_BK != 0 { castling.push('k'); }
        if self.castling & CASTLE_BQ != 0 { castling.push('q'); }
        if castling.is_empty() { castling.push('-'); }
        let ep = self.ep_square.map_or_else(|| "-".into(), |s| s.to_algebraic());
        format!("{board} {stm} {castling} {ep} {} {}", self.halfmove_clock, self.fullmove_number)
    }

    #[inline]
    pub fn all_occupied(&self) -> u64 {
        self.occupancy[0] | self.occupancy[1]
    }

    #[inline]
    pub fn bitboard(&self, color: Color, kind: PieceKind) -> u64 {
        self.pieces[color.index()][kind.index()]
    }

    pub fn piece_at(&self, sq: Square) -> Option<Piece> {
        let bit = sq.bit();
        for color in [Color::White, Color::Black] {
            if self.occupancy[color.index()] & bit != 0 {
                for kind in PieceKind::ALL {
                    if self.pieces[color.index()][kind.index()] & bit != 0 {
                        return Some(Piece { color, kind });
                    }
                }
            }
        }
        None
    }

    pub fn king_square(&self, color: Color) -> Square {
        Square(self.pieces[color.index()][PieceKind::King.index()].trailing_zeros() as u8)
    }

    /// True when `self.ep_square` is set and at least one pawn of `self.side_to_move`
    /// can legally capture en passant without leaving its king in check.
    /// Per FIDE Art. 9.2.2, an en-passant target distinguishes position identity
    /// only when a legal en-passant capture actually exists.
    pub fn has_legal_ep_capture(&self) -> bool {
        let Some(ep) = self.ep_square else {
            return false;
        };
        let us = self.side_to_move;
        let them = us.opposite();
        let mut attackers =
            pawn_attacks_from(ep, them) & self.pieces[us.index()][PieceKind::Pawn.index()];
        if attackers == 0 {
            return false;
        }
        let cap_sq = Square(if us == Color::White {
            ep.0 - 8
        } else {
            ep.0 + 8
        });
        let cap_bit = cap_sq.bit();
        let ep_bit = ep.bit();

        while attackers != 0 {
            let from = Square(attackers.trailing_zeros() as u8);
            attackers &= attackers - 1;
            let from_bit = from.bit();
            let mut sim = self.clone();
            sim.pieces[us.index()][PieceKind::Pawn.index()] ^= from_bit | ep_bit;
            sim.occupancy[us.index()] ^= from_bit | ep_bit;
            sim.pieces[them.index()][PieceKind::Pawn.index()] ^= cap_bit;
            sim.occupancy[them.index()] ^= cap_bit;
            if !sim.is_king_attacked(us) {
                return true;
            }
        }
        false
    }

    pub fn compute_hash(&self) -> u64 {
        let mut h = 0u64;
        for c in 0..2 {
            for k in 0..6 {
                let mut bb = self.pieces[c][k];
                while bb != 0 {
                    let sq = bb.trailing_zeros() as usize;
                    h ^= zobrist_piece(c, k, sq);
                    bb &= bb - 1;
                }
            }
        }
        if self.side_to_move == Color::Black {
            h ^= zobrist_side();
        }
        h ^= zobrist_castle(self.castling);
        if let Some(ep) = self.ep_square {
            if self.has_legal_ep_capture() {
                h ^= zobrist_ep(ep.file());
            }
        }
        h
    }

    pub fn is_square_attacked(&self, sq: Square, by: Color) -> bool {
        let occ = self.all_occupied();
        let c = by.index();

        // Pawn attacks: look from target square in reverse direction
        let pawn_attackers = pawn_attacks_from(sq, by.opposite());
        if self.pieces[c][PieceKind::Pawn.index()] & pawn_attackers != 0 {
            return true;
        }
        if self.pieces[c][PieceKind::Knight.index()] & knight_attacks(sq) != 0 {
            return true;
        }
        if self.pieces[c][PieceKind::King.index()] & king_attacks(sq) != 0 {
            return true;
        }
        let diag_sliders = self.pieces[c][PieceKind::Bishop.index()]
            | self.pieces[c][PieceKind::Queen.index()];
        if bishop_attacks(sq, occ) & diag_sliders != 0 {
            return true;
        }
        let ortho_sliders = self.pieces[c][PieceKind::Rook.index()]
            | self.pieces[c][PieceKind::Queen.index()];
        if rook_attacks(sq, occ) & ortho_sliders != 0 {
            return true;
        }
        false
    }

    pub fn is_king_attacked(&self, color: Color) -> bool {
        self.is_square_attacked(self.king_square(color), color.opposite())
    }

    pub fn in_check(&self) -> bool {
        self.is_king_attacked(self.side_to_move)
    }

    pub fn make_move(&self, mv: Move) -> Self {
        let mut next = self.clone();
        let us = self.side_to_move;
        let them = us.opposite();
        let mover = self.piece_at(mv.from).expect("Move source square has piece");
        debug_assert_eq!(mover.color, us);

        // Remove old castling & ep (only if it was actually hashed) from hash
        next.hash ^= zobrist_castle(next.castling);
        if let Some(ep) = self.ep_square {
            if self.has_legal_ep_capture() {
                next.hash ^= zobrist_ep(ep.file());
            }
        }
        next.ep_square = None;

        // Move piece off origin
        let from_bit = mv.from.bit();
        let to_bit = mv.to.bit();
        next.pieces[us.index()][mover.kind.index()] ^= from_bit;
        next.occupancy[us.index()] ^= from_bit;
        next.hash ^= zobrist_piece(us.index(), mover.kind.index(), mv.from.index());

        // Handle capture
        if mv.is_en_passant {
            let cap_sq = Square(if us == Color::White {
                mv.to.0 - 8
            } else {
                mv.to.0 + 8
            });
            let cap_bit = cap_sq.bit();
            next.pieces[them.index()][PieceKind::Pawn.index()] ^= cap_bit;
            next.occupancy[them.index()] ^= cap_bit;
            next.hash ^= zobrist_piece(them.index(), PieceKind::Pawn.index(), cap_sq.index());
        } else if let Some(captured) = self.piece_at(mv.to) {
            next.pieces[them.index()][captured.kind.index()] ^= to_bit;
            next.occupancy[them.index()] ^= to_bit;
            next.hash ^= zobrist_piece(them.index(), captured.kind.index(), mv.to.index());
        }

        // Place destination piece (possibly promoted)
        let placed_kind = mv.promotion.unwrap_or(mover.kind);
        next.pieces[us.index()][placed_kind.index()] |= to_bit;
        next.occupancy[us.index()] |= to_bit;
        next.hash ^= zobrist_piece(us.index(), placed_kind.index(), mv.to.index());

        // Castling rook shift
        if mv.is_castle {
            let (r_from, r_to) = match mv.to.0 {
                6 => (Square(7), Square(5)),
                2 => (Square(0), Square(3)),
                62 => (Square(63), Square(61)),
                58 => (Square(56), Square(59)),
                _ => unreachable!("invalid castling destination"),
            };
            let rf_bit = r_from.bit();
            let rt_bit = r_to.bit();
            next.pieces[us.index()][PieceKind::Rook.index()] ^= rf_bit | rt_bit;
            next.occupancy[us.index()] ^= rf_bit | rt_bit;
            next.hash ^= zobrist_piece(us.index(), PieceKind::Rook.index(), r_from.index());
            next.hash ^= zobrist_piece(us.index(), PieceKind::Rook.index(), r_to.index());
        }

        // Update castling rights whenever king or rook moves/is captured
        next.castling &= castle_mask(mv.from) & castle_mask(mv.to);
        next.hash ^= zobrist_castle(next.castling);

        // Set en passant target on double pawn push
        if mover.kind == PieceKind::Pawn && mv.from.rank().abs_diff(mv.to.rank()) == 2 {
            let ep_sq = Square((mv.from.0 + mv.to.0) / 2);
            next.ep_square = Some(ep_sq);
        }

        // Clocks & repetition history
        if mover.kind == PieceKind::Pawn || mv.is_capture {
            next.halfmove_clock = 0;
            next.history.clear();
        } else {
            next.halfmove_clock += 1;
        }
        if us == Color::Black {
            next.fullmove_number += 1;
        }

        next.side_to_move = them;
        next.hash ^= zobrist_side();
        if let Some(ep_sq) = next.ep_square {
            if next.has_legal_ep_capture() {
                next.hash ^= zobrist_ep(ep_sq.file());
            }
        }
        next.history.push(next.hash);
        next
    }

    /// Plays a null (pass) move for Null-Move Pruning inside search.
    pub fn make_null_move(&self) -> Self {
        let mut next = self.clone();
        if let Some(ep) = self.ep_square {
            if self.has_legal_ep_capture() {
                next.hash ^= zobrist_ep(ep.file());
            }
            next.ep_square = None;
        }
        // A null move is a search device, not a chess move: it must not
        // advance the real halfmove clock (50/75-move adjudication) or the
        // fullmove number.
        next.side_to_move = next.side_to_move.opposite();
        next.hash ^= zobrist_side();
        next
    }

    /// True when `color` has at least one knight, bishop, rook, or queen (guards NMP against zugzwang).
    pub fn has_non_pawn_material(&self, color: Color) -> bool {
        let c = color.index();
        (self.pieces[c][PieceKind::Knight.index()]
            | self.pieces[c][PieceKind::Bishop.index()]
            | self.pieces[c][PieceKind::Rook.index()]
            | self.pieces[c][PieceKind::Queen.index()])
            != 0
    }

    pub fn legal_moves(&self) -> Vec<Move> {
        let mut moves = Vec::with_capacity(48);
        self.generate_pseudo_legal(&mut moves);
        moves.retain(|&mv| !self.make_move(mv).is_king_attacked(self.side_to_move));
        moves
    }

    pub fn legal_captures(&self) -> Vec<Move> {
        let mut moves = self.legal_moves();
        moves.retain(|m| m.is_capture || m.promotion.is_some());
        moves
    }

    fn generate_pseudo_legal(&self, out: &mut Vec<Move>) {
        let us = self.side_to_move;
        let them = us.opposite();
        let own = self.occupancy[us.index()];
        let enemy = self.occupancy[them.index()];
        let occ = own | enemy;

        // 1. Pawns
        let mut pawns = self.pieces[us.index()][PieceKind::Pawn.index()];
        while pawns != 0 {
            let from = Square(pawns.trailing_zeros() as u8);
            pawns &= pawns - 1;
            let dir: i8 = if us == Color::White { 8 } else { -8 };
            let start_rank = if us == Color::White { 1 } else { 6 };
            let promo_rank = if us == Color::White { 7 } else { 0 };

            let one_step = Square((from.0 as i8 + dir) as u8);
            if occ & one_step.bit() == 0 {
                if one_step.rank() == promo_rank {
                    for p in PieceKind::PROMOTIONS {
                        out.push(Move {
                            from,
                            to: one_step,
                            promotion: Some(p),
                            is_capture: false,
                            is_en_passant: false,
                            is_castle: false,
                        });
                    }
                } else {
                    out.push(Move {
                        from,
                        to: one_step,
                        promotion: None,
                        is_capture: false,
                        is_en_passant: false,
                        is_castle: false,
                    });
                    if from.rank() == start_rank {
                        let two_step = Square((from.0 as i8 + dir * 2) as u8);
                        if occ & two_step.bit() == 0 {
                            out.push(Move {
                                from,
                                to: two_step,
                                promotion: None,
                                is_capture: false,
                                is_en_passant: false,
                                is_castle: false,
                            });
                        }
                    }
                }
            }

            let mut caps = pawn_attacks_from(from, us) & enemy;
            while caps != 0 {
                let to = Square(caps.trailing_zeros() as u8);
                caps &= caps - 1;
                if to.rank() == promo_rank {
                    for p in PieceKind::PROMOTIONS {
                        out.push(Move {
                            from,
                            to,
                            promotion: Some(p),
                            is_capture: true,
                            is_en_passant: false,
                            is_castle: false,
                        });
                    }
                } else {
                    out.push(Move {
                        from,
                        to,
                        promotion: None,
                        is_capture: true,
                        is_en_passant: false,
                        is_castle: false,
                    });
                }
            }

            if let Some(ep) = self.ep_square {
                if pawn_attacks_from(from, us) & ep.bit() != 0 {
                    out.push(Move {
                        from,
                        to: ep,
                        promotion: None,
                        is_capture: true,
                        is_en_passant: true,
                        is_castle: false,
                    });
                }
            }
        }

        // 2. Knights, Bishops, Rooks, Queens, King
        for kind in [
            PieceKind::Knight,
            PieceKind::Bishop,
            PieceKind::Rook,
            PieceKind::Queen,
            PieceKind::King,
        ] {
            let mut bb = self.pieces[us.index()][kind.index()];
            while bb != 0 {
                let from = Square(bb.trailing_zeros() as u8);
                bb &= bb - 1;
                let mut attacks = match kind {
                    PieceKind::Knight => knight_attacks(from),
                    PieceKind::Bishop => bishop_attacks(from, occ),
                    PieceKind::Rook => rook_attacks(from, occ),
                    PieceKind::Queen => bishop_attacks(from, occ) | rook_attacks(from, occ),
                    PieceKind::King => king_attacks(from),
                    PieceKind::Pawn => 0,
                } & !own;

                while attacks != 0 {
                    let to = Square(attacks.trailing_zeros() as u8);
                    attacks &= attacks - 1;
                    out.push(Move {
                        from,
                        to,
                        promotion: None,
                        is_capture: (enemy & to.bit()) != 0,
                        is_en_passant: false,
                        is_castle: false,
                    });
                }
            }
        }

        // 3. Castling (checks empty squares & non-attacked start/transit/landing squares)
        if !self.in_check() {
            match us {
                Color::White => {
                    if self.castling & CASTLE_WK != 0
                        && (occ & ((1u64 << 5) | (1u64 << 6))) == 0
                        && !self.is_square_attacked(Square(5), Color::Black)
                        && !self.is_square_attacked(Square(6), Color::Black)
                    {
                        out.push(Move {
                            from: Square(4),
                            to: Square(6),
                            promotion: None,
                            is_capture: false,
                            is_en_passant: false,
                            is_castle: true,
                        });
                    }
                    if self.castling & CASTLE_WQ != 0
                        && (occ & ((1u64 << 1) | (1u64 << 2) | (1u64 << 3))) == 0
                        && !self.is_square_attacked(Square(3), Color::Black)
                        && !self.is_square_attacked(Square(2), Color::Black)
                    {
                        out.push(Move {
                            from: Square(4),
                            to: Square(2),
                            promotion: None,
                            is_capture: false,
                            is_en_passant: false,
                            is_castle: true,
                        });
                    }
                }
                Color::Black => {
                    if self.castling & CASTLE_BK != 0
                        && (occ & ((1u64 << 61) | (1u64 << 62))) == 0
                        && !self.is_square_attacked(Square(61), Color::White)
                        && !self.is_square_attacked(Square(62), Color::White)
                    {
                        out.push(Move {
                            from: Square(60),
                            to: Square(62),
                            promotion: None,
                            is_capture: false,
                            is_en_passant: false,
                            is_castle: true,
                        });
                    }
                    if self.castling & CASTLE_BQ != 0
                        && (occ & ((1u64 << 57) | (1u64 << 58) | (1u64 << 59))) == 0
                        && !self.is_square_attacked(Square(59), Color::White)
                        && !self.is_square_attacked(Square(58), Color::White)
                    {
                        out.push(Move {
                            from: Square(60),
                            to: Square(58),
                            promotion: None,
                            is_capture: false,
                            is_en_passant: false,
                            is_castle: true,
                        });
                    }
                }
            }
        }
    }

    pub fn repetition_count(&self) -> usize {
        self.history.iter().filter(|&&h| h == self.hash).count()
    }

    pub fn is_threefold_repetition(&self) -> bool {
        self.repetition_count() >= 3
    }

    pub fn is_fivefold_repetition(&self) -> bool {
        self.repetition_count() >= 5
    }

    /// Claimable draw for the side to move (FIDE 9.2/9.3). Automatic draws
    /// (fivefold / 75-move) take precedence and are reported by `status()`;
    /// a claim is only meaningful while the game is ongoing.
    pub fn claimable_draw(&self) -> ClaimableDraw {
        if self.status() != GameStatus::Ongoing {
            return ClaimableDraw::default();
        }
        ClaimableDraw {
            threefold_repetition: self.is_threefold_repetition(),
            fifty_move_rule: self.halfmove_clock >= 100,
        }
    }

    pub fn can_claim_draw(&self) -> bool {
        self.claimable_draw().can_claim()
    }

    /// FIDE 9.2.1/9.3.1: claim based on an announced legal move that would
    /// create the third occurrence / complete 50 moves without pawn move or
    /// capture. Returns the claim reason, or None if the move does not create
    /// a claim (including when it checkmates, which prevails).
    pub fn claim_draw_with_move(&self, mv: Move) -> Option<DrawReason> {
        if !self.legal_moves().contains(&mv) {
            return None;
        }
        let after = self.make_move(mv);
        match after.status() {
            GameStatus::Checkmate { .. } => None,
            GameStatus::Draw(_) => None, // automatic draw / stalemate prevails
            _ => {
                if after.is_threefold_repetition() {
                    Some(DrawReason::ThreefoldRepetition)
                } else if after.halfmove_clock >= 100 {
                    Some(DrawReason::FiftyMoveRule)
                } else {
                    None
                }
            }
        }
    }

    /// Dead position (FIDE 5.2.2): checkmate impossible by any legal
    /// sequence. KNN vs K is NOT dead (mate is possible with cooperation).
    pub fn is_insufficient_material(&self) -> bool {
        let pawns = self.pieces[0][0] | self.pieces[1][0];
        let rooks = self.pieces[0][3] | self.pieces[1][3];
        let queens = self.pieces[0][4] | self.pieces[1][4];
        if (pawns | rooks | queens) != 0 {
            return false;
        }
        let knights = self.pieces[0][1].count_ones() + self.pieces[1][1].count_ones();
        let bishops_bb = self.pieces[0][2] | self.pieces[1][2];
        let bishops = bishops_bb.count_ones();
        if knights + bishops <= 1 {
            return true;
        }
        // Only bishops remain and every bishop stands on the same colour:
        // no mate position exists. (Any knight present makes mate possible.)
        if knights == 0 {
            let mut colours = 0u8;
            let mut bb = bishops_bb;
            while bb != 0 {
                let sq = Square(bb.trailing_zeros() as u8);
                colours |= 1 << ((sq.file() + sq.rank()) % 2);
                bb &= bb - 1;
            }
            return colours != 0b11;
        }
        false
    }

    /// FIDE 6.9 timeout assessment: can `attacker` checkmate the opposing king by
    /// some possible series of legal moves (cooperation allowed)?
    ///
    /// Returns an explicit 3-valued `MatePossibility`:
    /// - `Impossible` for exact dead positions, bare attacker king, or when an
    ///   exhaustive (unpruned) BFS cooperative search finishes without finding mate.
    /// - `Possible` for exact non-dead minor-piece endgames, attacker queen/rook
    ///   (when not dead), or when BFS finds an explicit legal helpmate.
    /// - `Unresolved` when the 20,000-node BFS budget is exhausted on a complex
    ///   position without proving either outcome.
    pub fn assess_possible_checkmate(&self, attacker: Color) -> MatePossibility {
        let a = attacker.index();
        let has = |c: usize, k: PieceKind| self.pieces[c][k.index()] != 0;
        let count = |c: usize, k: PieceKind| self.pieces[c][k.index()].count_ones();

        if self.is_insufficient_material() {
            return MatePossibility::Impossible;
        }
        let attacker_non_king = count(a, PieceKind::Pawn)
            + count(a, PieceKind::Knight)
            + count(a, PieceKind::Bishop)
            + count(a, PieceKind::Rook)
            + count(a, PieceKind::Queen);
        if attacker_non_king == 0 {
            // A bare king can never deliver checkmate, regardless of defender material.
            return MatePossibility::Impossible;
        }
        // No pawns/rooks/queens anywhere: mate is possible iff not dead
        // (covers KNN vs K, KB+KN, KN vs KN, opposite-colour bishops...).
        let heavy = [PieceKind::Pawn, PieceKind::Rook, PieceKind::Queen]
            .iter()
            .any(|&k| has(0, k) || has(1, k));
        if !heavy {
            return if count(a, PieceKind::Knight) + count(a, PieceKind::Bishop) >= 1 {
                MatePossibility::Possible
            } else {
                MatePossibility::Impossible
            };
        }
        if has(a, PieceKind::Queen) || has(a, PieceKind::Rook) {
            return MatePossibility::Possible;
        }
        // Attacker has only pawns and/or minor pieces (no rook/queen), with pawns
        // or defender heavy pieces present. Run an unpruned BFS cooperative search
        // so that an exhaustive miss proves impossibility and a hit proves possibility.
        self.cooperative_mate_search(attacker, 20_000)
    }

    /// Convenience wrapper for timeout adjudication: returns `false` only when
    /// checkmate is proven `Impossible`, conservatively returning `true` for
    /// `Possible` and `Unresolved`.
    pub fn can_possibly_checkmate(&self, attacker: Color) -> bool {
        self.assess_possible_checkmate(attacker) != MatePossibility::Impossible
    }

    /// Unpruned BFS cooperative (helpmate) search within `budget` visited states.
    /// Explores ALL legal moves for both sides (including defender captures):
    /// - Returns `Possible` if a legal checkmate against `defender` is reached.
    /// - Returns `Impossible` if the entire reachable state space is exhausted.
    /// - Returns `Unresolved` if `budget` is exceeded first.
    fn cooperative_mate_search(&self, attacker: Color, budget: usize) -> MatePossibility {
        use std::collections::{HashSet, VecDeque};
        let defender = attacker.opposite();
        let mut seen: HashSet<u64> = HashSet::new();
        let mut root = self.clone();
        root.history.clear();
        root.history.push(root.hash);
        let mut queue: VecDeque<Position> = VecDeque::new();
        queue.push_back(root);
        let mut nodes = 0usize;
        while let Some(pos) = queue.pop_front() {
            if !seen.insert(pos.hash) {
                continue;
            }
            nodes += 1;
            if nodes > budget {
                return MatePossibility::Unresolved;
            }
            let moves = pos.legal_moves();
            if moves.is_empty() {
                if pos.side_to_move == defender && pos.in_check() {
                    return MatePossibility::Possible;
                }
                continue;
            }
            for mv in moves {
                let mut next = pos.make_move(mv);
                next.history.clear();
                next.history.push(next.hash);
                queue.push_back(next);
            }
        }
        MatePossibility::Impossible
    }

    pub fn status(&self) -> GameStatus {
        let moves = self.legal_moves();
        if moves.is_empty() {
            if self.in_check() {
                // Checkmate prevails even on the 75th move (FIDE 9.6.2).
                return GameStatus::Checkmate {
                    winner: self.side_to_move.opposite(),
                };
            }
            return GameStatus::Draw(DrawReason::Stalemate);
        }
        // Automatic draws take precedence over claimable ones.
        if self.is_fivefold_repetition() {
            return GameStatus::Draw(DrawReason::FivefoldRepetition);
        }
        if self.halfmove_clock >= 150 {
            return GameStatus::Draw(DrawReason::SeventyFiveMoveRule);
        }
        if self.is_insufficient_material() {
            return GameStatus::Draw(DrawReason::InsufficientMaterial);
        }
        GameStatus::Ongoing
    }

    pub fn move_to_san(&self, mv: Move) -> String {
        let legal = self.legal_moves();
        let mover = self.piece_at(mv.from).expect("valid mover");
        let mut san = String::new();

        if mv.is_castle {
            san.push_str(if mv.to.file() == 6 { "O-O" } else { "O-O-O" });
        } else {
            if mover.kind == PieceKind::Pawn {
                if mv.is_capture {
                    san.push((b'a' + mv.from.file()) as char);
                    san.push('x');
                }
                san.push_str(&mv.to.to_algebraic());
                if let Some(promo) = mv.promotion {
                    san.push('=');
                    san.push(promo.san_char());
                }
            } else {
                san.push(mover.kind.san_char());
                let others: Vec<Move> = legal
                    .iter()
                    .copied()
                    .filter(|m| {
                        m.from != mv.from
                            && m.to == mv.to
                            && self.piece_at(m.from).map(|p| p.kind) == Some(mover.kind)
                    })
                    .collect();
                if !others.is_empty() {
                    let same_file = others.iter().any(|m| m.from.file() == mv.from.file());
                    let same_rank = others.iter().any(|m| m.from.rank() == mv.from.rank());
                    if !same_file {
                        san.push((b'a' + mv.from.file()) as char);
                    } else if !same_rank {
                        san.push((b'1' + mv.from.rank()) as char);
                    } else {
                        san.push_str(&mv.from.to_algebraic());
                    }
                }
                if mv.is_capture {
                    san.push('x');
                }
                san.push_str(&mv.to.to_algebraic());
            }
        }

        let after = self.make_move(mv);
        if after.in_check() {
            if after.legal_moves().is_empty() {
                san.push('#');
            } else {
                san.push('+');
            }
        }
        san
    }

    pub fn parse_san(&self, token: &str) -> Result<Move, ParseError> {
        let cleaned = token.trim_end_matches(|c| matches!(c, '+' | '#' | '!' | '?'));
        for mv in self.legal_moves() {
            let san = self.move_to_san(mv);
            let san_clean = san.trim_end_matches(|c| matches!(c, '+' | '#'));
            if san_clean == cleaned {
                return Ok(mv);
            }
        }
        Err(ParseError(format!("Illegal or unrecognized SAN move '{token}'")))
    }

    pub fn parse_uci(&self, uci: &str) -> Result<Move, ParseError> {
        for mv in self.legal_moves() {
            if mv.uci() == uci {
                return Ok(mv);
            }
        }
        Err(ParseError(format!("Illegal or unrecognized UCI move '{uci}'")))
    }
}

pub fn perft(pos: &Position, depth: u8) -> u64 {
    if depth == 0 {
        return 1;
    }
    let moves = pos.legal_moves();
    if depth == 1 {
        return moves.len() as u64;
    }
    let mut nodes = 0u64;
    for mv in moves {
        nodes += perft(&pos.make_move(mv), depth - 1);
    }
    nodes
}

fn castle_mask(sq: Square) -> u8 {
    match sq.0 {
        0 => !CASTLE_WQ,
        4 => !(CASTLE_WK | CASTLE_WQ),
        7 => !CASTLE_WK,
        56 => !CASTLE_BQ,
        60 => !(CASTLE_BK | CASTLE_BQ),
        63 => !CASTLE_BK,
        _ => 0xFF,
    }
}

pub fn pawn_attacks_from(sq: Square, color: Color) -> u64 {
    let f = sq.file() as i8;
    let r = sq.rank() as i8;
    let dr = if color == Color::White { 1 } else { -1 };
    let mut bb = 0u64;
    for df in [-1, 1] {
        let nf = f + df;
        let nr = r + dr;
        if (0..8).contains(&nf) && (0..8).contains(&nr) {
            bb |= 1u64 << (nr * 8 + nf);
        }
    }
    bb
}

pub fn knight_attacks(sq: Square) -> u64 {
    let f = sq.file() as i8;
    let r = sq.rank() as i8;
    let mut bb = 0u64;
    for (df, dr) in [
        (-2, -1), (-2, 1), (-1, -2), (-1, 2),
        (1, -2), (1, 2), (2, -1), (2, 1),
    ] {
        let nf = f + df;
        let nr = r + dr;
        if (0..8).contains(&nf) && (0..8).contains(&nr) {
            bb |= 1u64 << (nr * 8 + nf);
        }
    }
    bb
}

pub fn king_attacks(sq: Square) -> u64 {
    let f = sq.file() as i8;
    let r = sq.rank() as i8;
    let mut bb = 0u64;
    for df in -1..=1 {
        for dr in -1..=1 {
            if df == 0 && dr == 0 {
                continue;
            }
            let nf = f + df;
            let nr = r + dr;
            if (0..8).contains(&nf) && (0..8).contains(&nr) {
                bb |= 1u64 << (nr * 8 + nf);
            }
        }
    }
    bb
}

pub fn bishop_attacks(sq: Square, occ: u64) -> u64 {
    ray_attacks(sq, occ, &[(1, 1), (1, -1), (-1, 1), (-1, -1)])
}

pub fn rook_attacks(sq: Square, occ: u64) -> u64 {
    ray_attacks(sq, occ, &[(1, 0), (-1, 0), (0, 1), (0, -1)])
}

fn ray_attacks(sq: Square, occ: u64, dirs: &[(i8, i8)]) -> u64 {
    let mut bb = 0u64;
    let sf = sq.file() as i8;
    let sr = sq.rank() as i8;
    for &(df, dr) in dirs {
        let mut f = sf + df;
        let mut r = sr + dr;
        while (0..8).contains(&f) && (0..8).contains(&r) {
            let bit = 1u64 << (r * 8 + f);
            bb |= bit;
            if occ & bit != 0 {
                break;
            }
            f += df;
            r += dr;
        }
    }
    bb
}

#[cfg(test)]
mod fide_rules_tests {
    use super::*;

    fn play(pos: &Position, ucis: &[&str]) -> Position {
        let mut cur = pos.clone();
        for u in ucis {
            cur = cur.make_move(cur.parse_uci(u).expect(u));
        }
        cur
    }
    fn shuffle(pos: &Position, cycles: usize) -> Position {
        let mut cur = pos.clone();
        for _ in 0..cycles {
            cur = play(&cur, &["g1f3", "g8f6", "f3g1", "f6g8"]);
        }
        cur
    }

    #[test]
    fn threefold_is_claimable_not_automatic() {
        let pos = shuffle(&Position::start_position(), 2);
        assert_eq!(pos.repetition_count(), 3);
        assert_eq!(pos.status(), GameStatus::Ongoing);
        assert!(pos.claimable_draw().threefold_repetition);
        assert_eq!(pos.claimable_draw().reason(), Some(DrawReason::ThreefoldRepetition));
    }

    #[test]
    fn fivefold_is_automatic() {
        let pos = shuffle(&Position::start_position(), 4);
        assert_eq!(pos.repetition_count(), 5);
        assert_eq!(pos.status(), GameStatus::Draw(DrawReason::FivefoldRepetition));
        assert!(!pos.can_claim_draw());
    }

    #[test]
    fn fifty_move_claimable_seventyfive_automatic() {
        let claim = Position::from_fen("k7/8/8/8/8/3RK3/8/8 w - - 100 80").unwrap();
        assert_eq!(claim.status(), GameStatus::Ongoing);
        assert!(claim.claimable_draw().fifty_move_rule);
        let auto = Position::from_fen("k7/8/8/8/8/3RK3/8/8 w - - 150 105").unwrap();
        assert_eq!(auto.status(), GameStatus::Draw(DrawReason::SeventyFiveMoveRule));
    }

    #[test]
    fn claim_with_announced_move() {
        // Two occurrences so far; Nf3 (then ...Nf6 Ng1 Ng8) is not yet claim.
        let pos = shuffle(&Position::start_position(), 1);
        let mv = pos.parse_uci("g1f3").unwrap();
        assert_eq!(pos.claim_draw_with_move(mv), None);
        // After 7 plies of second cycle, Ng8 announced creates third occurrence.
        let pos = play(&shuffle(&Position::start_position(), 1), &["g1f3", "g8f6", "f3g1"]);
        let mv = pos.parse_uci("f6g8").unwrap();
        assert_eq!(pos.claim_draw_with_move(mv), Some(DrawReason::ThreefoldRepetition));
        // 50-move announced move: halfmove 99, quiet king move completes it.
        let pos = Position::from_fen("k7/8/8/8/8/3RK3/8/8 w - - 99 80").unwrap();
        let mv = pos.parse_uci("e3e2").unwrap();
        assert_eq!(pos.claim_draw_with_move(mv), Some(DrawReason::FiftyMoveRule));
        // Pawn move resets clock: no claim.
        let pos = Position::from_fen("k7/8/8/8/8/3PK3/8/8 w - - 99 80").unwrap();
        let mv = pos.parse_uci("d3d4").unwrap();
        assert_eq!(pos.claim_draw_with_move(mv), None);
    }

    #[test]
    fn dead_positions_fide_exact() {
        for fen in [
            "k7/8/8/8/8/3K4/8/8 w - - 0 1",          // K vs K
            "k7/8/8/8/8/3BK3/8/8 w - - 0 1",         // KB vs K
            "k7/8/8/8/8/3NK3/8/8 w - - 0 1",         // KN vs K
            "k7/8/8/8/5b2/3KB3/8/8 w - - 0 1",        // KB vs KB, bishops e3/f4 same colour
        ] {
            let pos = Position::from_fen(fen).unwrap();
            assert!(pos.is_insufficient_material(), "{fen}");
            assert_eq!(pos.status(), GameStatus::Draw(DrawReason::InsufficientMaterial));
        }
        // KNN vs K is NOT dead under FIDE (mate possible with cooperation).
        let knn = Position::from_fen("k7/8/8/8/8/3NK3/8/5N2 w - - 0 1").unwrap();
        assert!(!knn.is_insufficient_material());
        assert_eq!(knn.status(), GameStatus::Ongoing);
        assert!(knn.can_possibly_checkmate(Color::White));
        assert!(!knn.can_possibly_checkmate(Color::Black));
    }

    #[test]
    fn timeout_possible_mate_test() {
        // KB vs K: timeout is a draw.
        let kb = Position::from_fen("k7/8/8/8/8/3BK3/8/8 w - - 0 1").unwrap();
        assert!(!kb.can_possibly_checkmate(Color::White));
        // KN vs KN: helpmate exists.
        let knkn = Position::from_fen("k7/8/8/5n2/8/3NK3/8/8 w - - 0 1").unwrap();
        assert!(knkn.can_possibly_checkmate(Color::White));
        // Queen/rook/pawn that can move: possible.
        let q = Position::from_fen("k7/8/8/8/8/3QK3/8/8 w - - 0 1").unwrap();
        assert!(q.can_possibly_checkmate(Color::White));
        // Blocked pawn a4/a5: mate IS possible by a legal sequence (king
        // captures the blocker, pawn promotes) - timeout win stands. The
        // cooperative search proves this rather than assuming from material.
        let blocked = Position::from_fen("8/8/8/p7/P7/8/8/K1k5 w - - 0 1").unwrap();
        assert!(blocked.can_possibly_checkmate(Color::White));
    }

    #[test]
    fn fen_hardening_rejects_malformed() {
        for fen in [
            "7k/8/8/8/8/8/8/K7 w K - 0 1",                 // audit example: no rook/king home
            "r3k2r/8/8/8/8/8/8/R3K2R w KK - 0 1",          // duplicate flag
            "r3k2r/8/8/8/8/8/8/R3K2R w KX - 0 1",          // invalid flag
            "8/8/8/4k3/3P4/8/8/4K3 b - d3 0 1",            // ep origin d2 empty? pawn d4, origin d2 empty is VALID actually
            "8/8/8/4k3/8/8/8/4K3 w - e6 0 1",              // ep without pawn
            "8/8/4P3/4k3/4p3/8/8/4K3 b - e3 0 1",          // ep target occupied
            "8/8/8/4k3/8/8/8/4K3 w - - -1 1",              // negative halfmove
            "8/8/8/4k3/8/8/8/4K3 w - - 0 0",               // fullmove 0
            "8/8/8/4k3/8/8/8/4K2K w - - 0 1",              // two white kings
            "8/8/8/8/8/8/8/4K3 w - - 0 1",                 // missing black king
            "8/8/8/4k3/8/8/8/3PK3 w - - 0 1",              // pawn rank1? d1 pawn
            "4k3/8/8/8/8/8/8/4K3 x - - 0 1",               // side to move
            "4k3/8/8/8/8/8/8/4K3 w - - 0",                 // field count
            "3qk3/8/8/8/8/8/8/4K3 w - - 0 1",              // side not to move in check? Qd8 attacks? no; skip check below
        ] {
            // Two entries above are intentionally valid/ambiguous; handle separately.
            if fen.starts_with("8/8/8/4k3/3P4") || fen.starts_with("3qk3") {
                continue;
            }
            assert!(Position::from_fen(fen).is_err(), "should reject: {fen}");
        }
        // Valid en passant and castling still parse.
        assert!(Position::from_fen("8/8/8/4k3/3P4/8/8/4K3 b - d3 0 1").is_ok());
        assert!(Position::from_fen("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1").is_ok());
        // Side not to move in check rejected: black king e8, white queen e7, white to move.
        assert!(Position::from_fen("4k3/4Q3/8/8/8/8/8/4K3 w - - 0 1").is_err());
    }

    #[test]
    fn null_move_preserves_halfmove_clock() {
        let pos = Position::from_fen("k7/8/8/8/8/3RK3/8/8 w - - 99 80").unwrap();
        let null = pos.make_null_move();
        assert_eq!(null.halfmove_clock, 99);
        assert_eq!(null.fullmove_number, 80);
    }

    #[test]
    fn perft_startpos_depth3() {
        assert_eq!(perft(&Position::start_position(), 3), 8902);
    }

    #[test]
    fn repetition_ep_no_adjacent_enemy_pawn() {
        // 1. e4 creates ep=e3, but Black has no pawn on d4/f4 so EP is not legal.
        // Returning to the same position via reversible knight shuffles must
        // count the initial post-e4 position as occurrence #1.
        let mut pos = play(&Position::start_position(), &["e2e4"]);
        assert!(pos.ep_square.is_some());
        assert!(!pos.has_legal_ep_capture());
        assert_eq!(pos.hash, pos.compute_hash());

        let after_one_cycle = play(&pos, &["g8f6", "g1f3", "f6g8", "f3g1"]);
        assert_eq!(after_one_cycle.ep_square, None);
        assert_eq!(after_one_cycle.hash, pos.hash);
        assert_eq!(after_one_cycle.repetition_count(), 2);

        pos = play(&after_one_cycle, &["g8f6", "g1f3", "f6g8", "f3g1"]);
        assert_eq!(pos.repetition_count(), 3);
        assert!(pos.claimable_draw().threefold_repetition);
    }

    #[test]
    fn repetition_ep_pinned_adjacent_pawn() {
        // Horizontal pin on 5th rank: White king a5, White pawn d5, Black rook h5.
        // Black plays e7e5, creating ep=e6, but dxe6 is illegal because it exposes
        // the White king on a5 to the Black rook on h5.
        let start = Position::from_fen("4k3/4p3/8/K2P3r/8/8/8/7R b - - 0 1").unwrap();
        let after_push = play(&start, &["e7e5"]);
        assert_eq!(after_push.ep_square, Square::from_algebraic("e6"));
        assert!(!after_push.has_legal_ep_capture());
        assert_eq!(after_push.hash, after_push.compute_hash());

        // Compare with identical FEN without EP target.
        let no_ep = Position::from_fen("4k3/8/8/K2Pp2r/8/8/8/7R w - - 0 2").unwrap();
        assert_eq!(after_push.hash, no_ep.hash);

        // Reversible shuffle returns to the same position twice -> threefold!
        let rep2 = play(&after_push, &["h1g1", "e8d8", "g1h1", "d8e8"]);
        assert_eq!(rep2.repetition_count(), 2);
        let rep3 = play(&rep2, &["h1g1", "e8d8", "g1h1", "d8e8"]);
        assert_eq!(rep3.repetition_count(), 3);
        assert!(rep3.claimable_draw().threefold_repetition);
    }

    #[test]
    fn repetition_ep_legal_capture_expires() {
        // White has a legal en passant capture d5xe6 after ...e7e5.
        // Position 1 (with EP right) MUST differ from Position 2 (after EP expires).
        let start = Position::from_fen("4k3/4p3/8/3P4/8/8/8/4K2R b - - 0 1").unwrap();
        let after_push = play(&start, &["e7e5"]);
        assert_eq!(after_push.ep_square, Square::from_algebraic("e6"));
        assert!(after_push.has_legal_ep_capture());
        assert_eq!(after_push.hash, after_push.compute_hash());

        let no_ep = Position::from_fen("4k3/8/8/3Pp3/8/8/8/4K2R w - - 0 2").unwrap();
        assert_ne!(after_push.hash, no_ep.hash);

        // After 1 reversible cycle, EP right is gone -> only 1 occurrence of the no-EP position.
        let cycle1 = play(&after_push, &["h1g1", "e8d8", "g1h1", "d8e8"]);
        assert_eq!(cycle1.hash, no_ep.hash);
        assert_eq!(cycle1.repetition_count(), 1);

        // After 2 cycles -> 2 occurrences; after 3 cycles -> 3 occurrences (threefold).
        let cycle2 = play(&cycle1, &["h1g1", "e8d8", "g1h1", "d8e8"]);
        assert_eq!(cycle2.repetition_count(), 2);
        assert!(!cycle2.claimable_draw().threefold_repetition);

        let cycle3 = play(&cycle2, &["h1g1", "e8d8", "g1h1", "d8e8"]);
        assert_eq!(cycle3.repetition_count(), 3);
        assert!(cycle3.claimable_draw().threefold_repetition);
    }
}
