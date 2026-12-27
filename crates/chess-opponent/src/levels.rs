//! Calibrated 7-tier opponent ladder (`Novice ~600` through `Master ~2100+`).
//!
//! - Uses offline curated opening book (`book.rs`) up to tier-appropriate `max_book_ply`.
//! - Uses bounded root window search (`root_window_margin`) for 3-5x speedup without losing
//!   centipawn accuracy on any plausible candidate move.
//! - 100% deterministic from `seed: u64`.

use chess_core::{Move, Position};
use chess_engine::{evaluate, search, CandidateMove, EvalBreakdown, SearchLimits, MATE_THRESHOLD};
use serde::{Deserialize, Serialize};

use crate::book::probe_opening_book;

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum LevelId {
    Novice,
    Casual,
    ClubBeginner,
    ClubIntermediate,
    Steady,
    Advanced,
    Master,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LevelConfig {
    pub id: LevelId,
    pub name: &'static str,
    pub estimated_elo: u16,
    pub description: &'static str,
    pub max_depth: u8,
    pub max_nodes: u64,
    pub max_eval_drop_cp: i32,
    pub temperature_cp: i32,
    pub tactical_oversight_pct: u8,
    pub always_play_mate_in_one: bool,
    pub max_book_ply: u16,
}

pub const LEVELS: &[LevelConfig] = &[
    LevelConfig {
        id: LevelId::Novice,
        name: "Novice",
        estimated_elo: 650,
        description: "Develops pieces and captures undefended material, but often overlooks multi-move tactics.",
        max_depth: 2,
        max_nodes: 2_500,
        max_eval_drop_cp: 240,
        temperature_cp: 110,
        tactical_oversight_pct: 40,
        always_play_mate_in_one: false,
        max_book_ply: 2,
    },
    LevelConfig {
        id: LevelId::Casual,
        name: "Casual",
        estimated_elo: 1000,
        description: "Spots immediate captures and mate-in-one, with occasional positional inaccuracies.",
        max_depth: 3,
        max_nodes: 6_000,
        max_eval_drop_cp: 150,
        temperature_cp: 70,
        tactical_oversight_pct: 22,
        always_play_mate_in_one: true,
        max_book_ply: 4,
    },
    LevelConfig {
        id: LevelId::ClubBeginner,
        name: "Club Beginner",
        estimated_elo: 1400,
        description: "Plays principled openings and guards against basic forks while leaving room for steady plans.",
        max_depth: 4,
        max_nodes: 15_000,
        max_eval_drop_cp: 95,
        temperature_cp: 45,
        tactical_oversight_pct: 10,
        always_play_mate_in_one: true,
        max_book_ply: 6,
    },
    LevelConfig {
        id: LevelId::ClubIntermediate,
        name: "Club Intermediate",
        estimated_elo: 1650,
        description: "Calculates short tactical sequences cleanly and punishes hanging pieces consistently.",
        max_depth: 5,
        max_nodes: 40_000,
        max_eval_drop_cp: 50,
        temperature_cp: 25,
        tactical_oversight_pct: 3,
        always_play_mate_in_one: true,
        max_book_ply: 8,
    },
    LevelConfig {
        id: LevelId::Steady,
        name: "Steady",
        estimated_elo: 1850,
        description: "Solid tournament play with classical opening theory, clean tactics, and reliable endgame technique.",
        max_depth: 6,
        max_nodes: 100_000,
        max_eval_drop_cp: 20,
        temperature_cp: 12,
        tactical_oversight_pct: 0,
        always_play_mate_in_one: true,
        max_book_ply: 10,
    },
    LevelConfig {
        id: LevelId::Advanced,
        name: "Advanced",
        estimated_elo: 2050,
        description: "Deep PVS + LMR calculation with sharp positional awareness, opening repertoire variety, and precise conversions.",
        max_depth: 8,
        max_nodes: 250_000,
        max_eval_drop_cp: 8,
        temperature_cp: 6,
        tactical_oversight_pct: 0,
        always_play_mate_in_one: true,
        max_book_ply: 12,
    },
    LevelConfig {
        id: LevelId::Master,
        name: "Master",
        estimated_elo: 2450,
        description: "Full-strength clean-room calculation with zero intentional eval drop, full opening book depth, and ruthless endgame mop-up.",
        max_depth: 10,
        max_nodes: 600_000,
        max_eval_drop_cp: 0,
        temperature_cp: 0,
        tactical_oversight_pct: 0,
        always_play_mate_in_one: true,
        max_book_ply: 14,
    },
];

/// Bot personality. Ported 2026-12-27 from TS `StyleId`/`styleBonusCp`
/// (src/engine/opponent.ts) so Rust is the single authoritative engine;
/// bonus values/formulas are equivalent (integer truncation vs TS float).
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum StyleId {
    #[default]
    Balanced,
    Attacker,
    Positional,
    Endgame,
    Trickster,
}

impl StyleId {
    pub fn from_str_or_balanced(s: &str) -> Self {
        match s {
            "attacker" => StyleId::Attacker,
            "positional" => StyleId::Positional,
            "endgame" => StyleId::Endgame,
            "trickster" => StyleId::Trickster,
            _ => StyleId::Balanced,
        }
    }
}

/// Style preference bonus in centipawns, applied within the level's eval-drop cap.
/// Equivalent to TS `styleBonusCp`.
pub fn style_bonus_cp(pos: &Position, cand: &CandidateMove, style: StyleId) -> i32 {
    if style == StyleId::Balanced {
        return 0;
    }
    let san = &cand.san;
    let terms = &cand.eval_after.terms;
    let sign = if pos.side_to_move == chess_core::Color::White { 1 } else { -1 };
    let clamp_term = |value: i32, pct: i32, cap: i32| -> i32 {
        (sign * value * pct / 100).clamp(0, cap)
    };
    match style {
        StyleId::Balanced => 0,
        StyleId::Attacker => {
            (if san.contains('+') { 28 } else { 0 })
                + (if san.contains('x') { 16 } else { 0 })
                + clamp_term(terms.king_safety, 15, 24)
        }
        StyleId::Positional => {
            clamp_term(terms.pawn_structure + terms.file_control, 12, 24)
                + (if san.contains('x') { -6 } else { 8 })
        }
        StyleId::Endgame => {
            (if san.contains('x') { 14 } else { 0 })
                + (if cand.mv.promotion.is_some() { 30 } else { 0 })
                + clamp_term(terms.pawn_structure, 10, 20)
        }
        StyleId::Trickster => {
            (if san.contains('+') { 20 } else { 0 })
                + (if san.contains('x') { 12 } else { 0 })
                + clamp_term(terms.mobility, 10, 20)
        }
    }
}

pub fn level_config(id: LevelId) -> LevelConfig {
    LEVELS
        .iter()
        .find(|l| l.id == id)
        .cloned()
        .expect("all LevelId variants exist in LEVELS")
}

/// Complete record of a level-selected move for UI playback and self-play calibration.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LevelMoveDecision {
    pub mv: Move,
    pub san: String,
    pub level_id: LevelId,
    pub best_score_cp: i32,
    pub chosen_score_cp: i32,
    pub eval_drop_cp: i32,
    pub candidates_considered: usize,
    pub depth_reached: u8,
    pub nodes: u64,
    pub seed: u64,
    pub eval_after: EvalBreakdown,
    #[serde(default)]
    pub from_book: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opening_name: Option<String>,
}

