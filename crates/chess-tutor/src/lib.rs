//! `chess-tutor`: Lessons, hints, Look-Ahead Levels 1 & 2, and lesson validation.
//!
//! Strict architecture rule: depends ONLY on `chess-core` and `chess-engine`
//! (NEVER `chess-opponent`).

pub mod lookahead;
pub mod schema;

use chess_core::Position;
use chess_engine::{search, SearchLimits};
use serde::{Deserialize, Serialize};

pub use lookahead::{
    grade_level1_captures, grade_level2_guess, level1_opponent_captures,
    level2_acceptable_replies, AcceptableReply, Level1Grade, Level2Challenge, Level2Grade,
    OpponentCapture, LEVEL2_MARGIN_CP, LEVEL2_MAX_DEPTH, LEVEL2_MAX_NODES,
};
pub use schema::{
    strip_san_suffix, AttemptOutcome, BranchNode, Lesson, LessonPack, LessonSession, LessonStage,
};

/// Embedded core curriculum JSON pack (32 original CC BY-SA 4.0 lessons, 8 per stage).
pub const CORE_CURRICULUM_JSON: &str = include_str!("../../../lessons/curriculum-v2.json");

pub fn load_core_curriculum() -> Result<LessonPack, String> {
    parse_lesson_pack_json(CORE_CURRICULUM_JSON)
}

/// Validates and parses an untrusted lesson pack JSON string (enforcing size cap).
pub const MAX_LESSON_PACK_BYTES: usize = 512 * 1024;

pub fn parse_lesson_pack_json(raw: &str) -> Result<LessonPack, String> {
    if raw.len() > MAX_LESSON_PACK_BYTES {
        return Err(format!(
            "Lesson pack exceeds {} byte safety cap",
            MAX_LESSON_PACK_BYTES
        ));
    }
    serde_json::from_str::<LessonPack>(raw).map_err(|e| format!("Invalid lesson pack JSON: {e}"))
}

/// Diagnostic finding emitted by `audit_lesson` (and `chess-cli check-lessons`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct UnlistedCloseMoveWarning {
    pub move_path: Vec<String>,
    pub correct_san: String,
    pub correct_score_cp: i32,
    pub unlisted_san: String,
    pub unlisted_score_cp: i32,
    pub delta_cp: i32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LessonAuditReport {
    pub lesson_id: String,
    pub legal_ok: bool,
    pub errors: Vec<String>,
    pub unlisted_close_moves: Vec<UnlistedCloseMoveWarning>,
}

/// Audits a lesson's FENs, branch legality, and flags any unlisted legal move scoring
/// within `margin_cp` of a marked `correct: true` move (`INTEGRATION_ADDENDUM.md` §5).
pub fn audit_lesson(lesson: &Lesson, margin_cp: i32, seed: u64) -> LessonAuditReport {
    let mut errors = Vec::new();
    let mut warnings = Vec::new();

    if let Err(e) = Position::from_fen(&lesson.example_fen) {
        errors.push(format!("Invalid exampleFen: {e}"));
    }
    if let Err(e) = Position::from_fen(&lesson.play_out_fen) {
        errors.push(format!("Invalid playOutFen: {e}"));
    }

    match Position::from_fen(&lesson.fen) {
        Ok(root_pos) => {
            let mut path = Vec::new();
            audit_branch_level(
                &root_pos,
                &lesson.root,
                &mut path,
                margin_cp,
                seed,
                &mut errors,
                &mut warnings,
            );
        }
        Err(e) => errors.push(format!("Invalid fen: {e}")),
    }

    LessonAuditReport {
        lesson_id: lesson.id.clone(),
        legal_ok: errors.is_empty(),
        errors,
        unlisted_close_moves: warnings,
    }
}

