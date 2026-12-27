import {
  movesEqual,
  parseFen,
  parseUciMove,
  positionFromMoveHistory,
  Position,
} from './core';
import { analyzeGame, GameReviewReport } from './gameReview';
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
import {
  ChessWasmModule,
  EngineRuntimeKind,
  getActiveEngineRuntime,
  loadWasmEngine,
} from './wasmBridge';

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

/**
 * Attempts to fulfill `evaluate-player-move` via compiled `chess-wasm` if present.
 * Returns `undefined` when WASM isn't loaded or doesn't expose the method so TS runs cleanly.
 */
function tryWasmEvaluatePlayerMove(
  wasm: ChessWasmModule | null,
  req: Extract<WorkerRequest, { type: 'evaluate-player-move' }>
): PlayerMoveEvalResult | null | undefined {
  if (!wasm?.evaluate_player_move_json) return undefined;
  try {
    const startFen = req.startFen ?? req.fen;
    const movesJson = JSON.stringify(req.uciMoves ?? []);
    const raw = wasm.evaluate_player_move_json(startFen, movesJson, req.playedMoveUci, req.seed >>> 0);
    const parsed = JSON.parse(raw) as {
      played_san: string;
      best_san: string;
      drop_cp: number;
      solid: boolean;
    } | null;
    if (!parsed) return null;
    return {
      playedSan: parsed.played_san,
      bestSan: parsed.best_san,
      dropCp: parsed.drop_cp,
      solid: parsed.solid,
    };
  } catch {
    return undefined;
  }
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  const wasm = await loadWasmEngine();
  const runtime = getActiveEngineRuntime();

  if (req.type === 'review-game') {
    const report = analyzeGame(req.startFen, req.uciMoves, req.seed);
    self.postMessage({
      id: req.id,
      type: 'review-game',
      report,
      runtime,
      error: report ? undefined : 'Failed to parse game for review',
    } satisfies WorkerResponse);
    return;
  }

  const parsed = resolvePosition(req);

  if (!parsed.ok) {
    if (req.type === 'bot-move') {
      self.postMessage({
        id: req.id,
        type: 'bot-move',
        decision: null,
        runtime,
        error: parsed.error,
      } satisfies WorkerResponse);
    } else if (req.type === 'bot-move-planned') {
      self.postMessage({
        id: req.id,
        type: 'bot-move-planned',
        planned: null,
        runtime,
        error: parsed.error,
      } satisfies WorkerResponse);
    } else if (req.type === 'hint') {
      self.postMessage({
        id: req.id,
        type: 'hint',
        hint: null,
        runtime,
        error: parsed.error,
      } satisfies WorkerResponse);
    } else if (req.type === 'engine-move') {
      self.postMessage({
        id: req.id,
        type: 'engine-move',
        result: null,
        runtime,
        error: parsed.error,
      } satisfies WorkerResponse);
    } else if (req.type === 'lookahead-l2') {
      self.postMessage({
        id: req.id,
        type: 'lookahead-l2',
        challenge: null,
        runtime,
        error: parsed.error,
      } satisfies WorkerResponse);
    } else {
      self.postMessage({
        id: req.id,
        type: 'evaluate-player-move',
        evalResult: null,
        runtime,
        error: parsed.error,
      } satisfies WorkerResponse);
    }
    return;
  }

  if (req.type === 'bot-move') {
    const level = getLevelConfig(req.levelId);
    const decision = chooseLevelMove(parsed.position, level, req.seed, req.styleId ?? 'balanced');
    self.postMessage({ id: req.id, type: 'bot-move', decision, runtime } satisfies WorkerResponse);
  } else if (req.type === 'bot-move-planned') {
    const level = getLevelConfig(req.levelId);
    const planned = choosePlannedMove(parsed.position, level, req.planState, req.ply, req.seed, req.styleId ?? 'balanced');
    self.postMessage({
      id: req.id,
      type: 'bot-move-planned',
      planned,
      runtime,
    } satisfies WorkerResponse);
  } else if (req.type === 'hint') {
    const hint = computeHint(parsed.position, req.seed);
    self.postMessage({ id: req.id, type: 'hint', hint, runtime } satisfies WorkerResponse);
  } else if (req.type === 'engine-move') {
    const result = search(
      parsed.position,
      { maxDepth: req.maxDepth, maxNodes: req.maxNodes, ttEntries: 32_768 },
      req.seed
    );
    self.postMessage({ id: req.id, type: 'engine-move', result, runtime } satisfies WorkerResponse);
  } else if (req.type === 'lookahead-l2') {
    const challenge = computeLevel2Challenge(parsed.position, req.seed);
    self.postMessage({
      id: req.id,
      type: 'lookahead-l2',
      challenge,
      runtime,
    } satisfies WorkerResponse);
  } else {
    const wasmResult = tryWasmEvaluatePlayerMove(wasm, req);
    if (wasmResult !== undefined) {
      self.postMessage({
        id: req.id,
        type: 'evaluate-player-move',
        evalResult: wasmResult,
        runtime,
      } satisfies WorkerResponse);
      return;
    }

    const playedMv = parseUciMove(parsed.position, req.playedMoveUci);
    if (!playedMv) {
      self.postMessage({
        id: req.id,
        type: 'evaluate-player-move',
        evalResult: null,
        runtime,
        error: `Illegal move '${req.playedMoveUci}'`,
      } satisfies WorkerResponse);
      return;
    }
    const check = search(
      parsed.position,
      { maxDepth: 2, maxNodes: 4_500, ttEntries: 8_192 },
      req.seed
    );
    const best = check.candidates[0];
    const played = check.candidates.find((c) => movesEqual(c.mv, playedMv));
    if (!best || !played) {
      self.postMessage({
        id: req.id,
        type: 'evaluate-player-move',
        evalResult: null,
        runtime,
      } satisfies WorkerResponse);
      return;
    }
    const dropCp = Math.max(0, best.scoreCp - played.scoreCp);
    self.postMessage({
      id: req.id,
      type: 'evaluate-player-move',
      evalResult: {
        playedSan: played.san,
        bestSan: best.san,
        dropCp,
        solid: dropCp <= 50,
      },
      runtime,
    } satisfies WorkerResponse);
  }
};
