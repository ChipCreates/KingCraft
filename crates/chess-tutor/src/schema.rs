//! Lesson Schema v1 (`INTEGRATION_ADDENDUM.md` §2).
//!
//! - `root` is an array of branch nodes.
//! - Player nodes use `"role": "player"` with `"correct": true | false`.
//! - Opponent reply nodes use `"role": "opponent"` (no `correct` field).
//! - Unlisted legal moves keep the board at the current position, do not advance
//!   the lesson, offer a retry/hint, and are logged separately from scripted refutations.

use chess_core::{Move, Position};
use serde::{Deserialize, Serialize};

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LessonStage {
    Basics,
    Openings,
    Middlegame,
    Endgames,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "role", rename_all = "lowercase")]
pub enum BranchNode {
    Player {
        #[serde(rename = "move")]
        mv: String,
        correct: bool,
        feedback: String,
        #[serde(default)]
        children: Vec<BranchNode>,
    },
    Opponent {
        #[serde(rename = "move")]
        mv: String,
        feedback: String,
        #[serde(default)]
        children: Vec<BranchNode>,
    },
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExpectedResult {
    Win,
    Draw,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lesson {
    pub id: String,
    pub version: u32,
    pub stage: LessonStage,
    pub title: String,
    pub idea: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected_result: Option<ExpectedResult>,
    pub example_fen: String,
    pub example_moves: Vec<String>,
    pub example_note: String,
    pub fen: String,
    pub play_out_fen: String,
    pub hints: Vec<String>,
    pub source: String,
    pub license: String,
    pub root: Vec<BranchNode>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LessonPack {
    pub pack_id: String,
    pub pack_version: u32,
    pub license: String,
    pub lessons: Vec<Lesson>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum AttemptOutcome {
    /// Player chose a `correct: true` move and an opponent reply followed (lesson continues).
    CorrectAdvance {
        player_san: String,
        feedback: String,
        opponent_reply_san: Option<String>,
        opponent_feedback: Option<String>,
    },
    /// Player chose a `correct: true` move that reaches the end of the lesson branch.
    LessonComplete {
        player_san: String,
        feedback: String,
    },
    /// Player chose a scripted `correct: false` branch node (refutation).
    ScriptedRefutation {
        player_san: String,
        feedback: String,
    },
    /// Legal chess move not listed in the lesson branch: board stays put, does not advance,
    /// logged separately from scripted refutations.
    UnlistedLegalMove {
        player_san: String,
        suggested_hint: Option<String>,
    },
    /// Move is not legal in the current board position.
    IllegalMove {
        attempted: String,
    },
}

/// Interactive lesson runner state machine operating over Lesson Schema v1.
#[derive(Clone, Debug)]
pub struct LessonSession {
    pub lesson: Lesson,
    pub position: Position,
    pub move_path: Vec<String>,
    pub hints_used: u8,
    pub attempts_at_current_node: u32,
    pub scripted_refutations_log: Vec<String>,
    pub unlisted_moves_log: Vec<String>,
    pub completed: bool,
    active_nodes: Vec<BranchNode>,
}

impl LessonSession {
    pub fn start(lesson: Lesson) -> Result<Self, String> {
        let position = Position::from_fen(&lesson.fen).map_err(|e| e.to_string())?;
        let active_nodes = lesson.root.clone();
        Ok(Self {
            lesson,
            position,
            move_path: Vec::new(),
            hints_used: 0,
            attempts_at_current_node: 0,
            scripted_refutations_log: Vec::new(),
            unlisted_moves_log: Vec::new(),
            completed: false,
            active_nodes,
        })
    }

    pub fn is_first_attempt(&self) -> bool {
        self.attempts_at_current_node == 0
    }

    pub fn request_hint(&mut self) -> Option<&str> {
        let idx = (self.hints_used as usize).min(self.lesson.hints.len().saturating_sub(1));
        if self.lesson.hints.is_empty() {
            return None;
        }
        if (self.hints_used as usize) < self.lesson.hints.len() {
            self.hints_used += 1;
        }
        self.lesson.hints.get(idx).map(|s| s.as_str())
    }

    pub fn submit_move(&mut self, mv: Move) -> AttemptOutcome {
        let legal = self.position.legal_moves();
        if !legal.contains(&mv) {
            return AttemptOutcome::IllegalMove {
                attempted: mv.uci(),
            };
        }

        let san = self.position.move_to_san(mv);
        let clean_san = strip_san_suffix(&san);
        self.attempts_at_current_node += 1;

        // Clone so the loop can mutate self.active_nodes on advance/complete.
        let active_nodes = self.active_nodes.clone();
        for node in &active_nodes {
            if let BranchNode::Player {
                mv: node_san,
                correct,
                feedback,
                children,
            } = node
            {
                if strip_san_suffix(node_san) == clean_san {
                    if !*correct {
                        self.scripted_refutations_log.push(san.clone());
                        return AttemptOutcome::ScriptedRefutation {
                            player_san: san,
                            feedback: feedback.clone(),
                        };
                    }

                    // Correct player move: advance board & move_path.
                    self.position = self.position.make_move(mv);
                    self.move_path.push(san.clone());
                    self.attempts_at_current_node = 0;

                    if let Some(BranchNode::Opponent {
                        mv: opp_san,
                        feedback: opp_fb,
                        children: opp_children,
                    }) = children.first()
                    {
                        if let Ok(opp_mv) = self.position.parse_san(opp_san) {
                            let canonical_opp = self.position.move_to_san(opp_mv);
                            self.position = self.position.make_move(opp_mv);
                            self.move_path.push(canonical_opp.clone());
                            self.active_nodes = opp_children.clone();

                            if self.active_nodes.is_empty() {
                                self.completed = true;
                                return AttemptOutcome::LessonComplete {
                                    player_san: san,
                                    feedback: feedback.clone(),
                                };
                            }

                            return AttemptOutcome::CorrectAdvance {
                                player_san: san,
                                feedback: feedback.clone(),
                                opponent_reply_san: Some(canonical_opp),
                                opponent_feedback: Some(opp_fb.clone()),
                            };
                        }
                    }

                    if children.is_empty() {
                        self.completed = true;
                        self.active_nodes.clear();
                        return AttemptOutcome::LessonComplete {
                            player_san: san,
                            feedback: feedback.clone(),
                        };
                    }

                    self.active_nodes = children.clone();
                    return AttemptOutcome::CorrectAdvance {
                        player_san: san,
                        feedback: feedback.clone(),
                        opponent_reply_san: None,
                        opponent_feedback: None,
                    };
                }
            }
        }

        // Unlisted legal move: keep board at current position, do NOT advance, log separately.
        self.unlisted_moves_log.push(san.clone());
        let suggested_hint = self
            .lesson
            .hints
            .get((self.hints_used as usize).min(self.lesson.hints.len().saturating_sub(1)))
            .cloned();

        AttemptOutcome::UnlistedLegalMove {
            player_san: san,
            suggested_hint,
        }
    }
}

pub fn strip_san_suffix(san: &str) -> &str {
    san.trim_end_matches(|c| matches!(c, '+' | '#' | '!' | '?'))
}