fn audit_branch_level(
    pos: &Position,
    nodes: &[BranchNode],
    path: &mut Vec<String>,
    margin_cp: i32,
    seed: u64,
    errors: &mut Vec<String>,
    warnings: &mut Vec<UnlistedCloseMoveWarning>,
) {
    let mut listed_player_sans = Vec::new();
    let mut correct_player_sans = Vec::new();

    for node in nodes {
        match node {
            BranchNode::Player {
                mv,
                correct,
                children,
                ..
            } => {
                listed_player_sans.push(strip_san_suffix(mv).to_string());
                if *correct {
                    correct_player_sans.push(strip_san_suffix(mv).to_string());
                }
                match pos.parse_san(mv) {
                    Ok(parsed) => {
                        let next_pos = pos.make_move(parsed);
                        path.push(mv.clone());
                        audit_branch_level(
                            &next_pos, children, path, margin_cp, seed, errors, warnings,
                        );
                        path.pop();
                    }
                    Err(e) => errors.push(format!("Illegal player move '{mv}' at {:?}: {e}", path)),
                }
            }
            BranchNode::Opponent { mv, children, .. } => match pos.parse_san(mv) {
                Ok(parsed) => {
                    let next_pos = pos.make_move(parsed);
                    path.push(mv.clone());
                    audit_branch_level(
                        &next_pos, children, path, margin_cp, seed, errors, warnings,
                    );
                    path.pop();
                }
                Err(e) => errors.push(format!("Illegal opponent move '{mv}' at {:?}: {e}", path)),
            },
        }
    }

    // Check for unlisted legal moves scoring close to the marked `correct: true` move.
    if !correct_player_sans.is_empty() {
        let res = search(
            pos,
            SearchLimits {
                max_depth: 3,
                max_nodes: 15_000,
                tt_entries: 16_384,
                root_window_margin: Some(margin_cp + 40),
            },
            seed,
        );
        if let Some(best_correct) = res
            .candidates
            .iter()
            .find(|c| correct_player_sans.contains(&strip_san_suffix(&c.san).to_string()))
        {
            for cand in &res.candidates {
                let clean = strip_san_suffix(&cand.san).to_string();
                if !listed_player_sans.contains(&clean) {
                    let delta = best_correct.score_cp - cand.score_cp;
                    if delta <= margin_cp {
                        warnings.push(UnlistedCloseMoveWarning {
                            move_path: path.clone(),
                            correct_san: best_correct.san.clone(),
                            correct_score_cp: best_correct.score_cp,
                            unlisted_san: cand.san.clone(),
                            unlisted_score_cp: cand.score_cp,
                            delta_cp: delta,
                        });
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn core_curriculum_has_one_valid_lesson_per_stage() {
        let pack = load_core_curriculum().expect("valid embedded curriculum JSON");
        assert_eq!(pack.lessons.len(), 4);
        for lesson in &pack.lessons {
            let report = audit_lesson(lesson, 50, 42);
            assert!(report.legal_ok, "errors in {}: {:?}", lesson.id, report.errors);
            assert!(
                report.unlisted_close_moves.is_empty(),
                "unlisted close moves in {}: {:?}",
                lesson.id,
                report.unlisted_close_moves
            );
        }
    }

    #[test]
    fn unlisted_legal_move_keeps_board_and_logs_separately() {
        let pack = load_core_curriculum().unwrap();
        let backrank = pack
            .lessons
            .into_iter()
            .find(|l| l.id == "tactics-backrank-01")
            .unwrap();
        let mut session = LessonSession::start(backrank).unwrap();
        let before_fen = session.position.to_fen();
        let mv = session.position.parse_san("Kf1").unwrap();
        let outcome = session.submit_move(mv);
        assert!(matches!(outcome, AttemptOutcome::UnlistedLegalMove { .. }));
        assert_eq!(session.position.to_fen(), before_fen);
        assert_eq!(session.unlisted_moves_log.len(), 1);
        assert!(session.scripted_refutations_log.is_empty());
    }

    #[test]
    fn level1_and_level2_lookahead_work_independently_of_opponent() {
        let pos = Position::from_fen(
            "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
        )
        .unwrap();
        let caps = level1_opponent_captures(&pos);
        assert!(caps.is_empty());
        let challenge = level2_acceptable_replies(&pos, 42).unwrap();
        assert!(!challenge.acceptable_replies.is_empty());
        assert!(challenge
            .acceptable_replies
            .iter()
            .all(|r| r.delta_from_best_cp <= LEVEL2_MARGIN_CP));
    }
}