pub(crate) fn estimated_ply_from_position(pos: &Position) -> u16 {
    let base = pos.fullmove_number.saturating_sub(1).saturating_mul(2);
    if pos.side_to_move == chess_core::Color::White {
        base + 1
    } else {
        base + 2
    }
}

/// Runs the single deterministic level-budgeted search shared by baseline and planned move selection.
pub(crate) fn run_level_search(
    pos: &Position,
    level: &LevelConfig,
    seed: u64,
    root_window_margin: Option<i32>,
) -> chess_engine::SearchResult {
    let roll = splitmix64(seed ^ pos.hash.rotate_left(13)) % 100;
    let oversight = roll < level.tactical_oversight_pct as u64 && level.max_depth > 1;
    let effective_depth = if oversight {
        level.max_depth - 1
    } else {
        level.max_depth
    };
    let effective_nodes = if oversight {
        (level.max_nodes / 2).max(500)
    } else {
        level.max_nodes
    };
    let tt_entries = if level.max_nodes >= 200_000 { 65_536 } else { 32_768 };

    let margin = root_window_margin.or_else(|| {
        if level.max_eval_drop_cp == 0 {
            Some(0)
        } else {
            Some(level.max_eval_drop_cp + 40)
        }
    });

    let limits = SearchLimits {
        max_depth: effective_depth,
        max_nodes: effective_nodes,
        tt_entries,
        root_window_margin: margin,
    };

    search(pos, limits, seed)
}

