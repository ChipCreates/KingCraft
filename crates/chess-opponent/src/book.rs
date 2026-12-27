//! Curated offline MIT opening book (`data/opening-book-v1.json`) for `chess-opponent`.
//!
//! - Embedded at compile time via `include_str!` (zero runtime I/O, 100% offline).
//! - Keyed by normalized 3-field FEN (`board turn castling`) for transposition safety.
//! - Every book candidate is verified against `Position::legal_moves()` before selection.
//! - Weighted deterministic selection via `splitmix64(seed * CONST ^ pos.hash)`.

use std::collections::HashMap;
use std::sync::OnceLock;

use chess_core::{Move, Position};
use serde::{Deserialize, Serialize};

use crate::levels::splitmix64;

const EMBEDDED_BOOK_JSON: &str = include_str!("../../../data/opening-book-v1.json");

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BookMoveEntry {
    pub uci: String,
    pub san: String,
    pub weight: u32,
    pub opening: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpeningBookFile {
    #[allow(dead_code)]
    version: u32,
    #[allow(dead_code)]
    license: String,
    #[allow(dead_code)]
    line_count: usize,
    #[allow(dead_code)]
    position_count: usize,
    entries: HashMap<String, Vec<BookMoveEntry>>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BookLookupHit {
    pub mv: Move,
    pub san: String,
    pub opening: String,
    pub candidates_in_book: usize,
}

fn book_data() -> &'static OpeningBookFile {
    static BOOK: OnceLock<OpeningBookFile> = OnceLock::new();
    BOOK.get_or_init(|| {
        serde_json::from_str::<OpeningBookFile>(EMBEDDED_BOOK_JSON)
            .expect("embedded data/opening-book-v1.json must be valid JSON")
    })
}

/// Returns the normalized transposition-safe book key (`board turn castling`).
pub fn book_position_key(pos: &Position) -> String {
    let fen = pos.to_fen();
    let mut parts = fen.split_whitespace();
    let board = parts.next().unwrap_or("");
    let turn = parts.next().unwrap_or("w");
    let castling = parts.next().unwrap_or("-");
    format!("{board} {turn} {castling}")
}

/// Deterministically selects a legal book move for `pos` if `ply <= max_book_ply`.
pub fn probe_opening_book(
    pos: &Position,
    ply: u16,
    max_book_ply: u16,
    seed: u64,
) -> Option<BookLookupHit> {
    if max_book_ply == 0 || ply > max_book_ply {
        return None;
    }

    let key = book_position_key(pos);
    let raw_entries = book_data().entries.get(&key)?;
    if raw_entries.is_empty() {
        return None;
    }

    let legal = pos.legal_moves();
    let mut valid: Vec<(&BookMoveEntry, Move)> = Vec::new();
    let mut total_weight: u64 = 0;

    for entry in raw_entries {
        if entry.weight == 0 {
            continue;
        }
        if let Some(&mv) = legal.iter().find(|m| m.uci() == entry.uci) {
            valid.push((entry, mv));
            total_weight += entry.weight as u64;
        }
    }

    if valid.is_empty() || total_weight == 0 {
        return None;
    }

    let mix = seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) ^ pos.hash;
    let draw = splitmix64(mix) % total_weight;

    let mut acc = 0u64;
    for (entry, mv) in &valid {
        acc += entry.weight as u64;
        if draw < acc {
            return Some(BookLookupHit {
                mv: *mv,
                san: pos.move_to_san(*mv),
                opening: entry.opening.clone(),
                candidates_in_book: valid.len(),
            });
        }
    }

    let (entry, mv) = valid[0];
    Some(BookLookupHit {
        mv,
        san: pos.move_to_san(mv),
        opening: entry.opening.clone(),
        candidates_in_book: valid.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn book_loads_and_validates_all_entries_legal() {
        let book = book_data();
        assert!(book.entries.len() >= 250);
        for (key, moves) in &book.entries {
            let fen = format!("{key} - 0 1");
            let pos = Position::from_fen(&fen).expect("valid book key FEN");
            let legal = pos.legal_moves();
            for entry in moves {
                assert!(
                    legal.iter().any(|m| m.uci() == entry.uci),
                    "Illegal book move {} at {}",
                    entry.uci,
                    key
                );
            }
        }
    }

    #[test]
    fn book_respects_max_ply_and_determinism() {
        let pos = Position::start_position();
        let a = probe_opening_book(&pos, 1, 14, 42).expect("start position in book");
        let b = probe_opening_book(&pos, 1, 14, 42).expect("start position in book");
        assert_eq!(a, b);
        assert!(probe_opening_book(&pos, 5, 4, 42).is_none());
    }
}
