import { parseFen } from './core';
import {
  chooseLevelMove,
  computeHint,
  getLevelConfig,
  HintDecision,
  LevelId,
  LevelMoveDecision,
} from './opponent';

export type WorkerRequest =
  | { id: number; type: 'bot-move'; fen: string; levelId: LevelId; seed: number }
  | { id: number; type: 'hint'; fen: string; seed: number };

export type WorkerResponse =
  | { id: number; type: 'bot-move'; decision: LevelMoveDecision | null; error?: string }
  | { id: number; type: 'hint'; hint: HintDecision | null; error?: string };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  const parsed = parseFen(req.fen);
  if (!parsed.ok) {
    const errResp: WorkerResponse =
      req.type === 'bot-move'
        ? { id: req.id, type: 'bot-move', decision: null, error: parsed.error }
        : { id: req.id, type: 'hint', hint: null, error: parsed.error };
    self.postMessage(errResp);
    return;
  }

  if (req.type === 'bot-move') {
    const level = getLevelConfig(req.levelId);
    const decision = chooseLevelMove(parsed.position, level, req.seed);
    const resp: WorkerResponse = { id: req.id, type: 'bot-move', decision };
    self.postMessage(resp);
  } else {
    const hint = computeHint(parsed.position, req.seed);
    const resp: WorkerResponse = { id: req.id, type: 'hint', hint };
    self.postMessage(resp);
  }
};
