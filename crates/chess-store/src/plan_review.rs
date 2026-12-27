//! Saved game companion plan records and over-time plan-recognition tracking (`chess-store`).
//!
//! Downward-only dependency invariant: `chess-store` depends strictly on `chess-core`
//! (never `chess-opponent`), so plan log entries are stored as schema-stable JSON DTOs
//! saved beside each game's PGN.

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredPlanLogEntry {
    pub ply: u16,
    /// Stable plan kind: `"open-file"`, `"attack-king"`, or `"push-passed-pawn"`.
    pub plan: String,
    /// Concrete target stored separately (e.g. `"c-file"`, `"white-king"`, `"d5-pawn"`).
    pub target: Option<String>,
    #[serde(rename = "move")]
    pub mv_san: String,
    pub baseline_move: String,
    pub plan_changed_choice: bool,
    /// Signed centipawns (`baseline_cp - plan_cp`), always <= 75.
    pub eval_given_up: i32,
    pub plan_bonus_cp: i32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanGuessRecord {
    pub game_id: String,
    pub guessed_plan: String,
    pub actual_dominant_plan: String,
    pub correct: bool,
    pub confidence: String,
    pub first_attempt: bool,
    pub timestamp_epoch_secs: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedGameArchive {
    pub game_id: String,
    pub level_id: String,
    pub seed: u64,
    pub result: String,
    pub pgn: String,
    /// Companion JSON plan confession log saved beside the PGN (bot moves only).
    pub plan_log: Vec<StoredPlanLogEntry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan_guess: Option<PlanGuessRecord>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanRecognitionStats {
    pub total_first_guesses: u32,
    pub correct_first_guesses: u32,
    pub recent_five_total: u32,
    pub recent_five_correct: u32,
}

/// Computes over-time plan recognition accuracy strictly from `first_attempt == true`.
pub fn summarize_plan_recognition(guesses: &[PlanGuessRecord]) -> PlanRecognitionStats {
    let firsts: Vec<&PlanGuessRecord> = guesses.iter().filter(|g| g.first_attempt).collect();
    let total = firsts.len() as u32;
    let correct = firsts.iter().filter(|g| g.correct).count() as u32;
    let recent_slice = if firsts.len() > 5 {
        &firsts[firsts.len() - 5..]
    } else {
        &firsts[..]
    };
    PlanRecognitionStats {
        total_first_guesses: total,
        correct_first_guesses: correct,
        recent_five_total: recent_slice.len() as u32,
        recent_five_correct: recent_slice.iter().filter(|g| g.correct).count() as u32,
    }
}
