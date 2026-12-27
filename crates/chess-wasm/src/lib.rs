//! `chess-wasm`: Single serializable front-end interface bridge for KingCraft.
//!
//! Exposes a cohesive JSON/value boundary over `chess-core`, `chess-engine`, and
//! `chess-opponent` so the web board and Web Worker never couple directly to
//! internal bitboard layouts. Designed to compile both natively (for `cargo test`)
//! and to `wasm32-unknown-unknown` when `wasm-bindgen` is enabled.

use chess_core::{DrawReason, GameStatus, Move, Position, START_FEN};
use chess_engine::{evaluate, search, EvalBreakdown, SearchLimits};
use chess_opponent::{
    choose_level_move, choose_planned_move, level_config, LevelId, LevelMoveDecision, PlanState,
    PlannedMoveDecision, LEVELS,
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LegalMoveDto {
    pub uci: String,
    pub san: String,
    pub from: String,
    pub to: String,
    pub promotion: Option<String>,
    pub is_capture: bool,
    pub is_castle: bool,
    pub is_en_passant: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct GameSnapshotDto {
    pub fen: String,
    pub side_to_move: String,
    pub in_check: bool,
    pub status: String,
    pub winner: Option<String>,
    pub draw_reason: Option<String>,
    pub legal_moves: Vec<LegalMoveDto>,
    pub eval: EvalBreakdown,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LevelSummaryDto {
    pub id: LevelId,
    pub name: String,
    pub estimated_elo: u16,
    pub description: String,
    pub max_depth: u8,
    pub max_nodes: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct HintResponseDto {
    pub uci: String,
    pub san: String,
    pub score_cp: i32,
    pub primary_reason: String,
    pub eval_after: EvalBreakdown,
}

pub fn list_levels() -> Vec<LevelSummaryDto> {
    LEVELS
        .iter()
        .map(|l| LevelSummaryDto {
            id: l.id,
            name: l.name.to_string(),
            estimated_elo: l.estimated_elo,
            description: l.description.to_string(),
            max_depth: l.max_depth,
            max_nodes: l.max_nodes,
        })
        .collect()
}

pub fn snapshot_from_fen(fen: Option<&str>) -> Result<GameSnapshotDto, String> {
    let pos = match fen {
        Some(f) => Position::from_fen(f).map_err(|e| e.to_string())?,
        None => Position::start_position(),
    };
    Ok(snapshot(&pos))
}

pub fn apply_uci_move(fen: &str, uci: &str) -> Result<(GameSnapshotDto, String), String> {
    let pos = Position::from_fen(fen).map_err(|e| e.to_string())?;
    let mv = pos.parse_uci(uci).map_err(|e| e.to_string())?;
    let san = pos.move_to_san(mv);
    let next = pos.make_move(mv);
    Ok((snapshot(&next), san))
}

/// Selects a calibrated opponent move using `chess-opponent` levels + deterministic seed.
pub fn bot_move_for_level(
    fen: &str,
    level_id: LevelId,
    seed: u64,
) -> Result<(GameSnapshotDto, LevelMoveDecision), String> {
    let pos = Position::from_fen(fen).map_err(|e| e.to_string())?;
    let cfg = level_config(level_id);
    let decision = choose_level_move(&pos, &cfg, seed)
        .ok_or_else(|| "No legal moves available for opponent".to_string())?;
    let next = pos.make_move(decision.mv);
    Ok((snapshot(&next), decision))
}

/// Rebuilds a `Position` from `start_fen` and a UCI move history so Zobrist threefold
/// repetition history is preserved across the WASM/Worker boundary.
pub fn position_from_history(start_fen: &str, uci_moves: &[String]) -> Result<Position, String> {
    let mut pos = Position::from_fen(start_fen).map_err(|e| e.to_string())?;
    for (idx, uci) in uci_moves.iter().enumerate() {
        let mv = pos
            .parse_uci(uci)
            .map_err(|e| format!("ply {}: {}", idx + 1, e))?;
        pos = pos.make_move(mv);
    }
    Ok(pos)
}

/// Phase 5: Selects a calibrated opponent move with an active confessed plan and dual-run honesty log.
pub fn bot_move_with_plan(
    fen: &str,
    level_id: LevelId,
    plan_state: &PlanState,
    ply: u16,
    seed: u64,
) -> Result<(GameSnapshotDto, PlannedMoveDecision), String> {
    let pos = Position::from_fen(fen).map_err(|e| e.to_string())?;
    let cfg = level_config(level_id);
    let planned = choose_planned_move(&pos, &cfg, plan_state, ply, seed)
        .ok_or_else(|| "No legal moves available for opponent".to_string())?;
    let next = pos.make_move(planned.decision.mv);
    Ok((snapshot(&next), planned))
}

/// History-aware variant of `bot_move_with_plan` preserving threefold repetition memory.
pub fn bot_move_with_plan_history(
    start_fen: &str,
    uci_moves: &[String],
    level_id: LevelId,
    plan_state: &PlanState,
    ply: u16,
    seed: u64,
) -> Result<(GameSnapshotDto, PlannedMoveDecision), String> {
    let pos = position_from_history(start_fen, uci_moves)?;
    let cfg = level_config(level_id);
    let planned = choose_planned_move(&pos, &cfg, plan_state, ply, seed)
        .ok_or_else(|| "No legal moves available for opponent".to_string())?;
    let next = pos.make_move(planned.decision.mv);
    Ok((snapshot(&next), planned))
}

/// Computes a single beginner hint strictly from separated `chess-engine` evaluation terms.
pub fn compute_hint(fen: &str, seed: u64) -> Result<HintResponseDto, String> {
    let pos = Position::from_fen(fen).map_err(|e| e.to_string())?;
    let before = evaluate(&pos);
    let res = search(
        &pos,
        SearchLimits {
            max_depth: 3,
            max_nodes: 15_000,
            tt_entries: 16_384,
            root_window_margin: Some(40),
        },
        seed,
    );
    let best = res
        .candidates
        .first()
        .ok_or_else(|| "No legal moves available".to_string())?;

    let reason = explain_dominant_term_delta(&pos, &before, &best.eval_after, best.mv, best.mate_in);

    Ok(HintResponseDto {
        uci: best.mv.uci(),
        san: best.san.clone(),
        score_cp: best.score_cp,
        primary_reason: reason,
        eval_after: best.eval_after.clone(),
    })
}

fn explain_dominant_term_delta(
    pos: &Position,
    before: &EvalBreakdown,
    after: &EvalBreakdown,
    mv: Move,
    mate_in: Option<i16>,
) -> String {
    if let Some(m) = mate_in {
        if m > 0 {
            return format!("Forces checkmate in {m}.");
        }
    }
    let sign = if pos.side_to_move == chess_core::Color::White { 1 } else { -1 };
    let diffs = [
        ((after.terms.material - before.terms.material) * sign, "Wins or secures material."),
        ((after.terms.king_safety - before.terms.king_safety) * sign, "Improves king safety or increases king pressure."),
        ((after.terms.file_control - before.terms.file_control) * sign, "Claims an open or semi-open file."),
        ((after.terms.pawn_structure - before.terms.pawn_structure) * sign, "Strengthens pawn structure or advances a passed pawn."),
        ((after.terms.mobility - before.terms.mobility) * sign, "Activates pieces with more safe squares."),
        ((after.terms.piece_square - before.terms.piece_square) * sign, "Places your piece on a stronger square."),
    ];
    if mv.is_castle {
        return "Castles to tuck your king safely and connect the rooks.".into();
    }
    diffs
        .into_iter()
        .max_by_key(|(d, _)| *d)
        .map(|(_, text)| text.to_string())
        .unwrap_or_else(|| "Keeps your position balanced and active.".into())
}

fn snapshot(pos: &Position) -> GameSnapshotDto {
    let legal_moves = pos
        .legal_moves()
        .into_iter()
        .map(|mv| LegalMoveDto {
            uci: mv.uci(),
            san: pos.move_to_san(mv),
            from: mv.from.to_algebraic(),
            to: mv.to.to_algebraic(),
            promotion: mv.promotion.map(|p| p.san_char().to_ascii_lowercase().to_string()),
            is_capture: mv.is_capture,
            is_castle: mv.is_castle,
            is_en_passant: mv.is_en_passant,
        })
        .collect();

    let (status, winner, draw_reason) = match pos.status() {
        GameStatus::Ongoing => ("ongoing".into(), None, None),
        GameStatus::Checkmate { winner } => (
            "checkmate".into(),
            Some(if winner == chess_core::Color::White { "white" } else { "black" }.into()),
            None,
        ),
        GameStatus::Draw(reason) => (
            "draw".into(),
            None,
            Some(
                match reason {
                    DrawReason::Stalemate => "stalemate",
                    DrawReason::FiftyMoveRule => "fifty-move-rule",
                    DrawReason::ThreefoldRepetition => "threefold-repetition",
                    DrawReason::InsufficientMaterial => "insufficient-material",
                }
                .into(),
            ),
        ),
    };

    GameSnapshotDto {
        fen: pos.to_fen(),
        side_to_move: if pos.side_to_move == chess_core::Color::White { "w" } else { "b" }.into(),
        in_check: pos.in_check(),
        status,
        winner,
        draw_reason,
        legal_moves,
        eval: evaluate(pos),
    }
}

pub fn default_start_fen() -> &'static str {
    START_FEN
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PlayerMoveEvalDto {
    pub played_san: String,
    pub best_san: String,
    pub drop_cp: i32,
    pub solid: bool,
}

/// History-aware hint computation preserving repetition memory.
pub fn compute_hint_history(
    start_fen: &str,
    uci_moves: &[String],
    seed: u64,
) -> Result<HintResponseDto, String> {
    let pos = position_from_history(start_fen, uci_moves)?;
    let before = evaluate(&pos);
    let res = search(
        &pos,
        SearchLimits {
            max_depth: 3,
            max_nodes: 15_000,
            tt_entries: 16_384,
            root_window_margin: Some(40),
        },
        seed,
    );
    let best = res
        .candidates
        .first()
        .ok_or_else(|| "No legal moves available".to_string())?;
    let reason = explain_dominant_term_delta(&pos, &before, &best.eval_after, best.mv, best.mate_in);

    Ok(HintResponseDto {
        uci: best.mv.uci(),
        san: best.san.clone(),
        score_cp: best.score_cp,
        primary_reason: reason,
        eval_after: best.eval_after.clone(),
    })
}

/// History-aware raw engine search preserving repetition memory.
pub fn search_position_history(
    start_fen: &str,
    uci_moves: &[String],
    max_depth: u8,
    max_nodes: u64,
    seed: u64,
) -> Result<chess_engine::SearchResult, String> {
    let pos = position_from_history(start_fen, uci_moves)?;
    Ok(search(
        &pos,
        SearchLimits {
            max_depth,
            max_nodes,
            tt_entries: 32_768,
            root_window_margin: None,
        },
        seed,
    ))
}

/// Off-thread confidence evaluation of a player's move against the engine's best move.
pub fn evaluate_player_move_history(
    start_fen: &str,
    uci_moves: &[String],
    played_move_uci: &str,
    seed: u64,
) -> Result<Option<PlayerMoveEvalDto>, String> {
    let pos = position_from_history(start_fen, uci_moves)?;
    let played_mv = pos.parse_uci(played_move_uci).map_err(|e| e.to_string())?;
    let check = search(
        &pos,
        SearchLimits {
            max_depth: 2,
            max_nodes: 4_500,
            tt_entries: 8_192,
            root_window_margin: None,
        },
        seed,
    );
    let best = match check.candidates.first() {
        Some(c) => c,
        None => return Ok(None),
    };
    let played = match check.candidates.iter().find(|c| c.mv == played_mv) {
        Some(c) => c,
        None => return Ok(None),
    };
    let drop_cp = (best.score_cp - played.score_cp).max(0);
    Ok(Some(PlayerMoveEvalDto {
        played_san: played.san.clone(),
        best_san: best.san.clone(),
        drop_cp,
        solid: drop_cp <= 50,
    }))
}

#[cfg(feature = "wasm")]
mod wasm_exports {
    use super::*;
    use wasm_bindgen::prelude::*;

    fn parse_uci_list(uci_moves_json: &str) -> Result<Vec<String>, JsValue> {
        if uci_moves_json.trim().is_empty() {
            return Ok(Vec::new());
        }
        serde_json::from_str::<Vec<String>>(uci_moves_json)
            .map_err(|e| JsValue::from_str(&format!("Invalid uci_moves JSON: {e}")))
    }

    fn parse_level_id(level_id: &str) -> Result<LevelId, JsValue> {
        serde_json::from_str::<LevelId>(&format!("\"{level_id}\""))
            .map_err(|e| JsValue::from_str(&format!("Invalid level_id '{level_id}': {e}")))
    }

    #[wasm_bindgen]
    pub fn list_levels_json() -> Result<String, JsValue> {
        serde_json::to_string(&list_levels())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn bot_move_with_plan_json(
        start_fen: &str,
        uci_moves_json: &str,
        level_id: &str,
        plan_state_json: &str,
        ply: u16,
        seed: u32,
    ) -> Result<String, JsValue> {
        let uci_moves = parse_uci_list(uci_moves_json)?;
        let lvl = parse_level_id(level_id)?;
        let plan_state: PlanState = serde_json::from_str(plan_state_json)
            .map_err(|e| JsValue::from_str(&format!("Invalid plan_state JSON: {e}")))?;
        let (_, planned) =
            bot_move_with_plan_history(start_fen, &uci_moves, lvl, &plan_state, ply, seed as u64)
                .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&planned).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn compute_hint_json(
        start_fen: &str,
        uci_moves_json: &str,
        seed: u32,
    ) -> Result<String, JsValue> {
        let uci_moves = parse_uci_list(uci_moves_json)?;
        let hint = compute_hint_history(start_fen, &uci_moves, seed as u64)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&hint).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn search_position_json(
        start_fen: &str,
        uci_moves_json: &str,
        max_depth: u8,
        max_nodes: u32,
        seed: u32,
    ) -> Result<String, JsValue> {
        let uci_moves = parse_uci_list(uci_moves_json)?;
        let res = search_position_history(
            start_fen,
            &uci_moves,
            max_depth,
            max_nodes as u64,
            seed as u64,
        )
        .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Rust-driven SQLite: schema and every statement come from chess-store;
    /// the browser host only executes them against sql.js.
    #[wasm_bindgen]
    pub fn store_statement_json(op: &str, payload_json: &str) -> Result<String, JsValue> {
        let statement = chess_store::sql::statement_for(op, payload_json)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&statement).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn evaluate_player_move_json(
        start_fen: &str,
        uci_moves_json: &str,
        played_move_uci: &str,
        seed: u32,
    ) -> Result<String, JsValue> {
        let uci_moves = parse_uci_list(uci_moves_json)?;
        let res = evaluate_player_move_history(start_fen, &uci_moves, played_move_uci, seed as u64)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_opening_move_and_bot_reply() {
        let (after_player, san) = apply_uci_move(START_FEN, "e2e4").unwrap();
        assert_eq!(san, "e4");
        assert_eq!(after_player.side_to_move, "b");

        let (after_bot, decision) =
            bot_move_for_level(&after_player.fen, LevelId::Casual, 42).unwrap();
        assert_eq!(after_bot.side_to_move, "w");
        assert!(!decision.san.is_empty());
    }

    #[test]
    fn evaluates_player_move_via_history() {
        let res = evaluate_player_move_history(START_FEN, &[], "e2e4", 42)
            .unwrap()
            .expect("e2e4 should be evaluated");
        assert_eq!(res.played_san, "e4");
        assert!(res.drop_cp >= 0);
    }
}
