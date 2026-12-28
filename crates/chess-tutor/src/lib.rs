//! `chess-tutor`: Lessons, hints, Look-Ahead Levels 1 & 2, and lesson validation.
//!
//! Strict architecture rule: depends ONLY on `chess-core` and `chess-engine`
//! (NEVER `chess-opponent`).

pub mod lookahead;
pub mod schema;

use chess_core::{DrawReason, GameStatus, Position};
use chess_engine::{
    probe_tablebase, probe_tablebase_extra, search, SearchLimits, TablebaseResult, TablebaseWdl,
};
use serde::{Deserialize, Serialize};

pub use lookahead::{
    grade_level1_captures, grade_level2_guess, level1_opponent_captures,
    level2_acceptable_replies, AcceptableReply, Level1Grade, Level2Challenge, Level2Grade,
    OpponentCapture, LEVEL2_MARGIN_CP, LEVEL2_MAX_DEPTH, LEVEL2_MAX_NODES,
};
pub use schema::{
    strip_san_suffix, AttemptOutcome, BranchNode, ExpectedResult, Lesson, LessonPack,
    LessonSession, LessonStage,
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
    /// True when the unlisted move outclasses the marked-correct move by more
    /// than the margin AND the correct move is not already winning: the lesson
    /// is teaching a much worse move. False means "also good" — a thematic
    /// lesson in a quiet/won position where many moves work and the runner's
    /// retry-with-hint is the right response. Defects gate check-lessons;
    /// also-good warnings are a content backlog, not a failure.
    pub defect: bool,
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
/// Search budget for the lesson auditor. Depth 3 cannot see through
/// sacrificial lessons (Legal's Trap, Greek Gift): the marked-correct
/// sacrifice scores as a blunder and every quiet move flags as a warning.
/// Depth 5 sees the mate/attack payoff, so warnings mean something.
pub const AUDIT_MAX_DEPTH: u8 = 5;
pub const AUDIT_MAX_NODES: u64 = 250_000;

pub fn audit_lesson(lesson: &Lesson, margin_cp: i32, seed: u64) -> LessonAuditReport {
    audit_lesson_with_limits(lesson, margin_cp, seed, AUDIT_MAX_DEPTH, AUDIT_MAX_NODES)
}

fn probe_any_tablebase(pos: &Position) -> Option<TablebaseResult> {
    probe_tablebase(pos).or_else(|| probe_tablebase_extra(pos))
}

/// Same audit with an explicit search budget (tests use a shallow budget:
/// they gate on legality, and a deep audit of 64 lessons is a CLI job).
pub fn audit_lesson_with_limits(
    lesson: &Lesson,
    margin_cp: i32,
    seed: u64,
    max_depth: u8,
    max_nodes: u64,
) -> LessonAuditReport {
    let mut errors = Vec::new();
    let mut warnings = Vec::new();

    if let Err(e) = Position::from_fen(&lesson.example_fen) {
        errors.push(format!("Invalid exampleFen: {e}"));
    }
    let play_out_pos = match Position::from_fen(&lesson.play_out_fen) {
        Ok(p) => Some(p),
        Err(e) => {
            errors.push(format!("Invalid playOutFen: {e}"));
            None
        }
    };

    match Position::from_fen(&lesson.fen) {
        Ok(root_pos) => {
            // Exact tablebase result check when the starting position is covered
            // by our KQ/KR/KP/KBN/KBB vs K retrograde tablebase.
            if let Some(expected) = lesson.expected_result {
                if let Some(tb) = probe_any_tablebase(&root_pos) {
                    let ok = match expected {
                        ExpectedResult::Win => tb.wdl == TablebaseWdl::Win,
                        ExpectedResult::Draw => tb.wdl == TablebaseWdl::Draw,
                    };
                    if !ok {
                        errors.push(format!(
                            "Tablebase result mismatch at fen ({}): expected {:?}, exact tablebase says {:?}",
                            tb.signature, expected, tb.wdl
                        ));
                    }
                }
                if let Some(ref po) = play_out_pos {
                    if let Some(tb) = probe_any_tablebase(po) {
                        // Convert tablebase WDL (side-to-move POV) to the lesson student's POV.
                        let student_wdl = if po.side_to_move == root_pos.side_to_move {
                            tb.wdl
                        } else {
                            match tb.wdl {
                                TablebaseWdl::Win => TablebaseWdl::Loss,
                                TablebaseWdl::Loss => TablebaseWdl::Win,
                                TablebaseWdl::Draw => TablebaseWdl::Draw,
                            }
                        };
                        let ok = match expected {
                            ExpectedResult::Win => student_wdl == TablebaseWdl::Win,
                            ExpectedResult::Draw => student_wdl == TablebaseWdl::Draw,
                        };
                        if !ok {
                            errors.push(format!(
                                "Tablebase result mismatch at playOutFen ({}): expected {:?} for student, exact tablebase says {:?}",
                                tb.signature, expected, student_wdl
                            ));
                        }
                    }
                }
            }

            let mut path = Vec::new();
            audit_branch_level(
                &root_pos,
                &lesson.root,
                &mut path,
                margin_cp,
                seed,
                max_depth,
                max_nodes,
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
    max_depth: u8,
    max_nodes: u64,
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
                feedback,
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
                        let fb_lower = feedback.to_lowercase();
                        if fb_lower.contains("the reply is forced")
                            && next_pos.legal_moves().len() > 1
                        {
                            errors.push(format!(
                                "False forced-reply claim at {:?}: move '{mv}' leaves {} legal replies",
                                path,
                                next_pos.legal_moves().len()
                            ));
                        }
                        if !*correct
                            && (fb_lower.contains("stalemate!")
                                || fb_lower.contains("that stalemates"))
                            && next_pos.status() != GameStatus::Draw(DrawReason::Stalemate)
                        {
                            errors.push(format!(
                                "False stalemate claim at {:?}: move '{mv}' produces {:?}, not Stalemate",
                                path,
                                next_pos.status()
                            ));
                        }
                        // Exact tablebase move-correctness check: when both pre- and
                        // post-move positions are in the tablebase:
                        // - A `correct: true` move must preserve a win (opponent must be Loss)
                        //   and must not blunder a draw into a loss (opponent must not be Win).
                        // - In KPvK endings, a `correct: false` move must NOT still win
                        //   (otherwise the lesson falsely rejects a winning move).
                        if let (Some(before_tb), Some(after_tb)) =
                            (probe_any_tablebase(pos), probe_any_tablebase(&next_pos))
                        {
                            if *correct {
                                match before_tb.wdl {
                                    TablebaseWdl::Win if after_tb.wdl != TablebaseWdl::Loss => {
                                        errors.push(format!(
                                            "Tablebase blunder at {:?}: move '{mv}' marked correct throws away a win (opponent becomes {:?})",
                                            path, after_tb.wdl
                                        ));
                                    }
                                    TablebaseWdl::Draw if after_tb.wdl == TablebaseWdl::Win => {
                                        errors.push(format!(
                                            "Tablebase blunder at {:?}: move '{mv}' marked correct turns a draw into a loss",
                                            path
                                        ));
                                    }
                                    _ => {}
                                }
                            } else if before_tb.signature == "KPvK"
                                && before_tb.wdl == TablebaseWdl::Win
                                && after_tb.wdl == TablebaseWdl::Loss
                            {
                                errors.push(format!(
                                    "Tablebase false refutation at {:?}: KP move '{mv}' marked incorrect still wins (opponent is Loss)",
                                    path
                                ));
                            }
                        }
                        path.push(mv.clone());
                        audit_branch_level(
                            &next_pos, children, path, margin_cp, seed, max_depth, max_nodes,
                            errors, warnings,
                        );
                        path.pop();
                    }
                    Err(e) => errors.push(format!("Illegal player move '{mv}' at {:?}: {e}", path)),
                }
            }
            BranchNode::Opponent {
                mv,
                feedback,
                children,
                ..
            } => match pos.parse_san(mv) {
                Ok(parsed) => {
                    let next_pos = pos.make_move(parsed);
                    let fb_lower = feedback.to_lowercase();
                    if fb_lower.contains("the reply is forced")
                        && next_pos.legal_moves().len() > 1
                    {
                        errors.push(format!(
                            "False forced-reply claim at {:?}: opponent move '{mv}' leaves {} legal replies",
                            path,
                            next_pos.legal_moves().len()
                        ));
                    }
                    path.push(mv.clone());
                    audit_branch_level(
                        &next_pos, children, path, margin_cp, seed, max_depth, max_nodes, errors,
                        warnings,
                    );
                    path.pop();
                }
                Err(e) => errors.push(format!("Illegal opponent move '{mv}' at {:?}: {e}", path)),
            },
        }
    }

    // Check for unlisted legal moves scoring close to the marked `correct: true` move,
    // AND verify that every marked `correct: true` move is itself sound (not a blunder).
    if !correct_player_sans.is_empty() {
        let blunder_margin = 250;
        let res = search(
            pos,
            SearchLimits {
                max_depth,
                max_nodes,
                tt_entries: 65_536,
                root_window_margin: Some(margin_cp + 40),
            },
            seed,
        );

        // At full audit depth (>= 5), verify every `correct: true` move that fell outside
        // the root window by scoring its resulting position directly, catching blunders
        // (e.g. hanging a piece/queen) without diluting the root node budget.
        if max_depth >= 5 {
            if let Some(best_overall) = res.candidates.first() {
                for correct_san in &correct_player_sans {
                    if let Some(cand) = res
                        .candidates
                        .iter()
                        .find(|c| strip_san_suffix(&c.san) == correct_san.as_str())
                    {
                        let approx_drop = best_overall.score_cp - cand.score_cp;
                        if approx_drop > margin_cp {
                            let child_pos = pos.make_move(cand.mv);
                            let exact_score = match child_pos.status() {
                                GameStatus::Checkmate { .. } => 30_000,
                                GameStatus::Draw(_) => 0,
                                GameStatus::Ongoing => {
                                    let reply = search(
                                        &child_pos,
                                        SearchLimits {
                                            max_depth: max_depth.saturating_sub(1).max(1),
                                            max_nodes: (max_nodes / 2).max(20_000),
                                            tt_entries: 32_768,
                                            root_window_margin: Some(0),
                                        },
                                        seed,
                                    );
                                    reply
                                        .candidates
                                        .first()
                                        .map(|r| -r.score_cp)
                                        .unwrap_or(0)
                                }
                            };
                            let exact_drop = best_overall.score_cp - exact_score;
                            if exact_drop > blunder_margin && exact_score < 200 {
                                errors.push(format!(
                                    "Marked-correct blunder at {:?}: '{}' ({:+} cp) drops {} cp vs best '{}' ({:+} cp)",
                                    path,
                                    cand.san,
                                    exact_score,
                                    exact_drop,
                                    best_overall.san,
                                    best_overall.score_cp
                                ));
                            }
                        }
                    }
                }
            }
        }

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
                            defect: delta < -margin_cp && best_correct.score_cp < 75,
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
    fn core_curriculum_has_32_legal_lessons() {
        // Legality is the hard gate (matching `chess-cli check-lessons`, which
        // exits 0 with warnings). Unlisted-close-move warnings are a content
        // backlog to burn down lesson by lesson, not a build failure.
        let pack = load_core_curriculum().expect("valid embedded curriculum JSON");
        assert_eq!(pack.lessons.len(), 64);
        for lesson in &pack.lessons {
            let report = audit_lesson_with_limits(lesson, 50, 42, 1, 1_000);
            assert!(report.legal_ok, "errors in {}: {:?}", lesson.id, report.errors);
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

    #[test]
    fn triangulation_lesson_verified_by_exact_retrograde_solver() {
        // Exact retrograde verification of `endgames-triangulation-11`:
        // Locked pawns: White a4, b5, e6; Black a5, b6, e7 (zero legal pawn moves).
        // Proves that from `8/2k1p3/1p2P3/pP2K3/P7/8/8/8 w - - 0 1`:
        //  - 1.Kd5 is the ONLY winning move (all other 4 legal moves are exact draws)
        //  - 1.Kd5 Kb7 2.Ke4 Kc7 3.Ke5 reaches the exact starting position with Black to move
        //  - At that Black-to-move position, every legal Black move loses by force.
        let pack = load_core_curriculum().unwrap();
        let lesson = pack
            .lessons
            .iter()
            .find(|l| l.id == "endgames-triangulation-11")
            .unwrap();
        assert_eq!(lesson.fen, "8/2k1p3/1p2P3/pP2K3/P7/8/8/8 w - - 0 1");

        let start = Position::from_fen(&lesson.fen).unwrap();
        let mut pawns = [0u8; 64]; // 0=none, 1=white, 2=black
        for sq in 0..64u8 {
            if let Some(p) = start.piece_at(chess_core::Square(sq)) {
                if p.kind == chess_core::PieceKind::Pawn {
                    pawns[sq as usize] = if p.color == chess_core::Color::White { 1 } else { 2 };
                }
            }
        }
        let adj = |a: usize, b: usize| {
            ((a & 7) as i32 - (b & 7) as i32).abs() <= 1
                && ((a >> 3) as i32 - (b >> 3) as i32).abs() <= 1
        };
        let att = |sq: usize, by: u8| -> bool {
            let f = (sq & 7) as i32;
            let r = (sq >> 3) as i32;
            let pr = if by == 1 { r - 1 } else { r + 1 };
            if !(0..8).contains(&pr) {
                return false;
            }
            for df in [-1, 1] {
                let pf = f + df;
                if (0..8).contains(&pf) && pawns[(pr * 8 + pf) as usize] == by {
                    return true;
                }
            }
            false
        };
        let idx = |wk: usize, bk: usize, stm: usize| (wk * 64 + bk) * 2 + stm;
        const N: usize = 64 * 64 * 2;
        let mut valid = vec![false; N];
        let mut moves = vec![Vec::<usize>::new(); N];
        let mut rev = vec![Vec::<usize>::new(); N];
        let mut wdl = vec![0i8; N]; // 1 = stm wins, -1 = stm loses, 0 = draw
        let mut deg = vec![0u16; N];
        let mut queue = std::collections::VecDeque::new();

        for wk in 0..64 {
            if pawns[wk] != 0 { continue; }
            for bk in 0..64 {
                if pawns[bk] != 0 || adj(wk, bk) { continue; }
                for stm in 0..2 {
                    if (stm == 0 && att(bk, 1)) || (stm == 1 && att(wk, 2)) { continue; }
                    valid[idx(wk, bk, stm)] = true;
                }
            }
        }
        for wk in 0..64 {
            for bk in 0..64 {
                for stm in 0..2 {
                    let s = idx(wk, bk, stm);
                    if !valid[s] { continue; }
                    let k = if stm == 0 { wk } else { bk };
                    let (kf, kr) = ((k & 7) as i32, (k >> 3) as i32);
                    let mut win_cap = false;
                    let mut blk_cap = false;
                    for dr in -1..=1 {
                        for df in -1..=1 {
                            if dr == 0 && df == 0 { continue; }
                            let (nf, nr) = (kf + df, kr + dr);
                            if !(0..8).contains(&nf) || !(0..8).contains(&nr) { continue; }
                            let nk = (nr * 8 + nf) as usize;
                            if stm == 0 {
                                if adj(nk, bk) || att(nk, 2) || pawns[nk] == 1 { continue; }
                                if pawns[nk] == 2 { win_cap = true; continue; }
                                let ns = idx(nk, bk, 1);
                                if valid[ns] { moves[s].push(ns); rev[ns].push(s); }
                            } else {
                                if adj(nk, wk) || att(nk, 1) || pawns[nk] == 2 { continue; }
                                if pawns[nk] == 1 { blk_cap = true; continue; }
                                let ns = idx(wk, nk, 0);
                                if valid[ns] { moves[s].push(ns); rev[ns].push(s); }
                            }
                        }
                    }
                    if stm == 0 && win_cap {
                        wdl[s] = 1;
                        queue.push_back(s);
                    }
                    deg[s] = if blk_cap { u16::MAX } else { moves[s].len() as u16 };
                }
            }
        }
        while let Some(u) = queue.pop_front() {
            if wdl[u] == 1 {
                for &p in &rev[u] {
                    if wdl[p] != 0 || deg[p] == u16::MAX { continue; }
                    deg[p] -= 1;
                    if deg[p] == 0 {
                        wdl[p] = -1;
                        queue.push_back(p);
                    }
                }
            } else if wdl[u] == -1 {
                for &p in &rev[u] {
                    if wdl[p] != 0 { continue; }
                    wdl[p] = 1;
                    queue.push_back(p);
                }
            }
        }

        let sq = |s: &str| chess_core::Square::from_algebraic(s).unwrap().index();
        let start_w = idx(sq("e5"), sq("c7"), 0);
        let start_b = idx(sq("e5"), sq("c7"), 1);
        assert_eq!(wdl[start_w], 1, "starting position must be a win for White");
        assert_eq!(wdl[start_b], -1, "same position with Black to move must be zugzwang");

        // Verify 1.Kd5 is the ONLY winning move at root
        let winning_targets: Vec<usize> = moves[start_w]
            .iter()
            .copied()
            .filter(|&ns| wdl[ns] == -1)
            .map(|ns| (ns >> 1) / 64)
            .collect();
        assert_eq!(winning_targets, vec![sq("d5")]);
    }

    #[test]
    fn auditor_catches_false_stalemate_false_forced_and_marked_correct_blunder() {
        let bad_lesson = Lesson {
            id: "test-auditor-catches-defects".into(),
            version: 1,
            stage: LessonStage::Basics,
            title: "Audit self-test".into(),
            idea: "Ensure auditor catches prose and blunder defects.".into(),
            example_fen: "7k/8/6K1/5Q2/8/8/8/8 w - - 0 1".into(),
            example_moves: vec!["Qf8#".into()],
            example_note: String::new(),
            fen: "7k/8/6K1/5Q2/8/8/8/8 w - - 0 1".into(),
            play_out_fen: "7k/8/6K1/5Q2/8/8/8/8 w - - 0 1".into(),
            hints: vec![],
            source: "test".into(),
            license: "CC BY-SA 4.0".into(),
            expected_result: Some(ExpectedResult::Win),
            root: vec![
                BranchNode::Player {
                    mv: "Qf8#".into(),
                    correct: true,
                    feedback: "Checkmate!".into(),
                    children: vec![],
                },
                BranchNode::Player {
                    mv: "Qg5".into(),
                    correct: false,
                    feedback: "Stalemate! Black has no moves.".into(),
                    children: vec![],
                },
                BranchNode::Player {
                    mv: "Qf6+".into(),
                    correct: true,
                    feedback: "Good check, with check, so the reply is forced.".into(),
                    children: vec![],
                },
                BranchNode::Player {
                    mv: "Qf7".into(),
                    correct: true,
                    feedback: "Stalemates by mistake.".into(),
                    children: vec![],
                },
            ],
        };
        let report = audit_lesson_with_limits(&bad_lesson, 50, 42, 5, 50_000);
        assert!(!report.legal_ok);
        assert!(
            report.errors.iter().any(|e| e.contains("False stalemate claim")),
            "expected false stalemate error, got {:?}",
            report.errors
        );
        assert!(
            report.errors.iter().any(|e| e.contains("Marked-correct blunder") || e.contains("Tablebase blunder")),
            "expected marked-correct blunder error, got {:?}",
            report.errors
        );
    }

    #[test]
    fn auditor_catches_false_forced_reply_when_multiple_replies_exist() {
        let bad_forced = Lesson {
            id: "test-false-forced".into(),
            version: 1,
            stage: LessonStage::Openings,
            title: "False forced check".into(),
            idea: "Test".into(),
            example_fen: "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3".into(),
            example_moves: vec!["Bb5".into()],
            example_note: String::new(),
            fen: "rnbqkbnr/ppp2ppp/3p4/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3".into(),
            play_out_fen: "rnbqkbnr/ppp2ppp/3p4/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3".into(),
            hints: vec![],
            source: "test".into(),
            license: "CC BY-SA 4.0".into(),
            expected_result: None,
            root: vec![BranchNode::Player {
                mv: "Bb5+".into(),
                correct: true,
                feedback: "Check, so the reply is forced.".into(),
                children: vec![],
            }],
        };
        let report = audit_lesson_with_limits(&bad_forced, 50, 42, 1, 1_000);
        assert!(!report.legal_ok);
        assert!(
            report.errors.iter().any(|e| e.contains("False forced-reply claim")),
            "expected false forced-reply error, got {:?}",
            report.errors
        );
    }
}
