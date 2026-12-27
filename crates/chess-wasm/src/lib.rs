//! `chess-wasm`: Single serializable front-end interface bridge for KingCraft.
//!
//! Exposes a cohesive JSON/value boundary over `chess-core`, `chess-engine`, and
//! `chess-opponent` so the web board and Web Worker never couple directly to
//! internal bitboard layouts. Designed to compile both natively (for `cargo test`)
//! and to `wasm32-unknown-unknown` when `wasm-bindgen` is enabled.

use chess_core::{DrawReason, GameStatus, Move, Position, START_FEN};
use chess_engine::{
    evaluate, probe_tablebase, search, EvalBreakdown, SearchLimits, TablebaseResult,
};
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
    /// FIDE claimable draw for side to move (threefold / 50-move).
    pub can_claim_draw: bool,
    pub claim_reason: Option<String>,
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
                    DrawReason::FivefoldRepetition => "fivefold-repetition",
                    DrawReason::SeventyFiveMoveRule => "seventy-five-move-rule",
                }
                .into(),
            ),
        ),
    };

    let claim = pos.claimable_draw();
    GameSnapshotDto {
        fen: pos.to_fen(),
        side_to_move: if pos.side_to_move == chess_core::Color::White { "w" } else { "b" }.into(),
        in_check: pos.in_check(),
        status,
        winner,
        draw_reason,
        can_claim_draw: claim.can_claim(),
        claim_reason: claim.reason().map(|r| {
            match r {
                DrawReason::ThreefoldRepetition => "threefold-repetition",
                DrawReason::FiftyMoveRule => "fifty-move-rule",
                _ => "claimable",
            }
            .to_string()
        }),
        legal_moves,
        eval: evaluate(pos),
    }
}