/// Selects the baseline (no-plan) move from an already-computed `SearchResult`.
pub(crate) fn select_baseline_from_search(
    pos: &Position,
    level: &LevelConfig,
    seed: u64,
    result: &chess_engine::SearchResult,
) -> Option<LevelMoveDecision> {
    select_baseline_from_search_styled(pos, level, seed, result, StyleId::Balanced)
}

pub(crate) fn select_baseline_from_search_styled(
    pos: &Position,
    level: &LevelConfig,
    seed: u64,
    result: &chess_engine::SearchResult,
    style: StyleId,
) -> Option<LevelMoveDecision> {
    let best = result.candidates.first()?;

    if level.always_play_mate_in_one && best.mate_in == Some(1) {
        return Some(build_decision(level.id, best, best, 1, result));
    }

    let best_is_not_mated = best.score_cp > -MATE_THRESHOLD;
    let pool: Vec<&CandidateMove> = result
        .candidates
        .iter()
        .filter(|c| {
            let within_drop = (best.score_cp - c.score_cp) <= level.max_eval_drop_cp;
            let avoids_self_mate = !best_is_not_mated || c.score_cp > -MATE_THRESHOLD;
            within_drop && avoids_self_mate
        })
        .take(6)
        .collect();

    // Style bias re-ranks within the eval-drop-capped pool (TS parity).
    let mut styled: Vec<(&CandidateMove, i32)> = pool
        .iter()
        .map(|c| (*c, c.score_cp + style_bonus_cp(pos, c, style)))
        .collect();
    styled.sort_by(|a, b| b.1.cmp(&a.1));
    let styled_best_score = styled.first().map(|(_, sc)| *sc).unwrap_or(best.score_cp);
    let chosen = if styled.len() <= 1 || level.max_eval_drop_cp <= 0 {
        styled.first().map(|(c, _)| *c).unwrap_or(best)
    } else {
        pick_weighted_styled(&styled, styled_best_score, level.temperature_cp, seed, pos.hash)
    };

    Some(build_decision(level.id, best, chosen, pool.len(), result))
}

/// Deterministically chooses a legal move for the given level and seed.
pub fn choose_level_move(
    pos: &Position,
    level: &LevelConfig,
    seed: u64,
) -> Option<LevelMoveDecision> {
    choose_level_move_styled(pos, level, seed, StyleId::Balanced)
}

/// Styled variant: personality bias applied within the eval-drop cap.
pub fn choose_level_move_styled(
    pos: &Position,
    level: &LevelConfig,
    seed: u64,
    style: StyleId,
) -> Option<LevelMoveDecision> {
    let ply = estimated_ply_from_position(pos);
    if let Some(hit) = probe_opening_book(pos, ply, level.max_book_ply, seed) {
        let eval_after = evaluate(&pos.make_move(hit.mv));
        let bot_score = if pos.side_to_move == chess_core::Color::White {
            eval_after.white_cp
        } else {
            -eval_after.white_cp
        };
        return Some(LevelMoveDecision {
            mv: hit.mv,
            san: hit.san,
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
        });
    }

    let result = run_level_search(pos, level, seed, None);
    select_baseline_from_search_styled(pos, level, seed, &result, style)
}

fn build_decision(
    level_id: LevelId,
    best: &CandidateMove,
    chosen: &CandidateMove,
    candidates_considered: usize,
    result: &chess_engine::SearchResult,
) -> LevelMoveDecision {
    LevelMoveDecision {
        mv: chosen.mv,
        san: chosen.san.clone(),
        level_id,
        best_score_cp: best.score_cp,
        chosen_score_cp: chosen.score_cp,
        eval_drop_cp: (best.score_cp - chosen.score_cp).max(0),
        candidates_considered,
        depth_reached: result.depth_reached,
        nodes: result.nodes,
        seed: result.seed,
        eval_after: chosen.eval_after.clone(),
        from_book: false,
        opening_name: None,
    }
}

