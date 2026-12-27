//! `chess-opponent`: Opponent levels, personalities, and (Phase 5) confessed plans.
//!
//! Dependencies point downward only: `chess-core` and `chess-engine`.
//! Phase 3 implements calibrated beginner-to-casual levels (`levels.rs`).
//! Phase 5 will add the 3 launch plans (`open-file`, `attack-king`, `push-passed-pawn`)
//! with separate `target`, 8-ply initial cooldown, and dual-run honesty logging
//! (`maxPlanEvalSacrificeCp = 75`) per `INTEGRATION_ADDENDUM.md` v1.2.

pub mod levels;

pub use levels::{choose_level_move, level_config, LevelConfig, LevelId, LevelMoveDecision, LEVELS};
