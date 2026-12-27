//! Look-Ahead Levels 1 & 2 (`INTEGRATION_ADDENDUM.md` §3).
//!
//! - **Level 1 (Name opponent captures):** Generated directly from `chess-core`
//!   after the player's move (all legal capturing moves for the opponent).
//! - **Level 2 (Predict the reply):** Uses `chess-engine` alone (never `chess-opponent`)
//!   with a fixed node limit and seed. Acceptable reply set = every legal reply within
//!   `LEVEL2_MARGIN_CP = 30` of the engine's best move. Accept any player guess in that
//!   set, and play a move from that same set.

use chess_core::{Move, Position, Square};
use chess_engine::{search, SearchLimits};
use serde::{Deserialize, Serialize};

pub const LEVEL2_MARGIN_CP: i32 = 30;
pub const LEVEL2_MAX_DEPTH: u8 = 3;
pub const LEVEL2_MAX_NODES: u64 = 12_000;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpponentCapture {
    pub mv: Move,
    pub san: String,
    pub target_square: Square,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Level1Grade {
    pub exact_match: bool,
    pub expected_targets: Vec<Square>,
    pub missed_targets: Vec<Square>,
    pub extra_guesses: Vec<Square>,
    pub all_captures: Vec<OpponentCapture>,
}

/// Level 1: Generates all legal capturing moves for the side to move (opponent) directly from `chess-core`.
pub fn level1_opponent_captures(pos_after_player_move: &Position) -> Vec<OpponentCapture> {
    pos_after_player_move
        .legal_moves()
        .into_iter()
        .filter(|m| m.is_capture)
        .map(|mv| OpponentCapture {
            mv,
            san: pos_after_player_move.move_to_san(mv),
            target_square: mv.to,
        })
        .collect()
}

/// Grades the player's selected target squares against all legal opponent capture target squares.
pub fn grade_level1_captures(
    pos_after_player_move: &Position,
    guessed_targets: &[Square],
) -> Level1Grade {
    let all_captures = level1_opponent_captures(pos_after_player_move);
    let mut expected_targets: Vec<Square> = all_captures.iter().map(|c| c.target_square).collect();
    expected_targets.sort();
    expected_targets.dedup();

    let mut guessed: Vec<Square> = guessed_targets.to_vec();
    guessed.sort();
    guessed.dedup();

    let missed_targets: Vec<Square> = expected_targets
        .iter()
        .copied()
        .filter(|sq| !guessed.contains(sq))
        .collect();
    let extra_guesses: Vec<Square> = guessed
        .iter()
        .copied()
        .filter(|sq| !expected_targets.contains(sq))
        .collect();

    Level1Grade {
        exact_match: missed_targets.is_empty() && extra_guesses.is_empty(),
        expected_targets,
        missed_targets,
        extra_guesses,
        all_captures,
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AcceptableReply {
    pub mv: Move,
    pub san: String,
    pub score_cp: i32,
    pub delta_from_best_cp: i32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Level2Challenge {
    pub best_score_cp: i32,
    pub margin_cp: i32,
    pub acceptable_replies: Vec<AcceptableReply>,
    pub seed: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Level2Grade {
    pub accepted: bool,
    pub guessed_san: String,
    /// Move played on the board — guaranteed to belong to `acceptable_replies`.
    pub reply_to_play: AcceptableReply,
    pub acceptable_replies: Vec<AcceptableReply>,
}

/// Level 2: Computes the acceptable opponent reply set using `chess-engine` alone
/// (fixed node limit + seed, every legal reply within `LEVEL2_MARGIN_CP = 30` of best).
pub fn level2_acceptable_replies(
    pos_after_player_move: &Position,
    seed: u64,
) -> Option<Level2Challenge> {
    let limits = SearchLimits {
        max_depth: LEVEL2_MAX_DEPTH,
        max_nodes: LEVEL2_MAX_NODES,
        tt_entries: 16_384,
        root_window_margin: Some(LEVEL2_MARGIN_CP + 20),
    };
    let result = search(pos_after_player_move, limits, seed);
    let best = result.candidates.first()?;
    let best_score = best.score_cp;

    let acceptable_replies: Vec<AcceptableReply> = result
        .candidates
        .iter()
        .filter(|c| best_score - c.score_cp <= LEVEL2_MARGIN_CP)
        .map(|c| AcceptableReply {
            mv: c.mv,
            san: c.san.clone(),
            score_cp: c.score_cp,
            delta_from_best_cp: (best_score - c.score_cp).max(0),
        })
        .collect();

    Some(Level2Challenge {
        best_score_cp: best_score,
        margin_cp: LEVEL2_MARGIN_CP,
        acceptable_replies,
        seed,
    })
}

/// Accepts any player guess inside `acceptable_replies`, and chooses a move from that
/// same set to play on the board (echoing the player's predicted reply if accepted).
pub fn grade_level2_guess(challenge: &Level2Challenge, guessed_move: Move, guessed_san: String) -> Level2Grade {
    if let Some(matched) = challenge
        .acceptable_replies
        .iter()
        .find(|r| r.mv == guessed_move)
    {
        return Level2Grade {
            accepted: true,
            guessed_san,
            reply_to_play: matched.clone(),
            acceptable_replies: challenge.acceptable_replies.clone(),
        };
    }

    Level2Grade {
        accepted: false,
        guessed_san,
        reply_to_play: challenge.acceptable_replies[0].clone(),
        acceptable_replies: challenge.acceptable_replies.clone(),
    }
}
