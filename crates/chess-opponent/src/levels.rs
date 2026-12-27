//! Calibrated beginner-to-casual opponent levels (`chess-opponent`).
//!
//! Architecture & Integration Addendum v1.2:
//! - Levels score all legal candidate moves via stateless `chess_engine::search`
//!   using a fixed node/depth budget for repeatable strength.
//! - Weak levels play believably rather than randomly: moves are selected from a
//!   bounded centipawn window around the best move with soft weighting, plus
//!   modeled tactical oversight on quiet traps for lower levels.
//! - All randomness is deterministically derived from `seed: u64`, so any game
//!   can be replayed bit-for-bit.
//! - Phase 5 plans (`open-file`, `attack-king`, `push-passed-pawn`) will layer cleanly
//!   on top of `choose_level_move` via the dual-run honesty harness.

use chess_core::{Move, Position};
use chess_engine::{search, CandidateMove, EvalBreakdown, SearchLimits, MATE_THRESHOLD};
use serde::{Deserialize, Serialize};

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum LevelId {
    Novice,
    Casual,
    ClubBeginner,
    ClubIntermediate,
    Steady,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LevelConfig {
    pub id: LevelId,
    pub name: &'static str,
    pub estimated_elo: u16,
    pub description: &'static str,
    pub max_depth: u8,
    pub max_nodes: u64,
    /// Maximum centipawn drop below the engine's best move allowed for candidate selection.
    pub max_eval_drop_cp: i32,
    /// Soft preference scale (higher = flatter distribution across the allowed window).
    pub temperature_cp: i32,
    /// Chance (0..=100) to overlook a deeper non-immediate tactical line when choosing.
    pub tactical_oversight_pct: u8,
    /// If true, always plays a forced mate-in-1 when present.
    pub always_play_mate_in_one: bool,
}

pub const LEVELS: &[LevelConfig] = &[
    LevelConfig {
        id: LevelId::Novice,
        name: "Novice",
        estimated_elo: 600,
        description: "Develops pieces and captures undefended material, but often overlooks multi-move tactics.",
        max_depth: 2,
        max_nodes: 2_500,
        max_eval_drop_cp: 240,
        temperature_cp: 110,
        tactical_oversight_pct: 40,
        always_play_mate_in_one: false,
    },
    LevelConfig {
        id: LevelId::Casual,
        name: "Casual",
        estimated_elo: 850,
        description: "Spots immediate captures and mate-in-one, with occasional positional inaccuracies.",
        max_depth: 2,
        max_nodes: 5_000,
        max_eval_drop_cp: 160,
        temperature_cp: 75,
        tactical_oversight_pct: 25,
        always_play_mate_in_one: true,
    },
    LevelConfig {
        id: LevelId::ClubBeginner,
        name: "Club Beginner",
        estimated_elo: 1100,
        description: "Plays principled openings and guards against basic forks while leaving room for steady plans.",
        max_depth: 3,
        max_nodes: 12_000,
        max_eval_drop_cp: 100,
        temperature_cp: 48,
        tactical_oversight_pct: 12,
        always_play_mate_in_one: true,
    },
    LevelConfig {
        id: LevelId::ClubIntermediate,
        name: "Club Intermediate",
        estimated_elo: 1350,
        description: "Calculates short tactical sequences cleanly and punishes hanging pieces consistently.",
        max_depth: 4,
        max_nodes: 25_000,
        max_eval_drop_cp: 55,
        temperature_cp: 28,
        tactical_oversight_pct: 4,
        always_play_mate_in_one: true,
    },
    LevelConfig {
        id: LevelId::Steady,
        name: "Steady",
        estimated_elo: 1600,
        description: "Full node-budgeted alpha-beta play with tight candidate selection and reliable endgame technique.",
        max_depth: 4,
        max_nodes: 45_000,
        max_eval_drop_cp: 15,
        temperature_cp: 12,
        tactical_oversight_pct: 0,
        always_play_mate_in_one: true,
    },
];

pub fn level_config(id: LevelId) -> LevelConfig {
    LEVELS
        .iter()
        .find(|l| l.id == id)
        .cloned()
        .expect("all LevelId variants exist in LEVELS")
}

/// Complete record of a level-selected move for UI playback and self-play calibration.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LevelMoveDecision {
    pub mv: Move,
    pub san: String,
    pub level_id: LevelId,
    pub best_score_cp: i32,
    pub chosen_score_cp: i32,
    /// Non-negative centipawns given up relative to the engine's top move (`best - chosen`).
    pub eval_drop_cp: i32,
    pub candidates_considered: usize,
    pub depth_reached: u8,
    pub nodes: u64,
    pub seed: u64,
    pub eval_after: EvalBreakdown,
}

