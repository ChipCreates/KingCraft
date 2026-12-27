import {
  gameStatus,
  movesEqual,
  parseFen,
  parseUciMove,
  positionFromMoveHistory,
  Position,
  toFen,
} from './core';
import { analyzeGame, GameReviewReport, ReviewNodeEvaluator } from './gameReview';
import {
  chooseLevelMove,
  StyleId,
  computeHint,
  getLevelConfig,
  HintDecision,
  LevelId,
  LevelMoveDecision,
} from './opponent';
import { choosePlannedMove, PlannedMoveDecision, PlanState } from './plans';
import { search, SearchResult } from './search';
import { computeLevel2Challenge, Level2Challenge } from './tutor';
import { ChessWasmModule, EngineRuntimeKind, loadWasmEngine } from './wasmBridge';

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
      type: 'review-game';
      report: GameReviewReport | null;
      runtime?: EngineRuntimeKind;
      error?: string;
    };

function resolvePosition(
  req: PositionInput
): { ok: true; position: Position } | { ok: false; error: string } {
  if (req.startFen && req.uciMoves && req.uciMoves.length > 0) {
    return positionFromMoveHistory(req.startFen, req.uciMoves);
  }
  return parseFen(req.fen);
}

// ---------------------------------------------------------------------------
// Rust/WASM is the single authoritative production engine (v0.3.0). Every
// operation below routes through chess-wasm when available and reports
// runtime 'wasm' only when Rust actually executed it; the TypeScript engine
// is fallback-only and reports 'typescript'.
// ---------------------------------------------------------------------------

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
    // Orchestration (status/classification) in TS; search computed by Rust.
    // Position FEN loses repetition history, acceptable for review evals and
    // identical to the former TS review which searched each node position.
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

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  const wasm = await loadWasmEngine();
  const post = (res: WorkerResponse) => self.postMessage(res);

  if (req.type === 'review-game') {
    const evaluator = wasm ? wasmReviewEvaluator(wasm) : undefined;
    try {
      const report = analyzeGame(req.startFen, req.uciMoves, req.seed, evaluator);
      post({
        id: req.id,
        type: 'review-game',
        report,
        runtime: evaluator ? 'wasm' : 'typescript',
        error: report ? undefined : 'Failed to parse game for review',
      });
    } catch (err) {
      post({
        id: req.id,
        type: 'review-game',
        report: null,
        runtime: evaluator ? 'wasm' : 'typescript',
        error: err instanceof Error ? err.message : 'Review failed',
      });
    }
    return;
  }

  const [startFen, movesJson] = historyArgs(req);
  const seed = req.seed >>> 0;

  // --- Rust/WASM production paths ---
  if (wasm) {
    if (req.type === 'bot-move' && wasm.bot_move_json) {
      const decision = tryWasm<LevelMoveDecision>(() =>
        wasm.bot_move_json!(startFen, movesJson, req.levelId, seed, req.styleId ?? 'balanced')
      );
      if (decision) return post({ id: req.id, type: 'bot-move', decision, runtime: 'wasm' });
    } else if (req.type === 'bot-move-planned' && wasm.bot_move_with_plan_json) {
      const planned = tryWasm<PlannedMoveDecision>(() =>
        wasm.bot_move_with_plan_json!(
          startFen, movesJson, req.levelId, JSON.stringify(req.planState),
          req.ply, seed, req.styleId ?? 'balanced'
        )
      );
      if (planned) {
        return post({ id: req.id, type: 'bot-move-planned', planned, runtime: 'wasm' });
      }
    } else if (req.type === 'hint' && wasm.compute_hint_json) {
      const hint = tryWasm<HintDecision>(() => wasm.compute_hint_json!(startFen, movesJson, seed));
      if (hint) return post({ id: req.id, type: 'hint', hint, runtime: 'wasm' });
    } else if (req.type === 'engine-move' && wasm.search_position_json) {
      const started = performance.now();
      const result = tryWasm<SearchResult>(() =>
        wasm.search_position_json!(startFen, movesJson, req.maxDepth, req.maxNodes, seed, -1)
      );
      if (result) {
        result.elapsedMs = Math.round(performance.now() - started);
        return post({ id: req.id, type: 'engine-move', result, runtime: 'wasm' });
      }
    } else if (req.type === 'lookahead-l2' && wasm.lookahead_l2_json) {
      const challenge = tryWasm<Level2Challenge | null>(() =>
        wasm.lookahead_l2_json!(startFen, movesJson, seed)
      );
      if (challenge !== undefined) {
        return post({ id: req.id, type: 'lookahead-l2', challenge, runtime: 'wasm' });
      }
    } else if (req.type === 'evaluate-player-move' && wasm.evaluate_player_move_json) {
      const parsed = tryWasm<{
        played_san: string; best_san: string; drop_cp: number; solid: boolean;
      } | null>(() =>
        wasm.evaluate_player_move_json!(startFen, movesJson, req.playedMoveUci, seed)
      );
      if (parsed !== undefined) {
        return post({
          id: req.id,
          type: 'evaluate-player-move',
          evalResult: parsed
            ? {
                playedSan: parsed.played_san,
                bestSan: parsed.best_san,
                dropCp: parsed.drop_cp,
                solid: parsed.solid,
              }
            : null,
          runtime: 'wasm',
        });
      }
    }
  }

  // --- TypeScript fallback (WASM unavailable or call failed) ---
  const runtime: EngineRuntimeKind = 'typescript';
  const parsed = resolvePosition(req);
  if (!parsed.ok) {
    const base = { id: req.id, runtime, error: parsed.error };
    if (req.type === 'bot-move') post({ ...base, type: 'bot-move', decision: null });
    else if (req.type === 'bot-move-planned') post({ ...base, type: 'bot-move-planned', planned: null });
    else if (req.type === 'hint') post({ ...base, type: 'hint', hint: null });
    else if (req.type === 'engine-move') post({ ...base, type: 'engine-move', result: null });
    else if (req.type === 'lookahead-l2') post({ ...base, type: 'lookahead-l2', challenge: null });
    else post({ ...base, type: 'evaluate-player-move', evalResult: null });
    return;
  }

  if (req.type === 'bot-move') {
    const decision = chooseLevelMove(
      parsed.position, getLevelConfig(req.levelId), req.seed, req.styleId ?? 'balanced'
    );
    post({ id: req.id, type: 'bot-move', decision, runtime });
  } else if (req.type === 'bot-move-planned') {
    const planned = choosePlannedMove(
      parsed.position, getLevelConfig(req.levelId), req.planState, req.ply, req.seed,
      req.styleId ?? 'balanced'
    );
    post({ id: req.id, type: 'bot-move-planned', planned, runtime });
  } else if (req.type === 'hint') {
    post({ id: req.id, type: 'hint', hint: computeHint(parsed.position, req.seed), runtime });
  } else if (req.type === 'engine-move') {
    const result = search(
      parsed.position,
      { maxDepth: req.maxDepth, maxNodes: req.maxNodes, ttEntries: 32_768 },
      req.seed
    );
    post({ id: req.id, type: 'engine-move', result, runtime });
  } else if (req.type === 'lookahead-l2') {
    post({
      id: req.id, type: 'lookahead-l2',
      challenge: computeLevel2Challenge(parsed.position, req.seed), runtime,
    });
  } else {
    const playedMv = parseUciMove(parsed.position, req.playedMoveUci);
    if (!playedMv) {
      post({
        id: req.id, type: 'evaluate-player-move', evalResult: null, runtime,
        error: `Illegal move '${req.playedMoveUci}'`,
      });
      return;
    }
    const check = search(
      parsed.position, { maxDepth: 2, maxNodes: 4_500, ttEntries: 8_192 }, req.seed
    );
    const best = check.candidates[0];
    const played = check.candidates.find((c) => movesEqual(c.mv, playedMv));
    post({
      id: req.id,
      type: 'evaluate-player-move',
      evalResult:
        best && played
          ? {
              playedSan: played.san,
              bestSan: best.san,
              dropCp: Math.max(0, best.scoreCp - played.scoreCp),
              solid: Math.max(0, best.scoreCp - played.scoreCp) <= 50,
            }
          : null,
      runtime,
    });
  }
};
