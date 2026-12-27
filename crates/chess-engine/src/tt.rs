//! Fixed-size deterministic transposition table indexed by Zobrist hash.

use chess_core::Move;

use crate::search::MATE_THRESHOLD;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Bound {
    Exact,
    Lower,
    Upper,
}

#[derive(Copy, Clone, Debug)]
pub struct TTEntry {
    pub key: u64,
    pub depth: u8,
    pub score: i32,
    pub bound: Bound,
    pub best_move: Option<Move>,
}

/// Deterministic power-of-two transposition table.
/// No global static mutable state: allocated per `search()` call so the engine stays stateless.
pub struct TranspositionTable {
    entries: Vec<Option<TTEntry>>,
    mask: usize,
}

impl TranspositionTable {
    /// Creates a transposition table rounded up to a power-of-two capacity (minimum 1024).
    pub fn new(requested_entries: usize) -> Self {
        let cap = requested_entries.max(1024).next_power_of_two();
        Self {
            entries: vec![None; cap],
            mask: cap - 1,
        }
    }

    #[inline]
    pub fn probe(&self, key: u64) -> Option<TTEntry> {
        let idx = (key as usize) & self.mask;
        self.entries[idx].filter(|e| e.key == key)
    }

    #[inline]
    pub fn store(
        &mut self,
        key: u64,
        depth: u8,
        score: i32,
        ply: u16,
        bound: Bound,
        best_move: Option<Move>,
    ) {
        let idx = (key as usize) & self.mask;
        let replace = match self.entries[idx] {
            None => true,
            Some(existing) => existing.key == key || depth >= existing.depth,
        };
        if replace {
            self.entries[idx] = Some(TTEntry {
                key,
                depth,
                score: score_to_tt(score, ply),
                bound,
                best_move,
            });
        }
    }
}

/// Normalize mate scores relative to the stored node so mate distance stays valid across plies.
#[inline]
pub fn score_to_tt(score: i32, ply: u16) -> i32 {
    if score > MATE_THRESHOLD {
        score + ply as i32
    } else if score < -MATE_THRESHOLD {
        score - ply as i32
    } else {
        score
    }
}

/// Restore mate score relative to the current search ply.
#[inline]
pub fn score_from_tt(score: i32, ply: u16) -> i32 {
    if score > MATE_THRESHOLD {
        score - ply as i32
    } else if score < -MATE_THRESHOLD {
        score + ply as i32
    } else {
        score
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::search::MATE_SCORE;

    #[test]
    fn mate_score_round_trips_across_plies() {
        let mate_in_3_at_ply_2 = MATE_SCORE - 5;
        let stored = score_to_tt(mate_in_3_at_ply_2, 2);
        assert_eq!(score_from_tt(stored, 2), mate_in_3_at_ply_2);
        assert_eq!(score_from_tt(stored, 4), MATE_SCORE - 7);
    }

    #[test]
    fn stores_and_probes_deterministically() {
        let mut tt = TranspositionTable::new(1024);
        let key = 0xDEAD_BEEF_CAFE_0001u64;
        tt.store(key, 4, 125, 0, Bound::Exact, None);
        let hit = tt.probe(key).expect("entry present");
        assert_eq!(hit.score, 125);
        assert_eq!(hit.depth, 4);
        assert_eq!(hit.bound, Bound::Exact);
    }
}
