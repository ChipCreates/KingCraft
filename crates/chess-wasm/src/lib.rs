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

/// Computes a single beginner hint strictly from separated `chess-engine` evaluation terms.
pub fn compute_hint(fen: &str, seed: u64) -> Result<HintResponseDto, String> {
    let pos = Position::from_fen(fen).map_err(|e| e.to_string())?;
    let before = evaluate(&pos);
    let res = search(&pos, SearchLimits { max_depth: 3, max_nodes: 15_000, tt_entries: 16_384 }, seed);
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
}
