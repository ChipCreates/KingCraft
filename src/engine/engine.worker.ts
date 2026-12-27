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

type WasmCallResult<T> =
  | { ok: true; value: T }
  | { ok: false; missing: boolean; error: string };

function tryWasm<T>(fn: (() => string) | undefined): WasmCallResult<T> {
  if (!fn) return { ok: false, missing: true, error: UNAVAILABLE };
  try {
    return { ok: true, value: JSON.parse(fn()) as T };
  } catch (err) {
    // WASM executed and rejected the request (e.g. invalid FEN or illegal UCI move);
    // do NOT misclassify this as engine unavailability.
    return {
      ok: false,
      missing: false,
      error: err instanceof Error ? err.message : String(err),
    };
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
  const fail = (runtime: EngineRuntimeKind = 'unavailable', error: string = UNAVAILABLE) => {
    const base = { id: req.id, runtime, error };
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
  const failFromCall = (res: { missing: boolean; error: string }) =>
    fail(res.missing ? 'unavailable' : 'wasm', res.error);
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
    const res = tryWasm<TablebaseResult | null>(
      wasm.tablebase_json ? () => wasm.tablebase_json!(req.fen) : undefined
    );
    if (res.ok) {
      return post({ id: req.id, type: 'tablebase', result: res.value, runtime: 'wasm' });
    }
    return failFromCall(res);
  }

  const [startFen, movesJson] = historyArgs(req);
  const seed = 'seed' in req ? req.seed >>> 0 : 0;

  if (req.type === 'bot-move') {
    const res = tryWasm<LevelMoveDecision>(
      wasm.bot_move_json
        ? () => wasm.bot_move_json!(startFen, movesJson, req.levelId, seed, req.styleId ?? 'balanced')
        : undefined
    );
    if (res.ok) return post({ id: req.id, type: 'bot-move', decision: res.value, runtime: 'wasm' });
    return failFromCall(res);
  } else if (req.type === 'bot-move-planned') {
    const res = tryWasm<PlannedMoveDecision>(
      wasm.bot_move_with_plan_json
        ? () =>
            wasm.bot_move_with_plan_json!(
              startFen,
              movesJson,
              req.levelId,
              JSON.stringify(req.planState),
              req.ply,
              seed,
              req.styleId ?? 'balanced'
            )
        : undefined
    );
    if (res.ok) return post({ id: req.id, type: 'bot-move-planned', planned: res.value, runtime: 'wasm' });
    return failFromCall(res);
  } else if (req.type === 'hint') {
    const res = tryWasm<HintDecision>(
      wasm.compute_hint_json ? () => wasm.compute_hint_json!(startFen, movesJson, seed) : undefined
    );
    if (res.ok) return post({ id: req.id, type: 'hint', hint: res.value, runtime: 'wasm' });
    return failFromCall(res);
  } else if (req.type === 'engine-move') {
    const started = performance.now();
    const res = tryWasm<SearchResult>(
      wasm.search_position_json
        ? () => wasm.search_position_json!(startFen, movesJson, req.maxDepth, req.maxNodes, seed, -1)
        : undefined
    );
    if (res.ok) {
      res.value.elapsedMs = Math.round(performance.now() - started);
      return post({ id: req.id, type: 'engine-move', result: res.value, runtime: 'wasm' });
    }
    return failFromCall(res);
  } else if (req.type === 'evaluate') {
    const res = tryWasm<SearchResult>(
      wasm.search_position_json
        ? () => wasm.search_position_json!(startFen, movesJson, 1, 1, 0, -1)
        : undefined
    );
    if (res.ok) {
      return post({ id: req.id, type: 'evaluate', evalBreakdown: res.value.staticEval, runtime: 'wasm' });
    }
    return failFromCall(res);
  } else if (req.type === 'lookahead-l2') {
    const res = tryWasm<Level2Challenge | null>(
      wasm.lookahead_l2_json ? () => wasm.lookahead_l2_json!(startFen, movesJson, seed) : undefined
    );
    if (res.ok) return post({ id: req.id, type: 'lookahead-l2', challenge: res.value, runtime: 'wasm' });
    return failFromCall(res);
  } else if (req.type === 'evaluate-player-move') {
    const res = tryWasm<{ played_san: string; best_san: string; drop_cp: number; solid: boolean } | null>(
      wasm.evaluate_player_move_json
        ? () => wasm.evaluate_player_move_json!(startFen, movesJson, req.playedMoveUci, seed)
        : undefined
    );
    if (res.ok) {
      return post({
        id: req.id,
        type: 'evaluate-player-move',
        runtime: 'wasm',
        evalResult: res.value
          ? {
              playedSan: res.value.played_san,
              bestSan: res.value.best_san,
              dropCp: res.value.drop_cp,
              solid: res.value.solid,
            }
          : null,
      });
    }
    return failFromCall(res);
  }
  return fail();
};
