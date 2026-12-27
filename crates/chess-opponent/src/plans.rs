//! Confessed opponent plans and dual-run honesty harness (`INTEGRATION_ADDENDUM.md` §1).
//!
//! - Launch plan set (3): `open-file`, `attack-king`, `push-passed-pawn`.
//! - Plan vs. Target separation: `plan` is a stable enum, while its concrete object
//!   (`"c-file"`, `"white-king"`, `"d5-pawn"`, or `None`) lives in `target`.
//! - Cooldown: `INITIAL_PLAN_HOLD_PLIES = 8` (4 bot moves / 4 player moves) before
//!   reconsidering a switch, overridden immediately by an explicit abandon condition.
//! - Plan vs. Level isolation: move selection runs twice with the EXACT SAME `seed`—
//!   once without the plan bonus (baseline) and once with the plan bonus capped by
//!   `MAX_PLAN_EVAL_SACRIFICE_CP = 75`.
//! - Honesty rule: bot moves only; `plan_changed_choice` is `true` only when the two
//!   runs produce different moves. `eval_given_up` is recorded in signed centipawns
//!   (`baseline_cp - plan_cp`: positive when the plan sacrificed raw eval, `0` when
//!   identical/equal, negative when the plan nudged a lower level onto a stronger move).

use chess_core::{Color, PieceKind, Position, Square};
use chess_engine::{evaluate, CandidateMove, EvalBreakdown, MATE_THRESHOLD};
use serde::{Deserialize, Serialize};

use crate::book::probe_opening_book;
use crate::levels::{
    pick_weighted_candidate, run_level_search, select_baseline_from_search_styled, splitmix64,
    style_bonus_cp, LevelConfig, LevelId, LevelMoveDecision, StyleId,
};

pub const INITIAL_PLAN_HOLD_PLIES: u16 = 8;
pub const MAX_PLAN_EVAL_SACRIFICE_CP: i32 = 75;
pub const MATERIAL_ABANDON_LOSS_CP: i32 = 200;

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PlanKind {
    OpenFile,
    AttackKing,
    PushPassedPawn,
}

