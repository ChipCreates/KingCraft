import { parseFen } from './core';
import {
  chooseLevelMove,
  computeHint,
  getLevelConfig,
  HintDecision,
  LevelId,
  LevelMoveDecision,
} from './opponent';
import { choosePlannedMove, PlannedMoveDecision, PlanState } from './plans';
import { search, SearchResult } from './search';
import { computeLevel2Challenge, Level2Challenge } from './tutor';

export type WorkerRequest =
  | { id: number; type: 'bot-move'; fen: string; levelId: LevelId; seed: number }
  | {
      id: number;
      type: 'bot-move-planned';
      fen: string;
      levelId: LevelId;
      planState: PlanState;
      ply: number;
      seed: number;
    }
  | { id: number; type: 'hint'; fen: string; seed: number }
  | { id: number; type: 'engine-move'; fen: string; maxDepth: number; maxNodes: number; seed: number }
  | { id: number; type: 'lookahead-l2'; fen: string; seed: number };

export type WorkerResponse =
  | { id: number; type: 'bot-move'; decision: LevelMoveDecision | null; error?: string }
  | { id: number; type: 'bot-move-planned'; planned: PlannedMoveDecision | null; error?: string }
  | { id: number; type: 'hint'; hint: HintDecision | null; error?: string }
  | { id: number; type: 'engine-move'; result: SearchResult | null; error?: string }
  | { id: number; type: 'lookahead-l2'; challenge: Level2Challenge | null; error?: string };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  const parsed = parseFen(req.fen);
  if (!parsed.ok) {
    if (req.type === 'bot-move') {
      self.postMessage({ id: req.id, type: 'bot-move', decision: null, error: parsed.error } satisfies WorkerResponse);
    } else if (req.type === 'bot-move-planned') {
      self.postMessage({ id: req.id, type: 'bot-move-planned', planned: null, error: parsed.error } satisfies WorkerResponse);
    } else if (req.type === 'hint') {
      self.postMessage({ id: req.id, type: 'hint', hint: null, error: parsed.error } satisfies WorkerResponse);
    } else if (req.type === 'engine-move') {
      self.postMessage({ id: req.id, type: 'engine-move', result: null, error: parsed.error } satisfies WorkerResponse);
    } else {
      self.postMessage({ id: req.id, type: 'lookahead-l2', challenge: null, error: parsed.error } satisfies WorkerResponse);
    }
    return;
  }

  if (req.type === 'bot-move') {
    const level = getLevelConfig(req.levelId);
    const decision = chooseLevelMove(parsed.position, level, req.seed);
    self.postMessage({ id: req.id, type: 'bot-move', decision } satisfies WorkerResponse);
  } else if (req.type === 'bot-move-planned') {
    const level = getLevelConfig(req.levelId);
    const planned = choosePlannedMove(parsed.position, level, req.planState, req.ply, req.seed);
    self.postMessage({ id: req.id, type: 'bot-move-planned', planned } satisfies WorkerResponse);
  } else if (req.type === 'hint') {
    const hint = computeHint(parsed.position, req.seed);
    self.postMessage({ id: req.id, type: 'hint', hint } satisfies WorkerResponse);
  } else if (req.type === 'engine-move') {
    const result = search(
      parsed.position,
      { maxDepth: req.maxDepth, maxNodes: req.maxNodes, ttEntries: 16_384 },
      req.seed
    );
    self.postMessage({ id: req.id, type: 'engine-move', result } satisfies WorkerResponse);
  } else {
    const challenge = computeLevel2Challenge(parsed.position, req.seed);
    self.postMessage({ id: req.id, type: 'lookahead-l2', challenge } satisfies WorkerResponse);
  }
};
