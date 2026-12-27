import { gameStatus, toFen } from './core';
import { analyzeGame, GameReviewReport, ReviewNodeEvaluator } from './gameReview';
import {
  EvalBreakdown,
  HintDecision,
  LevelId,
  LevelMoveDecision,
  PlannedMoveDecision,
  PlanState,
  SearchResult,
  StyleId,
} from './types';
import { Level2Challenge } from './tutor';
import { ChessWasmModule, EngineRuntimeKind, loadWasmEngine, TablebaseResult } from './wasmBridge';

export interface PositionInput {
  /** Direct FEN fallback when no move history is supplied (e.g., Engine Lab / Tutor puzzles). */
  fen: string;
  /** Optional starting FEN + UCI move list to preserve full Zobrist threefold repetition history. */
  startFen?: string;
  uciMoves?: string[];
}

export interface PlayerMoveEvalResult {
  playedSan: string;
  bestSan: string;
  dropCp: number;
  solid: boolean;
}

export type WorkerRequest =
  | ({ id: number; type: 'bot-move'; levelId: LevelId; seed: number; styleId?: StyleId } & PositionInput)
  | ({
      id: number;
      type: 'bot-move-planned';
      styleId?: StyleId;
      levelId: LevelId;
      planState: PlanState;
      ply: number;
      seed: number;
    } & PositionInput)
  | ({ id: number; type: 'hint'; seed: number } & PositionInput)
  | ({
      id: number;
      type: 'engine-move';
      maxDepth: number;
      maxNodes: number;
      seed: number;
    } & PositionInput)
  | ({ id: number; type: 'lookahead-l2'; seed: number } & PositionInput)
  | ({
      id: number;
      type: 'evaluate-player-move';
      playedMoveUci: string;
      seed: number;
    } & PositionInput)
  | ({ id: number; type: 'evaluate' } & PositionInput)
  | { id: number; type: 'tablebase'; fen: string }
  | {
      id: number;
      type: 'review-game';
      startFen: string;
      uciMoves: string[];
      seed: number;
    };

export type WorkerResponse =
  | {
      id: number;
      type: 'bot-move';
      decision: LevelMoveDecision | null;
      runtime?: EngineRuntimeKind;
      error?: string;
    }
  | {
      id: number;
      type: 'bot-move-planned';
      styleId?: StyleId;
      planned: PlannedMoveDecision | null;
      runtime?: EngineRuntimeKind;
      error?: string;
    }
  | {
      id: number;
      type: 'hint';
      hint: HintDecision | null;
      runtime?: EngineRuntimeKind;
      error?: string;
    }
  | {
      id: number;
      type: 'engine-move';
      result: SearchResult | null;
      runtime?: EngineRuntimeKind;
      error?: string;
    }
  | {
      id: number;
      type: 'lookahead-l2';
      challenge: Level2Challenge | null;
      runtime?: EngineRuntimeKind;
      error?: string;
    }
  | {
      id: number;
      type: 'evaluate-player-move';
      evalResult: PlayerMoveEvalResult | null;
      runtime?: EngineRuntimeKind;
      error?: string;
    }
  | {
      id: number;
      type: 'evaluate';
      evalBreakdown: EvalBreakdown | null;
      runtime?: EngineRuntimeKind;
      error?: string;
    }
  | {
      id: number;
      type: 'tablebase';
      result: TablebaseResult | null;
      runtime?: EngineRuntimeKind;
      error?: string;
    }
  | {
      id: number;
      type: 'review-game';
      report: GameReviewReport | null;
      runtime?: EngineRuntimeKind;
      error?: string;
    };


// Rust/WASM is the only engine. If WASM is unavailable every operation
// fails explicitly with runtime 'unavailable'; there is no TS fallback.

function historyArgs(req: PositionInput): [string, string] {
  return [req.startFen ?? req.fen, JSON.stringify(req.uciMoves ?? [])];
}

function tryWasm<T>(fn: (() => string) | undefined): T | undefined {
  if (!fn) return undefined;
  try {
    return JSON.parse(fn()) as T;
  } catch {
    return undefined;
  }
}

function wasmReviewEvaluator(wasm: ChessWasmModule): ReviewNodeEvaluator | undefined {
  if (!wasm.search_position_json) return undefined;
  const searchJson = wasm.search_position_json;
  return (pos, _idx, maxDepth, maxNodes, seed) => {
    const st = gameStatus(pos);
    if (st.kind === 'Checkmate') {
      return { whiteCp: st.winner === 'w' ? 10_000 : -10_000, bestSan: '', bestUci: '' };
    }
    if (st.kind === 'Draw') return { whiteCp: 0, bestSan: '', bestUci: '' };
    const raw = searchJson(toFen(pos), '[]', maxDepth, maxNodes, seed >>> 0, 120);
    const res = JSON.parse(raw) as SearchResult;
    const best = res.candidates[0];
    const bestScoreCp = best?.scoreCp ?? res.staticEval.sideToMoveCp;
    const whiteCp = pos.sideToMove === 'w' ? bestScoreCp : -bestScoreCp;
    const bestUci = best
      ? `${'abcdefgh'[best.mv.from % 8]}${Math.floor(best.mv.from / 8) + 1}${'abcdefgh'[best.mv.to % 8]}${Math.floor(best.mv.to / 8) + 1}${best.mv.promotion ?? ''}`
      : '';
    return { whiteCp, bestSan: best?.san ?? '', bestUci };
  };
}

