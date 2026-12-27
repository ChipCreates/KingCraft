//! Spaced review scheduler (`INTEGRATION_ADDENDUM.md` §4).
//! Schedule: 1, 3, 7, and 21 days (reset to day 1 on a miss).

use serde::{Deserialize, Serialize};

pub const REVIEW_INTERVALS_DAYS: [u32; 4] = [1, 3, 7, 21];
pub const SECONDS_PER_DAY: u64 = 86_400;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewEntry {
    pub lesson_id: String,
    pub lesson_version: u32,
    /// Index into `REVIEW_INTERVALS_DAYS` (`0..=3`).
    pub stage_index: usize,
    pub next_due_epoch_secs: u64,
    pub last_reviewed_epoch_secs: u64,
    pub streak: u32,
    pub total_passes: u32,
    pub total_misses: u32,
}

impl ReviewEntry {
    pub fn record_outcome(
        existing: Option<&ReviewEntry>,
        lesson_id: &str,
        lesson_version: u32,
        passed: bool,
        now_epoch_secs: u64,
    ) -> Self {
        let prev_stage = existing.map(|e| e.stage_index).unwrap_or(0);
        let prev_streak = existing.map(|e| e.streak).unwrap_or(0);
        let prev_passes = existing.map(|e| e.total_passes).unwrap_or(0);
        let prev_misses = existing.map(|e| e.total_misses).unwrap_or(0);

        let (stage_index, streak, total_passes, total_misses) = if passed {
            let next_stage = if existing.is_none() {
                0
            } else {
                (prev_stage + 1).min(REVIEW_INTERVALS_DAYS.len() - 1)
            };
            (next_stage, prev_streak + 1, prev_passes + 1, prev_misses)
        } else {
            // Reset strictly to day 1 (index 0) on a miss.
            (0, 0, prev_passes, prev_misses + 1)
        };

        let interval_days = REVIEW_INTERVALS_DAYS[stage_index] as u64;
        Self {
            lesson_id: lesson_id.to_string(),
            lesson_version,
            stage_index,
            next_due_epoch_secs: now_epoch_secs + interval_days * SECONDS_PER_DAY,
            last_reviewed_epoch_secs: now_epoch_secs,
            streak,
            total_passes,
            total_misses,
        }
    }

    pub fn interval_days(&self) -> u32 {
        REVIEW_INTERVALS_DAYS[self.stage_index.min(REVIEW_INTERVALS_DAYS.len() - 1)]
    }

    pub fn is_due(&self, now_epoch_secs: u64) -> bool {
        now_epoch_secs >= self.next_due_epoch_secs
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_1_3_7_21_day_schedule_and_resets_on_miss() {
        let t0 = 1_700_000_000u64;
        let r1 = ReviewEntry::record_outcome(None, "tactics-backrank-01", 1, true, t0);
        assert_eq!(r1.interval_days(), 1);

        let r2 = ReviewEntry::record_outcome(Some(&r1), "tactics-backrank-01", 1, true, t0 + SECONDS_PER_DAY);
        assert_eq!(r2.interval_days(), 3);

        let r3 = ReviewEntry::record_outcome(Some(&r2), "tactics-backrank-01", 1, true, t0 + 4 * SECONDS_PER_DAY);
        assert_eq!(r3.interval_days(), 7);

        let r4 = ReviewEntry::record_outcome(Some(&r3), "tactics-backrank-01", 1, true, t0 + 11 * SECONDS_PER_DAY);
        assert_eq!(r4.interval_days(), 21);

        // Miss resets immediately back to 1 day.
        let r5 = ReviewEntry::record_outcome(Some(&r4), "tactics-backrank-01", 1, false, t0 + 32 * SECONDS_PER_DAY);
        assert_eq!(r5.interval_days(), 1);
        assert_eq!(r5.streak, 0);
    }
}