impl PlanKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            PlanKind::OpenFile => "open-file",
            PlanKind::AttackKing => "attack-king",
            PlanKind::PushPassedPawn => "push-passed-pawn",
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AbandonReason {
    MaterialLoss,
    TargetGone,
    EndgameTransition,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AbandonedPlanNote {
    pub plan: PlanKind,
    pub target: Option<String>,
    pub reason: AbandonReason,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivePlan {
    pub plan: PlanKind,
    pub target: Option<String>,
    pub started_at_ply: u16,
    pub min_hold_plies: u16,
    /// Bot's signed material term (from bot perspective) when this plan started.
    pub baseline_material_cp: i32,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanState {
    pub active: Option<ActivePlan>,
}

/// Recorded strictly on bot moves only (`INTEGRATION_ADDENDUM.md` §1).
/// The after-game review screen reads ONLY from this record.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanLogEntry {
    pub ply: u16,
    pub plan: PlanKind,
    pub target: Option<String>,
    #[serde(rename = "move")]
    pub mv_san: String,
    pub baseline_move: String,
    pub plan_changed_choice: bool,
    /// Signed centipawns (`baseline_chosen_cp - plan_chosen_cp`).
    /// Always `<= MAX_PLAN_EVAL_SACRIFICE_CP` (75). May be negative if the plan bonus
    /// steered a lower-level opponent onto an objectively stronger move.
    pub eval_given_up: i32,
    pub plan_bonus_cp: i32,
    pub cooldown_remaining_plies: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub abandoned_previous: Option<AbandonedPlanNote>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedMoveDecision {
    pub decision: LevelMoveDecision,
    pub plan_state: PlanState,
    pub log_entry: PlanLogEntry,
}

fn bot_material_cp(eval: &EvalBreakdown, bot: Color) -> i32 {
    if bot == Color::White {
        eval.terms.material
    } else {
        -eval.terms.material
    }
}

fn file_char(file: u8) -> char {
    (b'a' + file) as char
}

fn parse_target_file(target: Option<&str>) -> Option<u8> {
    let t = target?;
    let first = t.as_bytes().first().copied()?;
    if (b'a'..=b'h').contains(&first) {
        Some(first - b'a')
    } else {
        None
    }
}

fn bot_has_heavy_piece(pos: &Position, bot: Color) -> bool {
    for sq_idx in 0..64u8 {
        if let Some(piece) = pos.piece_at(Square(sq_idx)) {
            if piece.color == bot && matches!(piece.kind, PieceKind::Rook | PieceKind::Queen) {
                return true;
            }
        }
    }
    false
}

fn check_abandon_condition(
    pos: &Position,
    eval: &EvalBreakdown,
    active: &ActivePlan,
    bot: Color,
) -> Option<AbandonReason> {
    let cur_mat = bot_material_cp(eval, bot);
    if active.baseline_material_cp - cur_mat >= MATERIAL_ABANDON_LOSS_CP {
        return Some(AbandonReason::MaterialLoss);
    }

    match active.plan {
        PlanKind::PushPassedPawn => {
            let passed = if bot == Color::White {
                &eval.features.passed_pawns_white
            } else {
                &eval.features.passed_pawns_black
            };
            if passed.is_empty() {
                return Some(AbandonReason::TargetGone);
            }
            if let Some(target_file) = parse_target_file(active.target.as_deref()) {
                let still_on_file = passed
                    .iter()
                    .any(|sq| sq.file() == target_file);
                if !still_on_file {
                    return Some(AbandonReason::TargetGone);
                }
            }
        }
        PlanKind::OpenFile => {
            if !bot_has_heavy_piece(pos, bot) {
                return Some(AbandonReason::TargetGone);
            }
            if let Some(f) = parse_target_file(active.target.as_deref()) {
                let semi = if bot == Color::White {
                    &eval.features.semi_open_files_white
                } else {
                    &eval.features.semi_open_files_black
                };
                if !eval.features.open_files.contains(&f) && !semi.contains(&f) {
                    return Some(AbandonReason::TargetGone);
                }
            }
        }
        PlanKind::AttackKing => {
            if eval.phase <= 4 {
                return Some(AbandonReason::EndgameTransition);
            }
        }
    }
    None
}

fn select_best_plan(
    pos: &Position,
    eval: &EvalBreakdown,
    bot: Color,
    ply: u16,
    seed: u64,
) -> ActivePlan {
    let mut candidates: Vec<(i32, PlanKind, Option<String>)> = Vec::new();
    let mat_cp = bot_material_cp(eval, bot);

    // 1. Push Passed Pawn
    let passed = if bot == Color::White {
        &eval.features.passed_pawns_white
    } else {
        &eval.features.passed_pawns_black
    };
    if let Some(best_pawn) = passed.iter().max_by_key(|sq| {
        let rank = sq.rank() as i32;
        if bot == Color::White {
            rank
        } else {
            7 - rank
        }
    }) {
        let endgame_boost = (24 - eval.phase as i32) * 3;
        candidates.push((
            70 + endgame_boost,
            PlanKind::PushPassedPawn,
            Some(format!("{best_pawn}-pawn")),
        ));
    }

    // 2. Open File (prefer central open files, then semi-open files)
    if bot_has_heavy_piece(pos, bot) {
        let semi = if bot == Color::White {
            &eval.features.semi_open_files_white
        } else {
            &eval.features.semi_open_files_black
        };
        let best_open = eval
            .features
            .open_files
            .iter()
            .copied()
            .max_by_key(|f| 4 - (*f as i32 - 3).abs());
        let best_semi = semi
            .iter()
            .copied()
            .max_by_key(|f| 4 - (*f as i32 - 3).abs());

        if let Some(f) = best_open {
            candidates.push((
                66,
                PlanKind::OpenFile,
                Some(format!("{}-file", file_char(f))),
            ));
        } else if let Some(f) = best_semi {
            candidates.push((
                54,
                PlanKind::OpenFile,
                Some(format!("{}-file", file_char(f))),
            ));
        }
    }

    // 3. Attack King (middlegame / opening)
    if eval.phase >= 6 {
        let enemy_king_target = if bot == Color::White {
            "black-king"
        } else {
            "white-king"
        };
        let pressure = if bot == Color::White {
            eval.features.black_king_pressure
        } else {
            eval.features.white_king_pressure
        };
        candidates.push((
            58 + pressure * 2,
            PlanKind::AttackKing,
            Some(enemy_king_target.to_string()),
        ));
    }

    // Fallback if bare endgame with no passed pawns or open files
    if candidates.is_empty() {
        let enemy_king_target = if bot == Color::White {
            "black-king"
        } else {
            "white-king"
        };
        return ActivePlan {
            plan: PlanKind::AttackKing,
            target: Some(enemy_king_target.to_string()),
            started_at_ply: ply,
            min_hold_plies: INITIAL_PLAN_HOLD_PLIES,
            baseline_material_cp: mat_cp,
        };
    }

    // Deterministic seeded tie-breaker within +/- 12 cp so players see varied plans across seeds
    let (_, chosen_kind, chosen_target) = candidates
        .into_iter()
        .max_by_key(|(score, kind, _)| {
            let jitter = (splitmix64(seed ^ (*kind as u64).wrapping_mul(0x9e37_79b9)) % 17) as i32;
            *score + jitter
        })
        .unwrap();

    ActivePlan {
        plan: chosen_kind,
        target: chosen_target,
        started_at_ply: ply,
        min_hold_plies: INITIAL_PLAN_HOLD_PLIES,
        baseline_material_cp: mat_cp,
    }
}

/// Refreshes the concrete target square if a tracked passed pawn advanced.
fn refresh_passed_pawn_target(eval: &EvalBreakdown, active: &mut ActivePlan, bot: Color) {
    if active.plan != PlanKind::PushPassedPawn {
        return;
    }
    let Some(target_file) = parse_target_file(active.target.as_deref()) else {
        return;
    };
    let passed = if bot == Color::White {
        &eval.features.passed_pawns_white
    } else {
        &eval.features.passed_pawns_black
    };
    if let Some(sq) = passed
        .iter()
        .find(|s| s.file() == target_file)
    {
        active.target = Some(format!("{sq}-pawn"));
    }
}

/// Computes an interpretable centipawn bonus (`0..=60`) strictly from `chess-core` + `chess-engine`.
pub fn compute_plan_move_bonus(
    pos_before: &Position,
    before_eval: &EvalBreakdown,
    cand: &CandidateMove,
    active: &ActivePlan,
    bot: Color,
) -> i32 {
    let mv = cand.mv;
    let moved_piece = pos_before.piece_at(mv.from).map(|piece| piece.kind);
    let sign = if bot == Color::White { 1 } else { -1 };

    match active.plan {
        PlanKind::OpenFile => {
            let target_file = parse_target_file(active.target.as_deref());
            let mut bonus = 0i32;
            if let Some(tf) = target_file {
                if mv.to.file() == tf {
                    match moved_piece {
                        Some(PieceKind::Rook) => bonus += 44,
                        Some(PieceKind::Queen) => bonus += 26,
                        Some(PieceKind::Pawn) if mv.is_capture => bonus += 20,
                        _ => {}
                    }
                    let target_7th = if bot == Color::White { 6 } else { 1 };
                    if moved_piece == Some(PieceKind::Rook) && mv.to.rank() == target_7th {
                        bonus += 16;
                    }
                } else if moved_piece == Some(PieceKind::Pawn) && mv.from.file() == tf && mv.is_capture {
                    // Opening the target file via pawn capture
                    bonus += 24;
                }
            }
            let fc_delta = (cand.eval_after.terms.file_control - before_eval.terms.file_control) * sign;
            if fc_delta > 0 {
                bonus += (fc_delta / 2).min(18);
            }
            bonus.clamp(0, 60)
        }
        PlanKind::AttackKing => {
            let mut bonus = 0i32;
            let enemy_color = bot.opposite();
            let ek_sq = pos_before.king_square(enemy_color);
            let before_dist = (mv.from.file() as i32 - ek_sq.file() as i32).abs()
                + (mv.from.rank() as i32 - ek_sq.rank() as i32).abs();
            let after_dist = (mv.to.file() as i32 - ek_sq.file() as i32).abs()
                + (mv.to.rank() as i32 - ek_sq.rank() as i32).abs();

            if matches!(
                moved_piece,
                Some(PieceKind::Queen | PieceKind::Rook | PieceKind::Bishop | PieceKind::Knight)
            ) && after_dist < before_dist
            {
                bonus += ((before_dist - after_dist) * 12).min(30);
            }
            let pressure_delta = if bot == Color::White {
                cand.eval_after.features.black_king_pressure - before_eval.features.black_king_pressure
            } else {
                cand.eval_after.features.white_king_pressure - before_eval.features.white_king_pressure
            };
            if pressure_delta > 0 {
                bonus += (pressure_delta * 10).min(32);
            }
            if cand.san.ends_with('+') || cand.san.ends_with('#') {
                bonus += 22;
            }
            bonus.clamp(0, 60)
        }
        PlanKind::PushPassedPawn => {
            let mut bonus = 0i32;
            let target_file = parse_target_file(active.target.as_deref());
            if moved_piece == Some(PieceKind::Pawn) && Some(mv.from.file()) == target_file {
                bonus += 48;
                if mv.promotion.is_some() {
                    bonus += 12;
                }
            } else if moved_piece == Some(PieceKind::Rook) && Some(mv.to.file()) == target_file {
                // Rook behind or supporting the passed pawn
                bonus += 28;
            }
            let ps_delta = (cand.eval_after.terms.pawn_structure - before_eval.terms.pawn_structure) * sign;
            if ps_delta > 0 {
                bonus += (ps_delta / 2).min(18);
            }
            bonus.clamp(0, 60)
        }
    }
}

/// Selects a bot move using the Phase 5 dual-run honesty harness (`INTEGRATION_ADDENDUM.md` §1).
///
/// Runs move selection twice with the exact same `seed`:
/// 1. Baseline (no plan bonus) via `choose_level_move`.
/// 2. Plan-weighted (capped at `MAX_PLAN_EVAL_SACRIFICE_CP = 75` below baseline).
pub fn choose_planned_move(
    pos: &Position,
    level: &LevelConfig,
    prev_state: &PlanState,
    ply: u16,
    seed: u64,
) -> Option<PlannedMoveDecision> {
    choose_planned_move_styled(pos, level, prev_state, ply, seed, StyleId::Balanced)
}

/// Styled variant: baseline selection and plan bonus both include the
/// personality bias, matching the former TS `choosePlannedMove(..., style)`.
pub fn choose_planned_move_styled(
    pos: &Position,
    level: &LevelConfig,
    prev_state: &PlanState,
    ply: u16,
    seed: u64,
    style: StyleId,
) -> Option<PlannedMoveDecision> {
    let bot = pos.side_to_move;
    let before_eval = evaluate(pos);

    // 1. Update or adopt active plan respecting 8-ply cooldown and explicit abandon conditions
    let mut abandoned_previous: Option<AbandonedPlanNote> = None;
    let active_plan: ActivePlan = match &prev_state.active {
        Some(existing) => {
            if let Some(reason) = check_abandon_condition(pos, &before_eval, existing, bot) {
                abandoned_previous = Some(AbandonedPlanNote {
                    plan: existing.plan,
                    target: existing.target.clone(),
                    reason,
                });
                select_best_plan(pos, &before_eval, bot, ply, seed)
            } else {
                let held = ply.saturating_sub(existing.started_at_ply);
                if held < existing.min_hold_plies {
                    let mut kept = existing.clone();
                    refresh_passed_pawn_target(&before_eval, &mut kept, bot);
                    kept
                } else {
                    // Cooldown elapsed: keep if still competitive, else switch cleanly
                    let fresh = select_best_plan(pos, &before_eval, bot, ply, seed);
                    if fresh.plan == existing.plan {
                        let mut kept = existing.clone();
                        refresh_passed_pawn_target(&before_eval, &mut kept, bot);
                        kept
                    } else {
                        fresh
                    }
                }
            }
        }
        None => select_best_plan(pos, &before_eval, bot, ply, seed),
    };

    // 1b. Curated offline opening book lookup (deterministic, zero eval drop, plan_changed_choice = false)
    if let Some(hit) = probe_opening_book(pos, ply, level.max_book_ply, seed) {
        let eval_after = evaluate(&pos.make_move(hit.mv));
        let bot_score = if bot == Color::White {
            eval_after.white_cp
        } else {
            -eval_after.white_cp
        };
        let held = ply.saturating_sub(active_plan.started_at_ply);
        let cooldown_remaining_plies = active_plan.min_hold_plies.saturating_sub(held);
        return Some(PlannedMoveDecision {
            decision: LevelMoveDecision {
                mv: hit.mv,
                san: hit.san.clone(),
                level_id: level.id,
                best_score_cp: bot_score,
                chosen_score_cp: bot_score,
                eval_drop_cp: 0,
                candidates_considered: hit.candidates_in_book,
                depth_reached: 0,
                nodes: 0,
                seed,
                eval_after,
                from_book: true,
                opening_name: Some(hit.opening),
            },
            plan_state: PlanState {
                active: Some(active_plan.clone()),
            },
            log_entry: PlanLogEntry {
                ply,
                plan: active_plan.plan,
                target: active_plan.target,
                mv_san: hit.san.clone(),
                baseline_move: hit.san,
                plan_changed_choice: false,
                eval_given_up: 0,
                plan_bonus_cp: 0,
                cooldown_remaining_plies,
                abandoned_previous,
            },
        });
    }

    let tier_plan_sacrifice_cap = match level.id {
        LevelId::Master => 15,
        LevelId::Advanced => 30,
        _ => MAX_PLAN_EVAL_SACRIFICE_CP,
    };

    // 2. Single deterministic search shared by Run #1 (baseline) and Run #2 (plan bonus)
    let root_margin = level.max_eval_drop_cp + tier_plan_sacrifice_cap + 40;
    let search_res = run_level_search(pos, level, seed, Some(root_margin));
    let raw_best = search_res.candidates.first()?;

    // Run #1 (Baseline — NO plan bonus) with `seed`
    let baseline = select_baseline_from_search_styled(pos, level, seed, &search_res, style)?;

    // Forced mate-in-1 always overrides plan preferences
    let (chosen_cand, chosen_bonus) = if level.always_play_mate_in_one && raw_best.mate_in == Some(1) {
        (raw_best.clone(), 0)
    } else {
        // 3. Run #2 (With plan bonus, SAME `seed`, capped at tier_plan_sacrifice_cap <= 75)
        let baseline_not_mated = baseline.chosen_score_cp > -MATE_THRESHOLD;
        let mut plan_scored: Vec<(CandidateMove, i32, i32)> = search_res
            .candidates
            .iter()
            .filter_map(|c| {
                let eval_sacrifice = baseline.chosen_score_cp - c.score_cp;
                if eval_sacrifice > tier_plan_sacrifice_cap {
                    return None;
                }
                if baseline_not_mated && c.score_cp <= -MATE_THRESHOLD {
                    return None;
                }
                let bonus = compute_plan_move_bonus(pos, &before_eval, c, &active_plan, bot)
                    + style_bonus_cp(pos, c, style);
                let mut adjusted = c.clone();
                adjusted.score_cp = c.score_cp + bonus;
                Some((adjusted, c.score_cp, bonus))
            })
            .collect();

        if plan_scored.is_empty() {
            let fallback = search_res
                .candidates
                .iter()
                .find(|c| c.mv == baseline.mv)
                .cloned()
                .unwrap_or_else(|| raw_best.clone());
            let b = compute_plan_move_bonus(pos, &before_eval, &fallback, &active_plan, bot);
            (fallback, b)
        } else {
            plan_scored.sort_by(|a, b| b.0.score_cp.cmp(&a.0.score_cp));
            let plan_best_score = plan_scored[0].0.score_cp;
            let pool: Vec<&CandidateMove> = plan_scored
                .iter()
                .filter(|(adj, _, _)| (plan_best_score - adj.score_cp) <= level.max_eval_drop_cp)
                .take(6)
                .map(|(adj, _, _)| adj)
                .collect();

            let picked_adj = if pool.len() <= 1 || level.max_eval_drop_cp <= 0 {
                &plan_scored[0].0
            } else {
                pick_weighted_candidate(&pool, plan_best_score, level.temperature_cp, seed, pos.hash)
            };

            let (_, raw_cp, bonus) = plan_scored
                .iter()
                .find(|(adj, _, _)| adj.mv == picked_adj.mv)
                .expect("picked move exists in plan_scored");
            let mut restored = picked_adj.clone();
            restored.score_cp = *raw_cp;
            (restored, *bonus)
        }
    };

    let plan_changed_choice = chosen_cand.mv != baseline.mv;
    let eval_given_up = if plan_changed_choice {
        baseline.chosen_score_cp - chosen_cand.score_cp
    } else {
        0
    };

    let held = ply.saturating_sub(active_plan.started_at_ply);
    let cooldown_remaining_plies = active_plan.min_hold_plies.saturating_sub(held);

    let decision = LevelMoveDecision {
        mv: chosen_cand.mv,
        san: chosen_cand.san.clone(),
        level_id: level.id,
        best_score_cp: raw_best.score_cp,
        chosen_score_cp: chosen_cand.score_cp,
        eval_drop_cp: (raw_best.score_cp - chosen_cand.score_cp).max(0),
        candidates_considered: search_res.candidates.len().min(6),
        depth_reached: search_res.depth_reached,
        nodes: search_res.nodes,
        seed,
        eval_after: chosen_cand.eval_after.clone(),
        from_book: false,
        opening_name: None,
    };

    let log_entry = PlanLogEntry {
        ply,
        plan: active_plan.plan,
        target: active_plan.target.clone(),
        mv_san: chosen_cand.san,
        baseline_move: baseline.san,
        plan_changed_choice,
        eval_given_up,
        plan_bonus_cp: chosen_bonus,
        cooldown_remaining_plies,
        abandoned_previous,
    };

    Some(PlannedMoveDecision {
        decision,
        plan_state: PlanState {
            active: Some(active_plan),
        },
        log_entry,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::levels::{level_config, LevelId};

    #[test]
    fn dual_run_honesty_enforces_75cp_cap_and_determinism() {
        let pos = Position::from_fen(
            "r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP2BPPP/R1BQ1RK1 b - - 0 8",
        )
        .unwrap();
        let cfg = level_config(LevelId::ClubBeginner);
        let a = choose_planned_move(&pos, &cfg, &PlanState::default(), 16, 42).unwrap();
        let b = choose_planned_move(&pos, &cfg, &PlanState::default(), 16, 42).unwrap();
        assert_eq!(a, b);
        assert!(a.log_entry.eval_given_up <= MAX_PLAN_EVAL_SACRIFICE_CP);
        assert_eq!(
            a.log_entry.plan_changed_choice,
            a.log_entry.mv_san != a.log_entry.baseline_move
        );
    }

    #[test]
    fn cooldown_holds_plan_for_eight_plies_unless_abandoned() {
        let pos = Position::from_fen(
            "r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP2BPPP/R1BQ1RK1 b - - 0 8",
        )
        .unwrap();
        let cfg = level_config(LevelId::ClubBeginner);
        let first = choose_planned_move(&pos, &cfg, &PlanState::default(), 10, 77).unwrap();
        let second = choose_planned_move(&pos, &cfg, &first.plan_state, 14, 78).unwrap();
        assert_eq!(first.log_entry.plan, second.log_entry.plan);
        assert_eq!(second.log_entry.cooldown_remaining_plies, 4);
    }
}
