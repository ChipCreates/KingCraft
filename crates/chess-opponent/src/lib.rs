//! `chess-opponent`: 7 calibrated opponent tiers (`Novice` through `Master`),
//! curated offline opening book, and Phase 5 confessed plans.
//!
//! Dependencies point downward only: `chess-core` and `chess-engine`.

pub mod book;
pub mod levels;
pub mod plans;

pub use book::{book_position_key, probe_opening_book, BookLookupHit, BookMoveEntry};
pub use levels::{choose_level_move, level_config, LevelConfig, LevelId, LevelMoveDecision, LEVELS};
pub use plans::{
    choose_planned_move, compute_plan_move_bonus, AbandonReason, AbandonedPlanNote, ActivePlan,
    PlanKind, PlanLogEntry, PlanState, PlannedMoveDecision, INITIAL_PLAN_HOLD_PLIES,
    MATERIAL_ABANDON_LOSS_CP, MAX_PLAN_EVAL_SACRIFICE_CP,
};
