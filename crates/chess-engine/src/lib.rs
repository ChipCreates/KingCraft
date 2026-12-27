//! `chess-engine`: Stateless search and hand-written separated evaluation for KingCraft.
//!
//! Architecture contract:
//! - Depends only on `chess-core` (and `serde` for serializable outputs).
//! - Stateless entry point: `search(&Position, SearchLimits, seed) -> SearchResult`.
//! - Hand-written evaluation whose terms remain strictly separated (`EvalTerms`),
//!   so `chess-tutor` and `chess-opponent` report only reasons the engine actually used.
//! - Zero external network calls, zero GPL dependencies, no speculative UCI trait in v1.

pub mod eval;
pub mod search;
pub mod tablebase;
pub mod tablebase_extra;
pub mod tt;

pub use eval::{evaluate, EvalBreakdown, EvalTerms, PositionFeatures, PIECE_VALUES};
pub use search::{search, CandidateMove, SearchLimits, SearchResult, MATE_SCORE, MATE_THRESHOLD};
pub use tablebase::{probe_tablebase, TablebaseResult, TablebaseWdl};
pub use tablebase_extra::{probe_tablebase_extra, tablebase_extra_stats, TablebaseExtraStats};
pub use tt::{Bound, TranspositionTable};