/// Deterministically chooses a legal move for the given level and seed.
pub fn choose_level_move(
    pos: &Position,
    level: &LevelConfig,
    seed: u64,
) -> Option<LevelMoveDecision> {
    // Lower levels occasionally search one ply shallower (modeled tactical oversight)
    // while keeping node limits deterministic for the given (seed, position).
    let roll = splitmix64(seed ^ pos.hash.rotate_left(13)) % 100;
    let oversight = roll < level.tactical_oversight_pct as u64 && level.max_depth > 1;
    let effective_depth = if oversight {
        level.max_depth - 1
    } else {
        level.max_depth
    };
    let effective_nodes = if oversight {
        (level.max_nodes / 2).max(500)
    } else {
        level.max_nodes
    };

    let limits = SearchLimits {
        max_depth: effective_depth,
        max_nodes: effective_nodes,
        tt_entries: 32_768,
    };

    let result = search(pos, limits, seed);
    let best = result.candidates.first()?;

    // Forced mate-in-1 conversion for Casual and above.
    if level.always_play_mate_in_one && best.mate_in == Some(1) {
        return Some(build_decision(level.id, best, best, 1, &result));
    }

    // Build believable candidate pool within `max_eval_drop_cp` of the best move.
    // Never intentionally step into a forced checkmate when non-mating moves exist.
    let best_is_not_mated = best.score_cp > -MATE_THRESHOLD;
    let pool: Vec<&CandidateMove> = result
        .candidates
        .iter()
        .filter(|c| {
            let within_drop = (best.score_cp - c.score_cp) <= level.max_eval_drop_cp;
            let avoids_self_mate = !best_is_not_mated || c.score_cp > -MATE_THRESHOLD;
            within_drop && avoids_self_mate
        })
        .take(6)
        .collect();

    let chosen = if pool.len() <= 1 || level.max_eval_drop_cp <= 0 {
        best
    } else {
        pick_weighted_candidate(&pool, best.score_cp, level.temperature_cp, seed, pos.hash)
    };

    Some(build_decision(level.id, best, chosen, pool.len(), &result))
}

fn build_decision(
    level_id: LevelId,
    best: &CandidateMove,
    chosen: &CandidateMove,
    candidates_considered: usize,
    result: &chess_engine::SearchResult,
) -> LevelMoveDecision {
    LevelMoveDecision {
        mv: chosen.mv,
        san: chosen.san.clone(),
        level_id,
        best_score_cp: best.score_cp,
        chosen_score_cp: chosen.score_cp,
        eval_drop_cp: (best.score_cp - chosen.score_cp).max(0),
        candidates_considered,
        depth_reached: result.depth_reached,
        nodes: result.nodes,
        seed: result.seed,
        eval_after: chosen.eval_after.clone(),
    }
}

/// Deterministic integer-only soft-weighted selection (no floating point nondeterminism across platforms).
pub(crate) fn pick_weighted_candidate<'a>(
    pool: &[&'a CandidateMove],
    best_cp: i32,
    temperature_cp: i32,
    seed: u64,
    pos_hash: u64,
) -> &'a CandidateMove {
    let temp = temperature_cp.max(10) as u64;
    let mut weights: Vec<u64> = Vec::with_capacity(pool.len());
    let mut total: u64 = 0;

    for cand in pool {
        let drop = (best_cp - cand.score_cp).max(0) as u64;
        // Smooth integer decay: weight = 10_000 / (1 + (drop / temp)^2)
        let scaled = (drop * 10) / temp; // tenths of temperature
        let denom = 100 + scaled * scaled;
        let w = (1_000_000 / denom).max(1);
        weights.push(w);
        total += w;
    }

    let draw = splitmix64(seed.wrapping_mul(0x517c_c1b7_2722_0a95) ^ pos_hash) % total;
    let mut acc = 0u64;
    for (cand, w) in pool.iter().zip(weights.iter()) {
        acc += *w;
        if draw < acc {
            return cand;
        }
    }
    pool[0]
}

pub(crate) const fn splitmix64(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9e37_79b9_7f4a_7c15);
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    x ^ (x >> 31)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn level_selection_is_deterministic_for_same_seed() {
        let pos = Position::start_position();
        let cfg = level_config(LevelId::ClubBeginner);
        let a = choose_level_move(&pos, &cfg, 99).unwrap();
        let b = choose_level_move(&pos, &cfg, 99).unwrap();
        assert_eq!(a, b);
    }

    #[test]
    fn casual_and_above_always_convert_back_rank_mate_in_one() {
        let pos = Position::from_fen("6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1").unwrap();
        for id in [
            LevelId::Casual,
            LevelId::ClubBeginner,
            LevelId::ClubIntermediate,
            LevelId::Steady,
        ] {
            let cfg = level_config(id);
            let decision = choose_level_move(&pos, &cfg, 123).unwrap();
            assert_eq!(decision.san, "Re8#");
            assert_eq!(decision.eval_drop_cp, 0);
        }
    }

    #[test]
    fn chosen_move_respects_max_eval_drop_cap() {
        let pos = Position::from_fen(
            "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4",
        )
        .unwrap();
        let cfg = level_config(LevelId::ClubIntermediate);
        let decision = choose_level_move(&pos, &cfg, 7).unwrap();
        assert!(decision.eval_drop_cp <= cfg.max_eval_drop_cp);
    }
}