/// Exact KQ/KR/KP/KBN/KBB-vs-K tablebase probe (Rust retrograde solver in
/// `chess-engine`). `Ok(None)` for material outside the tablebase.
pub fn tablebase_probe(fen: &str) -> Result<Option<TablebaseResult>, String> {
    let pos = Position::from_fen(fen).map_err(|e| e.to_string())?;
    Ok(probe_tablebase(&pos))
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


// ---------------------------------------------------------------------------
// UI DTOs (camelCase, matching the TypeScript interfaces in src/engine/*).
// These are the documented JSON shapes the Web Worker consumes; Rust is the
// single authoritative engine, TS only presents/orchestrates.
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveDto {
    pub from: u8,
    pub to: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub promotion: Option<String>,
    pub is_capture: bool,
    pub is_en_passant: bool,
    pub is_castle: bool,
}

impl From<Move> for MoveDto {
    fn from(mv: Move) -> Self {
        MoveDto {
            from: mv.from.0,
            to: mv.to.0,
            promotion: mv
                .promotion
                .map(|p| p.san_char().to_ascii_lowercase().to_string()),
            is_capture: mv.is_capture,
            is_en_passant: mv.is_en_passant,
            is_castle: mv.is_castle,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvalTermsDto {
    pub material: i32,
    pub piece_square: i32,
    pub mobility: i32,
    pub pawn_structure: i32,
    pub king_safety: i32,
    pub file_control: i32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PositionFeaturesDto {
    pub open_files: Vec<u8>,
    pub semi_open_files_white: Vec<u8>,
    pub semi_open_files_black: Vec<u8>,
    pub passed_pawns_white: Vec<String>,
    pub passed_pawns_black: Vec<String>,
    pub white_king_pressure: i32,
    pub black_king_pressure: i32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvalBreakdownDto {
    pub white_cp: i32,
    pub side_to_move_cp: i32,
    pub phase: u8,
    pub terms: EvalTermsDto,
    pub features: PositionFeaturesDto,
}

impl From<&EvalBreakdown> for EvalBreakdownDto {
    fn from(e: &EvalBreakdown) -> Self {
        EvalBreakdownDto {
            white_cp: e.white_cp,
            side_to_move_cp: e.side_to_move_cp,
            phase: e.phase,
            terms: EvalTermsDto {
                material: e.terms.material,
                piece_square: e.terms.piece_square,
                mobility: e.terms.mobility,
                pawn_structure: e.terms.pawn_structure,
                king_safety: e.terms.king_safety,
                file_control: e.terms.file_control,
            },
            features: PositionFeaturesDto {
                open_files: e.features.open_files.clone(),
                semi_open_files_white: e.features.semi_open_files_white.clone(),
                semi_open_files_black: e.features.semi_open_files_black.clone(),
                passed_pawns_white: e
                    .features
                    .passed_pawns_white
                    .iter()
                    .map(|sq| sq.to_algebraic())
                    .collect(),
                passed_pawns_black: e
                    .features
                    .passed_pawns_black
                    .iter()
                    .map(|sq| sq.to_algebraic())
                    .collect(),
                white_king_pressure: e.features.white_king_pressure,
                black_king_pressure: e.features.black_king_pressure,
            },
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidateDto {
    pub mv: MoveDto,
    pub san: String,
    pub score_cp: i32,
    pub mate_in: Option<i16>,
    pub pv: Vec<MoveDto>,
    pub pv_san: Vec<String>,
    pub eval_after: EvalBreakdownDto,
}

fn candidate_dto(pos: &Position, c: &chess_engine::CandidateMove) -> CandidateDto {
    let mut cur = pos.clone();
    let mut pv_san = Vec::new();
    for pv_mv in &c.pv {
        pv_san.push(cur.move_to_san(*pv_mv));
        cur = cur.make_move(*pv_mv);
    }
    CandidateDto {
        mv: c.mv.into(),
        san: c.san.clone(),
        score_cp: c.score_cp,
        mate_in: c.mate_in,
        pv: c.pv.iter().map(|m| (*m).into()).collect(),
        pv_san,
        eval_after: EvalBreakdownDto::from(&c.eval_after),
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResultDto {
    pub best_move: Option<MoveDto>,
    pub candidates: Vec<CandidateDto>,
    pub depth_reached: u8,
    pub nodes: u64,
    pub qnodes: u64,
    pub tt_hits: u64,
    pub seed: u64,
    pub elapsed_ms: u64,
    pub static_eval: EvalBreakdownDto,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LevelMoveDecisionDto {
    pub mv: MoveDto,
    pub san: String,
    pub level_id: LevelId,
    pub best_score_cp: i32,
    pub chosen_score_cp: i32,
    pub eval_drop_cp: i32,
    pub candidates_considered: usize,
    pub depth_reached: u8,
    pub nodes: u64,
    pub seed: u64,
    pub eval_after: EvalBreakdownDto,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub from_book: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opening_name: Option<String>,
}

impl From<&LevelMoveDecision> for LevelMoveDecisionDto {
    fn from(d: &LevelMoveDecision) -> Self {
        LevelMoveDecisionDto {
            mv: d.mv.into(),
            san: d.san.clone(),
            level_id: d.level_id,
            best_score_cp: d.best_score_cp,
            chosen_score_cp: d.chosen_score_cp,
            eval_drop_cp: d.eval_drop_cp,
            candidates_considered: d.candidates_considered,
            depth_reached: d.depth_reached,
            nodes: d.nodes,
            seed: d.seed,
            eval_after: EvalBreakdownDto::from(&d.eval_after),
            from_book: d.from_book,
            opening_name: d.opening_name.clone(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedMoveDecisionDto {
    pub decision: LevelMoveDecisionDto,
    pub plan_state: PlanState,
    pub log_entry: chess_opponent::PlanLogEntry,
}

impl From<&PlannedMoveDecision> for PlannedMoveDecisionDto {
    fn from(p: &PlannedMoveDecision) -> Self {
        PlannedMoveDecisionDto {
            decision: LevelMoveDecisionDto::from(&p.decision),
            plan_state: p.plan_state.clone(),
            log_entry: p.log_entry.clone(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HintDecisionDto {
    pub mv: MoveDto,
    pub san: String,
    pub score_cp: i32,
    pub mate_in: Option<i16>,
    pub primary_reason: String,
    pub eval_after: EvalBreakdownDto,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptableReplyDto {
    pub mv: MoveDto,
    pub san: String,
    pub score_cp: i32,
    pub delta_from_best_cp: i32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Level2ChallengeDto {
    pub best_score_cp: i32,
    pub margin_cp: i32,
    pub acceptable_replies: Vec<AcceptableReplyDto>,
    pub seed: u64,
}

/// History-aware styled bot move (production path).
pub fn bot_move_history_styled(
    start_fen: &str,
    uci_moves: &[String],
    level_id: LevelId,
    seed: u64,
    style: chess_opponent::StyleId,
) -> Result<LevelMoveDecisionDto, String> {
    let pos = position_from_history(start_fen, uci_moves)?;
    let cfg = level_config(level_id);
    let decision = chess_opponent::choose_level_move_styled(&pos, &cfg, seed, style)
        .ok_or_else(|| "No legal moves available for opponent".to_string())?;
    Ok(LevelMoveDecisionDto::from(&decision))
}

/// History-aware styled planned bot move (production path).
pub fn bot_move_with_plan_history_styled(
    start_fen: &str,
    uci_moves: &[String],
    level_id: LevelId,
    plan_state: &PlanState,
    ply: u16,
    seed: u64,
    style: chess_opponent::StyleId,
) -> Result<PlannedMoveDecisionDto, String> {
    let pos = position_from_history(start_fen, uci_moves)?;
    let cfg = level_config(level_id);
    let planned =
        chess_opponent::choose_planned_move_styled(&pos, &cfg, plan_state, ply, seed, style)
            .ok_or_else(|| "No legal moves available for opponent".to_string())?;
    Ok(PlannedMoveDecisionDto::from(&planned))
}

/// Hint at TS parity budget (depth 4 / 20k nodes / margin 40).
pub fn compute_hint_dto_history(
    start_fen: &str,
    uci_moves: &[String],
    seed: u64,
) -> Result<HintDecisionDto, String> {
    let pos = position_from_history(start_fen, uci_moves)?;
    let before = evaluate(&pos);
    let res = search(
        &pos,
        SearchLimits {
            max_depth: 4,
            max_nodes: 20_000,
            tt_entries: 16_384,
            root_window_margin: Some(40),
        },
        seed,
    );
    let best = res
        .candidates
        .first()
        .ok_or_else(|| "No legal moves available".to_string())?;
    Ok(HintDecisionDto {
        mv: best.mv.into(),
        san: best.san.clone(),
        score_cp: best.score_cp,
        mate_in: best.mate_in,
        primary_reason: explain_dominant_term_delta(
            &pos,
            &before,
            &best.eval_after,
            best.mv,
            best.mate_in,
        ),
        eval_after: EvalBreakdownDto::from(&best.eval_after),
    })
}

/// Search DTO with optional root window margin (negative = none).
pub fn search_dto_history(
    start_fen: &str,
    uci_moves: &[String],
    max_depth: u8,
    max_nodes: u64,
    seed: u64,
    root_window_margin: Option<i32>,
) -> Result<SearchResultDto, String> {
    let pos = position_from_history(start_fen, uci_moves)?;
    let res = search(
        &pos,
        SearchLimits {
            max_depth,
            max_nodes,
            tt_entries: 32_768,
            root_window_margin,
        },
        seed,
    );
    Ok(SearchResultDto {
        best_move: res.best_move.map(|m| m.into()),
        candidates: res.candidates.iter().map(|c| candidate_dto(&pos, c)).collect(),
        depth_reached: res.depth_reached,
        nodes: res.nodes,
        qnodes: res.qnodes,
        tt_hits: res.tt_hits,
        seed: res.seed,
        elapsed_ms: 0,
        static_eval: EvalBreakdownDto::from(&res.static_eval),
    })
}

/// Look-Ahead Level 2 challenge (TS parity: depth 3 / 12k / margin 30+20).
pub fn level2_challenge_history(
    start_fen: &str,
    uci_moves: &[String],
    seed: u64,
) -> Result<Option<Level2ChallengeDto>, String> {
    let pos = position_from_history(start_fen, uci_moves)?;
    let res = search(
        &pos,
        SearchLimits {
            max_depth: 3,
            max_nodes: 12_000,
            tt_entries: 16_384,
            root_window_margin: Some(50),
        },
        seed,
    );
    let best = match res.candidates.first() {
        Some(b) => b,
        None => return Ok(None),
    };
    let acceptable = res
        .candidates
        .iter()
        .filter(|c| best.score_cp - c.score_cp <= 30)
        .map(|c| AcceptableReplyDto {
            mv: c.mv.into(),
            san: c.san.clone(),
            score_cp: c.score_cp,
            delta_from_best_cp: (best.score_cp - c.score_cp).max(0),
        })
        .collect();
    Ok(Some(Level2ChallengeDto {
        best_score_cp: best.score_cp,
        margin_cp: 30,
        acceptable_replies: acceptable,
        seed,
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
    pub fn bot_move_json(
        start_fen: &str,
        uci_moves_json: &str,
        level_id: &str,
        seed: u32,
        style_id: &str,
    ) -> Result<String, JsValue> {
        let uci_moves = parse_uci_list(uci_moves_json)?;
        let lvl = parse_level_id(level_id)?;
        let style = chess_opponent::StyleId::from_str_or_balanced(style_id);
        let decision = bot_move_history_styled(start_fen, &uci_moves, lvl, seed as u64, style)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&decision).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn bot_move_with_plan_json(
        start_fen: &str,
        uci_moves_json: &str,
        level_id: &str,
        plan_state_json: &str,
        ply: u16,
        seed: u32,
        style_id: &str,
    ) -> Result<String, JsValue> {
        let uci_moves = parse_uci_list(uci_moves_json)?;
        let lvl = parse_level_id(level_id)?;
        let plan_state: PlanState = serde_json::from_str(plan_state_json)
            .map_err(|e| JsValue::from_str(&format!("Invalid plan_state JSON: {e}")))?;
        let style = chess_opponent::StyleId::from_str_or_balanced(style_id);
        let planned = bot_move_with_plan_history_styled(
            start_fen,
            &uci_moves,
            lvl,
            &plan_state,
            ply,
            seed as u64,
            style,
        )
        .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&planned).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn lookahead_l2_json(
        start_fen: &str,
        uci_moves_json: &str,
        seed: u32,
    ) -> Result<String, JsValue> {
        let uci_moves = parse_uci_list(uci_moves_json)?;
        let challenge = level2_challenge_history(start_fen, &uci_moves, seed as u64)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&challenge).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn compute_hint_json(
        start_fen: &str,
        uci_moves_json: &str,
        seed: u32,
    ) -> Result<String, JsValue> {
        let uci_moves = parse_uci_list(uci_moves_json)?;
        let hint = compute_hint_dto_history(start_fen, &uci_moves, seed as u64)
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
        root_window_margin: i32,
    ) -> Result<String, JsValue> {
        let uci_moves = parse_uci_list(uci_moves_json)?;
        let margin = if root_window_margin < 0 {
            None
        } else {
            Some(root_window_margin)
        };
        let res = search_dto_history(
            start_fen,
            &uci_moves,
            max_depth,
            max_nodes as u64,
            seed as u64,
            margin,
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

    /// Exact tablebase probe: JSON `TablebaseResult` or `null` when the
    /// material is outside KQ/KR/KP/KBN/KBB/KB/KN-vs-K.
    #[wasm_bindgen]
    pub fn tablebase_json(fen: &str) -> Result<String, JsValue> {
        let res = tablebase_probe(fen).map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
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
    fn golden_parity_positions_legal_deterministic_honest() {
        // Golden set: start, tactical middlegame, endgame, mate-in-2,
        // promotion, castling, en passant. Criteria (documented in
        // REMEDIATION_PLAN.md): legal move, determinism, eval drop within
        // level cap, plan honesty fields consistent and <=75cp.
        let cases: &[(&str, &[&str])] = &[
            (START_FEN, &[]),
            ("r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP2BPPP/R1BQ1RK1 b - - 0 8", &[]),
            ("8/5k2/3p4/1p1Pp2p/pP2Pp1P/P4P1K/8/8 b - - 0 1", &[]),
            ("6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1", &[]),
            ("8/P7/8/8/8/8/k6K/8 w - - 0 1", &[]),
            ("r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1", &[]),
            (START_FEN, &["e2e4", "a7a6", "e4e5", "d7d5"]),
        ];
        for (fen, hist) in cases {
            let hist: Vec<String> = hist.iter().map(|s| s.to_string()).collect();
            let pos = position_from_history(fen, &hist).unwrap();
            let legal: Vec<String> = pos.legal_moves().iter().map(|m| m.uci()).collect();
            for style in [
                chess_opponent::StyleId::Balanced,
                chess_opponent::StyleId::Attacker,
                chess_opponent::StyleId::Positional,
                chess_opponent::StyleId::Endgame,
                chess_opponent::StyleId::Trickster,
            ] {
                let a = bot_move_history_styled(fen, &hist, LevelId::ClubIntermediate, 42, style).unwrap();
                let b = bot_move_history_styled(fen, &hist, LevelId::ClubIntermediate, 42, style).unwrap();
                assert_eq!(a.san, b.san);
                assert_eq!(a.chosen_score_cp, b.chosen_score_cp);
                let uci = format!(
                    "{}{}{}",
                    chess_core::Square(a.mv.from).to_algebraic(),
                    chess_core::Square(a.mv.to).to_algebraic(),
                    a.mv.promotion.clone().unwrap_or_default()
                );
                assert!(legal.contains(&uci), "{fen} style {style:?} illegal {uci}");
                assert!(a.eval_drop_cp <= 50, "club-intermediate cap exceeded");
            }
            let planned = bot_move_with_plan_history_styled(
                fen,
                &hist,
                LevelId::ClubIntermediate,
                &PlanState::default(),
                12,
                42,
                chess_opponent::StyleId::Attacker,
            )
            .unwrap();
            assert!(planned.log_entry.eval_given_up <= 75);
            assert_eq!(
                planned.log_entry.plan_changed_choice,
                planned.log_entry.mv_san != planned.log_entry.baseline_move
            );
            let search = search_dto_history(fen, &hist, 3, 15_000, 42, None).unwrap();
            assert!(!search.candidates.is_empty());
            assert!(search.candidates[0].score_cp >= search.candidates.last().unwrap().score_cp - 10_000);
        }
    }

    #[test]
    fn tablebase_probe_matches_ts_verified_dtm() {
        // KQvK dtm 9, verified against the former TypeScript solver.
        let res = tablebase_probe("8/8/8/4k3/8/3QK3/8/8 w - - 0 1")
            .unwrap()
            .expect("KQvK is a tablebase position");
        assert_eq!(res.dtm, Some(9));
        assert_eq!(res.best_san.as_deref(), Some("Qd7"));
        let json = serde_json::to_string(&res).unwrap();
        assert!(json.contains("\"wdl\":\"win\""), "{json}");
        assert!(json.contains("\"bestSan\":\"Qd7\""), "{json}");
        assert_eq!(tablebase_probe(START_FEN).unwrap(), None);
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
