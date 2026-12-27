import evalRs from '../../crates/chess-engine/src/eval.rs?raw';
import searchRs from '../../crates/chess-engine/src/search.rs?raw';
import ttRs from '../../crates/chess-engine/src/tt.rs?raw';
import engineLibRs from '../../crates/chess-engine/src/lib.rs?raw';
import engineCargoToml from '../../crates/chess-engine/Cargo.toml?raw';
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
    id: 'opponent-levels-rs',
    path: 'crates/chess-opponent/src/levels.rs',
    crate: 'chess-opponent',
    phase: 'Phase 3',
    summary:
      'Calibrated beginner-to-casual levels (Novice ~600 through Steady ~1600) with bounded centipawn drop, tactical oversight modeling, and deterministic SplitMix64 seeded sampling.',
    content: opponentLevelsRs,
  },
  {
    id: 'opponent-lib-rs',
    path: 'crates/chess-opponent/src/lib.rs',
    crate: 'chess-opponent',
    phase: 'Phase 3',
    summary:
      'Public surface for chess-opponent levels, cleanly structured for Phase 5 plans and dual-run honesty logging.',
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
    phase: 'Phase 3',
    summary:
      'Single serializable front-end interface bridge exposing game snapshots, legal moves, level-calibrated bot replies, and separated-eval hints.',
    content: wasmLibRs,
  },
  {
    id: 'wasm-cargo',
    path: 'crates/chess-wasm/Cargo.toml',
    crate: 'chess-wasm',
    phase: 'Phase 3',
    summary: 'Front-end bridge manifest aggregating workspace crates cleanly.',
    content: wasmCargoToml,
  },
  {
    id: 'eval-rs',
    path: 'crates/chess-engine/src/eval.rs',
    crate: 'chess-engine',
    phase: 'Phase 2',
    summary:
      'Hand-written tapered evaluation with strictly separated centipawn terms (material, piece-square, mobility, pawn structure, king safety, file control) and board features.',
    content: evalRs,
  },
  {
    id: 'search-rs',
    path: 'crates/chess-engine/src/search.rs',
    crate: 'chess-engine',
    phase: 'Phase 2',
    summary:
      'Stateless iterative-deepening alpha-beta search with node/depth limits, quiescence search, deterministic SplitMix64 tie-breaking, and multi-candidate scoring.',
    content: searchRs,
  },
  {
    id: 'tt-rs',
    path: 'crates/chess-engine/src/tt.rs',
    crate: 'chess-engine',
    phase: 'Phase 2',
    summary:
      'Per-search fixed-size Zobrist transposition table with Exact/Lower/Upper bounds and ply-relative mate distance normalization.',
    content: ttRs,
  },
  {
    id: 'engine-lib-rs',
    path: 'crates/chess-engine/src/lib.rs',
    crate: 'chess-engine',
    phase: 'Phase 2',
    summary: 'Public API surface for chess-engine. No speculative UCI trait in v1.',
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
    phase: 'Phase 2',
    summary:
      'Perft runner (rules.md suite + --divide), FEN/PGN validator, deterministic self-play harness, and optional dev-time external --stockfish check.',
    content: cliMainRs,
  },
  {
    id: 'cli-cargo',
    path: 'crates/chess-cli/Cargo.toml',
    crate: 'chess-cli',
    phase: 'Phase 2',
    summary: 'CLI crate manifest depending on chess-core, chess-engine, and serde.',
    content: cliCargoToml,
  },
  {
    id: 'core-lib-rs',
    path: 'crates/chess-core/src/lib.rs',
    crate: 'chess-core',
    phase: 'Phase 1',
    summary:
      'FIDE Laws of Chess bitboard rules core with Zobrist hashing, legal move generation, FEN/SAN, perft, and game-end detection.',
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
    summary: 'Cargo workspace root declaring all 7 KingCraft crates under MIT license.',
    content: rootCargoToml,
  },
  {
    id: 'provenance-md',
    path: 'PROVENANCE.md',
    crate: 'workspace',
    phase: 'Phase 3',
    summary: 'Licensing & provenance log updated through Phase 3 deliverables.',
    content: provenanceMd,
  },
];
