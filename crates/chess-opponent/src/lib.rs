//! `chess-opponent`: Calibrated beginner-to-casual levels and Phase 5 confessed plans.
//!
//! Dependencies point downward only: `chess-core` and `chess-engine`.
//! - `levels.rs`: 5 calibrated beginner-to-casual levels (`Novice` through `Steady`).
//! - `plans.rs`: 3 launch plans (`open-file`, `attack-king`, `push-passed-pawn`) with
//!   separate `target`, 8-ply initial hold cooldown, explicit abandon conditions, and
//!   dual-run honesty logging (`maxPlanEvalSacrificeCp = 75`) per `INTEGRATION_ADDENDUM.md` v1.2.

pub mod levels;
pub mod plans;

pub use levels::{choose_level_move, level_config, LevelConfig, LevelId, LevelMoveDecision, LEVELS};
pub use plans::{
    choose_planned_move, compute_plan_move_bonus, AbandonReason, AbandonedPlanNote, ActivePlan,
    PlanKind, PlanLogEntry, PlanState, PlannedMoveDecision, INITIAL_PLAN_HOLD_PLIES,
    MATERIAL_ABANDON_LOSS_CP, MAX_PLAN_EVAL_SACRIFICE_CP,
};