const UNAVAILABLE = 'Rust/WASM engine unavailable';

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  const wasm = await loadWasmEngine();
  const post = (res: WorkerResponse) => self.postMessage(res);
  const fail = () => {
    const base = { id: req.id, runtime: 'unavailable' as const, error: UNAVAILABLE };
    if (req.type === 'bot-move') post({ ...base, type: 'bot-move', decision: null });
    else if (req.type === 'bot-move-planned') post({ ...base, type: 'bot-move-planned', planned: null });
    else if (req.type === 'hint') post({ ...base, type: 'hint', hint: null });
    else if (req.type === 'engine-move') post({ ...base, type: 'engine-move', result: null });
    else if (req.type === 'lookahead-l2') post({ ...base, type: 'lookahead-l2', challenge: null });
    else if (req.type === 'evaluate') post({ ...base, type: 'evaluate', evalBreakdown: null });
    else if (req.type === 'tablebase') post({ ...base, type: 'tablebase', result: null });
    else if (req.type === 'review-game') post({ ...base, type: 'review-game', report: null });
    else post({ ...base, type: 'evaluate-player-move', evalResult: null });
  };
  if (!wasm) return fail();

  if (req.type === 'review-game') {
    const evaluator = wasmReviewEvaluator(wasm);
    if (!evaluator) return fail();
    try {
      const report = analyzeGame(req.startFen, req.uciMoves, req.seed, evaluator);
      post({ id: req.id, type: 'review-game', report, runtime: 'wasm',
        error: report ? undefined : 'Failed to parse game for review' });
    } catch (err) {
      post({ id: req.id, type: 'review-game', report: null, runtime: 'wasm',
        error: err instanceof Error ? err.message : 'Review failed' });
    }
    return;
  }

  if (req.type === 'tablebase') {
    // Exact tablebase probe (KQ/KR/KP/KBN/KBB vs K) in Rust; first probe
    // of a signature solves it in the worker, never on the main thread.
    const result = tryWasm<TablebaseResult | null>(() => wasm.tablebase_json!(req.fen));
    if (result !== undefined) {
      return post({ id: req.id, type: 'tablebase', result, runtime: 'wasm' });
    }
    return fail();
  }

  const [startFen, movesJson] = historyArgs(req);
  const seed = 'seed' in req ? req.seed >>> 0 : 0;

  if (req.type === 'bot-move') {
    const decision = tryWasm<LevelMoveDecision>(() =>
      wasm.bot_move_json!(startFen, movesJson, req.levelId, seed, req.styleId ?? 'balanced'));
    if (decision) return post({ id: req.id, type: 'bot-move', decision, runtime: 'wasm' });
  } else if (req.type === 'bot-move-planned') {
    const planned = tryWasm<PlannedMoveDecision>(() =>
      wasm.bot_move_with_plan_json!(startFen, movesJson, req.levelId,
        JSON.stringify(req.planState), req.ply, seed, req.styleId ?? 'balanced'));
    if (planned) return post({ id: req.id, type: 'bot-move-planned', planned, runtime: 'wasm' });
  } else if (req.type === 'hint') {
    const hint = tryWasm<HintDecision>(() => wasm.compute_hint_json!(startFen, movesJson, seed));
    if (hint) return post({ id: req.id, type: 'hint', hint, runtime: 'wasm' });
  } else if (req.type === 'engine-move') {
    const started = performance.now();
    const result = tryWasm<SearchResult>(() =>
      wasm.search_position_json!(startFen, movesJson, req.maxDepth, req.maxNodes, seed, -1));
    if (result) {
      result.elapsedMs = Math.round(performance.now() - started);
      return post({ id: req.id, type: 'engine-move', result, runtime: 'wasm' });
    }
  } else if (req.type === 'evaluate') {
    const result = tryWasm<SearchResult>(() =>
      wasm.search_position_json!(startFen, movesJson, 1, 1, 0, -1));
    if (result) return post({ id: req.id, type: 'evaluate', evalBreakdown: result.staticEval, runtime: 'wasm' });
  } else if (req.type === 'lookahead-l2') {
    const challenge = tryWasm<Level2Challenge | null>(() =>
      wasm.lookahead_l2_json!(startFen, movesJson, seed));
    if (challenge !== undefined) return post({ id: req.id, type: 'lookahead-l2', challenge, runtime: 'wasm' });
  } else if (req.type === 'evaluate-player-move') {
    const parsed = tryWasm<{ played_san: string; best_san: string; drop_cp: number; solid: boolean } | null>(() =>
      wasm.evaluate_player_move_json!(startFen, movesJson, req.playedMoveUci, seed));
    if (parsed !== undefined) {
      return post({ id: req.id, type: 'evaluate-player-move', runtime: 'wasm',
        evalResult: parsed ? { playedSan: parsed.played_san, bestSan: parsed.best_san,
          dropCp: parsed.drop_cp, solid: parsed.solid } : null });
    }
  }
  return fail();
};
