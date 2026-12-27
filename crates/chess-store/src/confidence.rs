//! Confidence rating records & calibration (`INTEGRATION_ADDENDUM.md` §4 & §5).
//!
//! - Stores `move_path`, `lesson_version`, `hints_used`, and `first_attempt`.
//! - Calibration counts ONLY `first_attempt == true` records.
//! - Cleanly records generated Look-Ahead Level 1 (`captured_targets`) and
//!   Level 2 (`predicted_reply_san`) answers alongside `move_path`.

use serde::{Deserialize, Serialize};

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ConfidenceLevel {
    Low,
    Medium,
    High,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ExerciseKind {
    LessonMove,
    LookAheadLevel1,
    LookAheadLevel2,
    LiveGamePlan,
    LiveGameMove,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfidenceRecord {
    pub lesson_id: String,
    pub lesson_version: u32,
    pub exercise_kind: ExerciseKind,
    /// SAN sequence from lesson root up to the rated decision point.
    pub move_path: Vec<String>,
    pub hints_used: u8,
    pub first_attempt: bool,
    pub rating: ConfidenceLevel,
    pub correct: bool,
    /// Optional Level 1 answer snapshot (guessed capture target squares).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub captured_targets: Option<Vec<String>>,
    /// Optional Level 2 answer snapshot (predicted opponent reply SAN).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub predicted_reply_san: Option<String>,
    pub timestamp_epoch_secs: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalibrationBucket {
    pub total_first_attempts: u32,
    pub correct_first_attempts: u32,
}

impl CalibrationBucket {
    pub fn accuracy_pct(&self) -> Option<u8> {
        if self.total_first_attempts == 0 {
            None
        } else {
            Some(((self.correct_first_attempts * 100) / self.total_first_attempts) as u8)
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalibrationSummary {
    pub low: CalibrationBucket,
    pub medium: CalibrationBucket,
    pub high: CalibrationBucket,
    pub ignored_retry_count: u32,
}

/// Computes calibration strictly from `first_attempt == true` records.
pub fn summarize_calibration(records: &[ConfidenceRecord]) -> CalibrationSummary {
    let mut summary = CalibrationSummary::default();
    for rec in records {
        if !rec.first_attempt {
            summary.ignored_retry_count += 1;
            continue;
        }
        let bucket = match rec.rating {
            ConfidenceLevel::Low => &mut summary.low,
            ConfidenceLevel::Medium => &mut summary.medium,
            ConfidenceLevel::High => &mut summary.high,
        };
        bucket.total_first_attempts += 1;
        if rec.correct {
            bucket.correct_first_attempts += 1;
        }
    }
    summary
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calibration_ignores_non_first_attempts() {
        let records = vec![
            ConfidenceRecord {
                lesson_id: "tactics-backrank-01".into(),
                lesson_version: 1,
                exercise_kind: ExerciseKind::LessonMove,
                move_path: vec![],
                hints_used: 0,
                first_attempt: true,
                rating: ConfidenceLevel::High,
                correct: false,
                captured_targets: None,
                predicted_reply_san: None,
                timestamp_epoch_secs: 100,
            },
            ConfidenceRecord {
                lesson_id: "tactics-backrank-01".into(),
                lesson_version: 1,
                exercise_kind: ExerciseKind::LessonMove,
                move_path: vec![],
                hints_used: 1,
                first_attempt: false, // retry must NOT inflate calibration
                rating: ConfidenceLevel::High,
                correct: true,
                captured_targets: None,
                predicted_reply_san: None,
                timestamp_epoch_secs: 105,
            },
        ];

        let summary = summarize_calibration(&records);
        assert_eq!(summary.high.total_first_attempts, 1);
        assert_eq!(summary.high.correct_first_attempts, 0);
        assert_eq!(summary.ignored_retry_count, 1);
    }
}
