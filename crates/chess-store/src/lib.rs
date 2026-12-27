//! `chess-store`: Offline local profile, spaced review schedule, confidence calibration,
//! saved PGN + companion plan confession records, and single-button JSON export/import.

pub mod confidence;
pub mod plan_review;
pub mod review;
pub mod sql;

use serde::{Deserialize, Serialize};

pub use confidence::{
    summarize_calibration, CalibrationBucket, CalibrationSummary, ConfidenceLevel,
    ConfidenceRecord, ExerciseKind,
};
pub use plan_review::{
    summarize_plan_recognition, PlanGuessRecord, PlanRecognitionStats, SavedGameArchive,
    StoredPlanLogEntry,
};
pub use review::{ReviewEntry, REVIEW_INTERVALS_DAYS, SECONDS_PER_DAY};

pub const PROFILE_SCHEMA_VERSION: u32 = 1;
pub const MAX_PROFILE_IMPORT_BYTES: usize = 2 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileStore {
    pub schema_version: u32,
    pub reviews: Vec<ReviewEntry>,
    pub confidence_log: Vec<ConfidenceRecord>,
    pub saved_pgns: Vec<String>,
    #[serde(default)]
    pub saved_games: Vec<SavedGameArchive>,
    #[serde(default)]
    pub plan_guesses: Vec<PlanGuessRecord>,
}

impl Default for ProfileStore {
    fn default() -> Self {
        Self {
            schema_version: PROFILE_SCHEMA_VERSION,
            reviews: Vec::new(),
            confidence_log: Vec::new(),
            saved_pgns: Vec::new(),
            saved_games: Vec::new(),
            plan_guesses: Vec::new(),
        }
    }
}

impl ProfileStore {
    pub fn record_review(
        &mut self,
        lesson_id: &str,
        lesson_version: u32,
        passed: bool,
        now_epoch_secs: u64,
    ) {
        let existing = self.reviews.iter().find(|r| r.lesson_id == lesson_id).cloned();
        let updated = ReviewEntry::record_outcome(
            existing.as_ref(),
            lesson_id,
            lesson_version,
            passed,
            now_epoch_secs,
        );
        if let Some(slot) = self.reviews.iter_mut().find(|r| r.lesson_id == lesson_id) {
            *slot = updated;
        } else {
            self.reviews.push(updated);
        }
    }

    pub fn calibration(&self) -> CalibrationSummary {
        summarize_calibration(&self.confidence_log)
    }

    pub fn plan_recognition(&self) -> PlanRecognitionStats {
        summarize_plan_recognition(&self.plan_guesses)
    }

    pub fn export_json(&self) -> Result<String, String> {
        serde_json::to_string_pretty(self).map_err(|e| e.to_string())
    }

    pub fn import_json(raw: &str) -> Result<Self, String> {
        if raw.len() > MAX_PROFILE_IMPORT_BYTES {
            return Err("Profile JSON exceeds 2 MB import safety limit".into());
        }
        let parsed: Self =
            serde_json::from_str(raw).map_err(|e| format!("Invalid profile JSON: {e}"))?;
        if parsed.schema_version != PROFILE_SCHEMA_VERSION {
            return Err(format!(
                "Unsupported profile schema version {}",
                parsed.schema_version
            ));
        }
        Ok(parsed)
    }
}
