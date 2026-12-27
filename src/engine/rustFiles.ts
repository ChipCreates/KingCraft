import tutorSchemaRs from '../../crates/chess-tutor/src/schema.rs?raw';
import tutorLookaheadRs from '../../crates/chess-tutor/src/lookahead.rs?raw';
import tutorLibRs from '../../crates/chess-tutor/src/lib.rs?raw';
import tutorCargoToml from '../../crates/chess-tutor/Cargo.toml?raw';
import storeReviewRs from '../../crates/chess-store/src/review.rs?raw';
import storeConfidenceRs from '../../crates/chess-store/src/confidence.rs?raw';
import storePlanReviewRs from '../../crates/chess-store/src/plan_review.rs?raw';
import storeLibRs from '../../crates/chess-store/src/lib.rs?raw';
import storeCargoToml from '../../crates/chess-store/Cargo.toml?raw';
import curriculumV2Json from '../../lessons/curriculum-v2.json?raw';
import evalRs from '../../crates/chess-engine/src/eval.rs?raw';
import searchRs from '../../crates/chess-engine/src/search.rs?raw';
import ttRs from '../../crates/chess-engine/src/tt.rs?raw';
import engineLibRs from '../../crates/chess-engine/src/lib.rs?raw';
import engineCargoToml from '../../crates/chess-engine/Cargo.toml?raw';
import opponentPlansRs from '../../crates/chess-opponent/src/plans.rs?raw';
import opponentLevelsRs from '../../crates/chess-opponent/src/levels.rs?raw';
import opponentLibRs from '../../crates/chess-opponent/src/lib.rs?raw';
import opponentCargoToml from '../../crates/chess-opponent/Cargo.toml?raw';
import wasmLibRs from '../../crates/chess-wasm/src/lib.rs?raw';
import wasmCargoToml from '../../crates/chess-wasm/Cargo.toml?raw';
import cliMainRs from '../../crates/chess-cli/src/main.rs?raw';
import cliCargoToml from '../../crates/chess-cli/Cargo.toml?raw';
import coreLibRs from '../../crates/chess-core/src/lib.rs?raw';
import coreCargoToml from '../../crates/chess-core/Cargo.toml?raw';
import rootCargoToml from '../../Cargo.toml?raw';
import provenanceMd from '../../PROVENANCE.md?raw';

export interface WorkspaceFile {
  id: string;
  path: string;
  crate:
    | 'chess-tutor'
    | 'chess-store'
    | 'lessons'
    | 'chess-opponent'
    | 'chess-wasm'
    | 'chess-engine'
    | 'chess-cli'
    | 'chess-core'
    | 'workspace';
  summary: string;
  content: string;
  phase: string;
}

