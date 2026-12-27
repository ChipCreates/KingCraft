/**
 * `chess-wasm` runtime bridge for the KingCraft Web Worker.
 *
 * Uses Vite's `import.meta.glob` so:
 * - When `npm run build:wasm` has populated `src/wasm-pkg/chess_wasm.js`, the Worker
 *   automatically initializes and executes the compiled Rust bitboard WASM binary.
 * - Rust/WASM is the single authoritative production engine; there is NO TypeScript
 *   engine fallback. When `src/wasm-pkg` is not built or WASM cannot initialize,
 *   the Worker fails explicitly and reports runtime `'unavailable'`.
 */

export interface ChessWasmModule {
  default: () => Promise<unknown>;
  list_levels_json?: () => string;
  bot_move_json?: (
    startFen: string,
    uciMovesJson: string,
    levelId: string,
    seed: number,
    styleId: string
  ) => string;
  bot_move_with_plan_json?: (
    startFen: string,
    uciMovesJson: string,
    levelId: string,
    planStateJson: string,
    ply: number,
    seed: number,
    styleId: string
  ) => string;
  lookahead_l2_json?: (startFen: string, uciMovesJson: string, seed: number) => string;
  compute_hint_json?: (startFen: string, uciMovesJson: string, seed: number) => string;
  search_position_json?: (
    startFen: string,
    uciMovesJson: string,
    maxDepth: number,
    maxNodes: number,
    seed: number,
    rootWindowMargin: number
  ) => string;
  store_statement_json?: (op: string, payloadJson: string) => string;
  tablebase_json?: (fen: string) => string;
  evaluate_player_move_json?: (
    startFen: string,
    uciMovesJson: string,
    playedMoveUci: string,
    seed: number
  ) => string;
}

/**
 * Exact tablebase probe result from Rust `chess-engine` (KQ/KR/KP/KBN/KBB
 * vs K, KB/KN/KvK draws), computed in the worker via `tablebase_json`.
 */
export interface TablebaseResult {
  wdl: 'win' | 'draw' | 'loss';
  dtm: number | null; // plies to mate under optimal play
  bestSan: string | null;
  bestUci?: string | null;
  signature: string;
}

export type EngineRuntimeKind = 'wasm' | 'unavailable';

// Vite statically replaces `import.meta.glob(...)` at build time (leaving no
// runtime `import.meta` reference in IIFE worker bundles); the try/catch lets
// non-Vite Node/tsx test scripts import this module cleanly.
const wasmLoaders: Record<string, () => Promise<ChessWasmModule>> = (() => {
  try {
    return import.meta.glob('../wasm-pkg/chess_wasm.js') as Record<
      string,
      () => Promise<ChessWasmModule>
    >;
  } catch {
    return {};
  }
})();

let cachedModule: ChessWasmModule | null = null;
let initPromise: Promise<ChessWasmModule | null> | null = null;
let activeRuntime: EngineRuntimeKind = 'unavailable';

export function getActiveEngineRuntime(): EngineRuntimeKind {
  return activeRuntime;
}

export async function loadWasmEngine(): Promise<ChessWasmModule | null> {
  if (cachedModule) return cachedModule;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (typeof WebAssembly === 'undefined') {
      activeRuntime = 'unavailable';
      return null;
    }

    const loader = Object.values(wasmLoaders)[0];
    if (!loader) {
      activeRuntime = 'unavailable';
      return null;
    }

    try {
      const mod = await loader();
      if (typeof mod.default === 'function') {
        await mod.default();
      }
      cachedModule = mod;
      activeRuntime = 'wasm';
      return mod;
    } catch {
      activeRuntime = 'unavailable';
      return null;
    }
  })();

  return initPromise;
}