pub(crate) fn pick_weighted_candidate<'a>(
    pool: &[&'a CandidateMove],
    best_cp: i32,
    temperature_cp: i32,
    seed: u64,
    pos_hash: u64,
) -> &'a CandidateMove {
    let temp = temperature_cp.max(10) as u64;
    let mut weights: Vec<u64> = Vec::with_capacity(pool.len());
    let mut total: u64 = 0;

    for cand in pool {
        let drop = (best_cp - cand.score_cp).max(0) as u64;
        let scaled = (drop * 10) / temp;
        let denom = 100 + scaled * scaled;
        let w = (1_000_000 / denom).max(1);
        weights.push(w);
        total += w;
    }

    let draw = splitmix64(seed.wrapping_mul(0x517c_c1b7_2722_0a95) ^ pos_hash) % total;
    let mut acc = 0u64;
    for (cand, w) in pool.iter().zip(weights.iter()) {
        acc += *w;
        if draw < acc {
            return cand;
        }
    }
    pool[0]
}

pub(crate) fn pick_weighted_styled<'a>(
    pool: &[(&'a CandidateMove, i32)],
    best_cp: i32,
    temperature_cp: i32,
    seed: u64,
    pos_hash: u64,
) -> &'a CandidateMove {
    let temp = temperature_cp.max(10) as u64;
    let mut weights: Vec<u64> = Vec::with_capacity(pool.len());
    let mut total: u64 = 0;
    for (_, score) in pool {
        let drop = (best_cp - score).max(0) as u64;
        let scaled = (drop * 10) / temp;
        let denom = 100 + scaled * scaled;
        let w = (1_000_000 / denom).max(1);
        weights.push(w);
        total += w;
    }
    let draw = splitmix64(seed.wrapping_mul(0x517c_c1b7_2722_0a95) ^ pos_hash) % total;
    let mut acc = 0u64;
    for ((cand, _), w) in pool.iter().zip(weights.iter()) {
        acc += *w;
        if draw < acc {
            return cand;
        }
    }
    pool[0].0
}

pub(crate) const fn splitmix64(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9e37_79b9_7f4a_7c15);
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    x ^ (x >> 31)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn level_selection_is_deterministic_for_same_seed() {
        let pos = Position::start_position();
        let cfg = level_config(LevelId::ClubBeginner);
        let a = choose_level_move(&pos, &cfg, 99).unwrap();
        let b = choose_level_move(&pos, &cfg, 99).unwrap();
        assert_eq!(a, b);
    }

    #[test]
    fn casual_and_above_always_convert_back_rank_mate_in_one() {
        let pos = Position::from_fen("6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1").unwrap();
        for id in [
            LevelId::Casual,
            LevelId::ClubBeginner,
            LevelId::ClubIntermediate,
            LevelId::Steady,
            LevelId::Advanced,
            LevelId::Master,
        ] {
            let cfg = level_config(id);
            let decision = choose_level_move(&pos, &cfg, 123).unwrap();
            assert_eq!(decision.san, "Re8#");
            assert_eq!(decision.eval_drop_cp, 0);
        }
    }

    #[test]
    fn every_style_returns_legal_deterministic_move_within_cap() {
        let pos = Position::from_fen(
            "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4",
        )
        .unwrap();
        let legal: Vec<String> = pos.legal_moves().iter().map(|m| m.uci()).collect();
        for style in [
            StyleId::Balanced,
            StyleId::Attacker,
            StyleId::Positional,
            StyleId::Endgame,
            StyleId::Trickster,
        ] {
            let cfg = level_config(LevelId::ClubIntermediate);
            let a = choose_level_move_styled(&pos, &cfg, 7, style).unwrap();
            let b = choose_level_move_styled(&pos, &cfg, 7, style).unwrap();
            assert_eq!(a, b, "style {style:?} not deterministic");
            assert!(legal.contains(&a.mv.uci()), "style {style:?} illegal");
            assert!(a.eval_drop_cp <= cfg.max_eval_drop_cp);
        }
    }

    #[test]
    fn chosen_move_respects_max_eval_drop_cap() {
        let pos = Position::from_fen(
            "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4",
        )
        .unwrap();
        let cfg = level_config(LevelId::ClubIntermediate);
        let decision = choose_level_move(&pos, &cfg, 7).unwrap();
        assert!(decision.eval_drop_cp <= cfg.max_eval_drop_cp);
    }
}