export const WORKSPACE_FILES: WorkspaceFile[] = [
  {
    id: 'tutor-schema-rs',
    path: 'crates/chess-tutor/src/schema.rs',
    crate: 'chess-tutor',
    phase: 'Phase 4',
    summary:
      'Lesson Schema v1 (root branch array, player/opponent roles, unlisted legal move handling logged separately from scripted refutations).',
    content: tutorSchemaRs,
  },
  {
    id: 'tutor-lookahead-rs',
    path: 'crates/chess-tutor/src/lookahead.rs',
    crate: 'chess-tutor',
    phase: 'Phase 4',
    summary:
      'Look-Ahead Level 1 (all legal captures from chess-core) and Level 2 (chess-engine alone, level2MarginCp = 30, fixed node limit & seed).',
    content: tutorLookaheadRs,
  },
  {
    id: 'tutor-lib-rs',
    path: 'crates/chess-tutor/src/lib.rs',
    crate: 'chess-tutor',
    phase: 'Phase 4',
    summary:
      'Curriculum loader, untrusted JSON size guard, and lesson auditor flagging unlisted close winning moves.',
    content: tutorLibRs,
  },
  {
    id: 'tutor-cargo',
    path: 'crates/chess-tutor/Cargo.toml',
    crate: 'chess-tutor',
    phase: 'Phase 4',
    summary: 'Depends strictly on chess-core and chess-engine (never chess-opponent).',
    content: tutorCargoToml,
  },
  {
    id: 'opponent-plans-rs',
    path: 'crates/chess-opponent/src/plans.rs',
    crate: 'chess-opponent',
    phase: 'Phase 5',
    summary:
      'Confessed opponent plans (open-file, attack-king, push-passed-pawn), separate target field, 8-ply hold cooldown, abandon rules, and dual-run honesty log (maxPlanEvalSacrificeCp = 75).',
    content: opponentPlansRs,
  },
  {
    id: 'store-plan-review-rs',
    path: 'crates/chess-store/src/plan_review.rs',
    crate: 'chess-store',
    phase: 'Phase 5',
    summary:
      'Companion plan honesty log saved beside each game PGN and over-time plan-recognition accuracy tracking.',
    content: storePlanReviewRs,
  },
  {
    id: 'store-review-rs',
    path: 'crates/chess-store/src/review.rs',
    crate: 'chess-store',
    phase: 'Phase 4',
    summary: 'Spaced review schedule (1, 3, 7, 21 days; resets to Day 1 on a miss).',
    content: storeReviewRs,
  },
  {
    id: 'store-confidence-rs',
    path: 'crates/chess-store/src/confidence.rs',
    crate: 'chess-store',
    phase: 'Phase 5',
    summary:
      'Confidence ratings for tutor and live-game decisions (calibration counts strictly firstAttempt == true).',
    content: storeConfidenceRs,
  },
  {
    id: 'store-lib-rs',
    path: 'crates/chess-store/src/lib.rs',
    crate: 'chess-store',
    phase: 'Phase 5',
    summary: 'Offline versioned ProfileStore with companion game plan archive, recognition stats, and 2 MB import cap.',
    content: storeLibRs,
  },
  {
    id: 'store-cargo',
    path: 'crates/chess-store/Cargo.toml',
    crate: 'chess-store',
    phase: 'Phase 4',
    summary: 'Depends strictly on chess-core, serde, and serde_json.',
    content: storeCargoToml,
  },
  {
    id: 'curriculum-v2-json',
    path: 'lessons/curriculum-v2.json',
    crate: 'lessons',
    phase: 'Phase E',
    summary:
      'Thirty-two original plain-language CC BY-SA 4.0 lessons (8 per stage: Basics, Openings, Middlegame, Endgames) audited against chess-engine.',
    content: curriculumV2Json,
  },
  {
    id: 'opponent-levels-rs',
    path: 'crates/chess-opponent/src/levels.rs',
    crate: 'chess-opponent',
    phase: 'Phase 3',
    summary:
      'Calibrated beginner-to-casual levels (Novice ~600 through Steady ~1600) with bounded centipawn drop and deterministic SplitMix64 sampling.',
    content: opponentLevelsRs,
  },
  {
    id: 'opponent-lib-rs',
    path: 'crates/chess-opponent/src/lib.rs',
    crate: 'chess-opponent',
    phase: 'Phase 5',
    summary: 'Public surface for chess-opponent calibrated levels and Phase 5 confessed plans.',
    content: opponentLibRs,
  },
  {
    id: 'opponent-cargo',
    path: 'crates/chess-opponent/Cargo.toml',
    crate: 'chess-opponent',
    phase: 'Phase 3',
    summary: 'Depends strictly downward on chess-core and chess-engine.',
    content: opponentCargoToml,
  },
  {
    id: 'wasm-lib-rs',
    path: 'crates/chess-wasm/src/lib.rs',
    crate: 'chess-wasm',
    phase: 'Phase 5',
    summary: 'Single serializable front-end interface bridge including bot_move_with_plan.',
    content: wasmLibRs,
  },
  {
    id: 'wasm-cargo',
    path: 'crates/chess-wasm/Cargo.toml',
    crate: 'chess-wasm',
    phase: 'Phase 3',
    summary: 'Front-end bridge manifest.',
    content: wasmCargoToml,
  },
  {
    id: 'eval-rs',
    path: 'crates/chess-engine/src/eval.rs',
    crate: 'chess-engine',
    phase: 'Phase 2',
    summary: 'Hand-written tapered evaluation with strictly separated centipawn terms.',
    content: evalRs,
  },
  {
    id: 'search-rs',
    path: 'crates/chess-engine/src/search.rs',
    crate: 'chess-engine',
    phase: 'Phase 2',
    summary: 'Stateless iterative-deepening alpha-beta search, TT, quiescence, seeded tie-breaking.',
    content: searchRs,
  },
  {
    id: 'tt-rs',
    path: 'crates/chess-engine/src/tt.rs',
    crate: 'chess-engine',
    phase: 'Phase 2',
    summary: 'Per-search fixed-size Zobrist transposition table.',
    content: ttRs,
  },
  {
    id: 'engine-lib-rs',
    path: 'crates/chess-engine/src/lib.rs',
    crate: 'chess-engine',
    phase: 'Phase 2',
    summary: 'Public API surface for chess-engine.',
    content: engineLibRs,
  },
  {
    id: 'engine-cargo',
    path: 'crates/chess-engine/Cargo.toml',
    crate: 'chess-engine',
    phase: 'Phase 2',
    summary: 'Crate manifest depending strictly downward on chess-core and serde.',
    content: engineCargoToml,
  },
  {
    id: 'cli-main-rs',
    path: 'crates/chess-cli/src/main.rs',
    crate: 'chess-cli',
    phase: 'Phase 5',
    summary:
      'Perft runner, FEN/PGN validator, self-play, plan-self-play honesty audit, dev-only --stockfish check, and check-lessons auditor.',
    content: cliMainRs,
  },
  {
    id: 'cli-cargo',
    path: 'crates/chess-cli/Cargo.toml',
    crate: 'chess-cli',
    phase: 'Phase 5',
    summary: 'CLI crate manifest depending on chess-core, chess-engine, chess-opponent, chess-tutor, and serde.',
    content: cliCargoToml,
  },
  {
    id: 'core-lib-rs',
    path: 'crates/chess-core/src/lib.rs',
    crate: 'chess-core',
    phase: 'Phase 1',
    summary: 'FIDE Laws of Chess bitboard rules core.',
    content: coreLibRs,
  },
  {
    id: 'core-cargo',
    path: 'crates/chess-core/Cargo.toml',
    crate: 'chess-core',
    phase: 'Phase 1',
    summary: 'Zero internal workspace dependencies.',
    content: coreCargoToml,
  },
  {
    id: 'root-cargo',
    path: 'Cargo.toml',
    crate: 'workspace',
    phase: 'Phase 1',
    summary: 'Cargo workspace root declaring all 7 KingCraft crates.',
    content: rootCargoToml,
  },
  {
    id: 'provenance-md',
    path: 'PROVENANCE.md',
    crate: 'workspace',
    phase: 'Phase 5',
    summary: 'Licensing & provenance log updated through Phase 5.',
    content: provenanceMd,
  },
];
