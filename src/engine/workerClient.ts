import {
  movesEqual,
  parseFen,
  parseUciMove,
  positionFromMoveHistory,
  Position,
} from './core';
import type {
  PlayerMoveEvalResult,
  PositionInput,
  WorkerRequest,
  WorkerResponse,
} from './engine.worker';
import { analyzeGame, GameReviewReport } from './gameReview';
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
import type { EngineRuntimeKind } from './wasmBridge';
import type { StyleId } from './opponent';

type PendingEntry = {
  expectedType: WorkerResponse['type'];
  resolve: (res: WorkerResponse | null) => void;
};

/** Distinct engine-operation outcomes; failure is never overloaded as null
 * in diagnostics, even though callers still receive null on failure. */
export type EngineOutcome =
  | 'success'
  | 'invalid-request'
  | 'timeout'
  | 'cancellation'
  | 'worker-failure'
  | 'unavailable';

const WORKER_TIMEOUT_MS = 30_000;

class EngineWorkerClient {
  private worker: Worker | null = null;
  private workerInitAttempted = false;
  private nextReqId = 1;
  private pending = new Map<number, PendingEntry>();
  private runtime: EngineRuntimeKind = 'typescript';
  private lastOutcome: EngineOutcome = 'success';
  private lastOperation = '';

  public getLastOutcome(): { outcome: EngineOutcome; operation: string; runtime: EngineRuntimeKind } {
    return { outcome: this.lastOutcome, operation: this.lastOperation, runtime: this.runtime };
  }

  private resetWorker(failed: Worker): void {
    try { failed.terminate(); } catch { /* already dead */ }
    if (this.worker === failed) this.worker = null;
    this.workerInitAttempted = false;
  }

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    if (this.workerInitAttempted) return null;
    this.workerInitAttempted = true;

    if (typeof Worker === 'undefined') return null;

    try {
      const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.addEventListener('message', (ev: MessageEvent<WorkerResponse>) => {
        const data = ev.data;
        if (data.runtime) this.runtime = data.runtime;
        const entry = this.pending.get(data.id);
        if (!entry) return;
        if (entry.expectedType !== data.type) return;
        this.pending.delete(data.id);
        entry.resolve(data);
      });
      worker.addEventListener('error', () => {
        // Worker failure is distinct from a null chess result: record it,
        // resolve in-flight requests, and reset so the next request
        // recreates a fresh worker instead of reusing the failed one.
        this.lastOutcome = 'worker-failure';
        for (const [, entry] of this.pending) {
          entry.resolve(null);
        }
        this.pending.clear();
        this.resetWorker(worker);
      });
      this.worker = worker;
      return worker;
    } catch {
      return null;
    }
  }

  /** Cancel all in-flight engine work now; next request uses a fresh worker. */
  public cancelAll(): void {
    if (!this.worker && this.pending.size === 0) return;
    this.lastOutcome = 'cancellation';
    const entries = [...this.pending.values()];
    this.pending.clear();
    if (this.worker) this.resetWorker(this.worker);
    for (const entry of entries) entry.resolve(null);
  }

  public getRuntime(): EngineRuntimeKind {
    return this.runtime;
  }

  private send<TRes extends WorkerResponse>(
    buildRequest: (id: number) => WorkerRequest,
    expectedType: TRes['type'],
    signal?: AbortSignal
  ): Promise<TRes | null> {
    this.lastOperation = expectedType;
    if (signal?.aborted) {
      this.lastOutcome = 'cancellation';
      return Promise.resolve(null);
    }

    const worker = this.ensureWorker();
    if (!worker) {
      this.runtime = 'typescript';
      this.lastOutcome = 'unavailable';
      return Promise.resolve(null);
    }

    const id = this.nextReqId++;
    const req = buildRequest(id);

    return new Promise<TRes | null>((resolve) => {
      const timeout = window.setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        this.lastOutcome = 'timeout';
        this.resetWorker(worker);
        resolve(null);
      }, WORKER_TIMEOUT_MS);
      const onAbort = () => {
        // Cooperative cancellation, hard form: SharedArrayBuffer needs
        // COOP/COEP headers GitHub Pages cannot set, and a synchronous
        // WASM search cannot observe a posted cancel message. Terminating
        // the worker is the only prompt stop; the next request recreates
        // a fresh worker. All pending requests resolve null (the worker
        // is serial, so queued work dies with it) and no stale response
        // can be applied because the worker is gone.
        window.clearTimeout(timeout);
        this.lastOutcome = 'cancellation';
        const entries = [...this.pending.values()];
        this.pending.clear();
        this.resetWorker(worker);
        for (const entry of entries) entry.resolve(null);
        resolve(null);
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this.pending.set(id, {
        expectedType,
        resolve: (res) => {
          window.clearTimeout(timeout);
          if (signal) signal.removeEventListener('abort', onAbort);
          if (res) {
            this.lastOutcome = (res as { error?: string }).error
              ? 'invalid-request'
              : 'success';
            // Per-operation runtime: implementation that actually executed it.
            if (res.runtime) this.runtime = res.runtime;
          }
          resolve((res as TRes | null) ?? null);
        },
      });

      worker.postMessage(req);
    });
  }

  private resolvePositionSync(input: PositionInput): Position | null {
    const parsed =
      input.startFen && input.uciMoves && input.uciMoves.length > 0
        ? positionFromMoveHistory(input.startFen, input.uciMoves)
        : parseFen(input.fen);
    return parsed.ok ? parsed.position : null;
  }

  public async requestBotMove(
    params: PositionInput & { levelId: LevelId; seed: number; styleId?: StyleId },
    signal?: AbortSignal
  ): Promise<LevelMoveDecision | null> {
    if (signal?.aborted) return null;
    const worker = this.ensureWorker();
    if (!worker) {
      this.runtime = 'typescript';
      const pos = this.resolvePositionSync(params);
      if (!pos) return null;
      return chooseLevelMove(pos, getLevelConfig(params.levelId), params.seed, params.styleId ?? 'balanced');
    }
    const res = await this.send<Extract<WorkerResponse, { type: 'bot-move' }>>(
      (id) => ({ id, type: 'bot-move', ...params }),
      'bot-move',
      signal
    );
    return res?.decision ?? null;
  }

  public async requestBotMovePlanned(
    params: PositionInput & {
      levelId: LevelId;
      styleId?: StyleId;
      planState: PlanState;
      ply: number;
      seed: number;
    },
    signal?: AbortSignal
  ): Promise<PlannedMoveDecision | null> {
    if (signal?.aborted) return null;
    const worker = this.ensureWorker();
    if (!worker) {
      this.runtime = 'typescript';
      const pos = this.resolvePositionSync(params);
      if (!pos) return null;
      return choosePlannedMove(
        pos,
        getLevelConfig(params.levelId),
        params.planState,
        params.ply,
        params.seed,
        params.styleId ?? 'balanced'
      );
    }
    const res = await this.send<Extract<WorkerResponse, { type: 'bot-move-planned' }>>(
      (id) => ({ id, type: 'bot-move-planned', ...params }),
      'bot-move-planned',
      signal
    );
    return res?.planned ?? null;
  }

  public async requestHint(
    params: PositionInput & { seed: number },
    signal?: AbortSignal
  ): Promise<HintDecision | null> {
    if (signal?.aborted) return null;
    const worker = this.ensureWorker();
    if (!worker) {
      this.runtime = 'typescript';
      const pos = this.resolvePositionSync(params);
      if (!pos) return null;
      return computeHint(pos, params.seed);
    }
    const res = await this.send<Extract<WorkerResponse, { type: 'hint' }>>(
      (id) => ({ id, type: 'hint', ...params }),
      'hint',
      signal
    );
    return res?.hint ?? null;
  }

  public async requestEngineMove(
    params: PositionInput & { maxDepth: number; maxNodes: number; seed: number },
    signal?: AbortSignal
  ): Promise<SearchResult | null> {
    if (signal?.aborted) return null;
    const worker = this.ensureWorker();
    if (!worker) {
      this.runtime = 'typescript';
      const pos = this.resolvePositionSync(params);
      if (!pos) return null;
      return search(
        pos,
        { maxDepth: params.maxDepth, maxNodes: params.maxNodes, ttEntries: 32_768 },
        params.seed
      );
    }
    const res = await this.send<Extract<WorkerResponse, { type: 'engine-move' }>>(
      (id) => ({ id, type: 'engine-move', ...params }),
      'engine-move',
      signal
    );
    return res?.result ?? null;
  }

  public async requestLevel2Challenge(
    params: PositionInput & { seed: number },
    signal?: AbortSignal
  ): Promise<Level2Challenge | null> {
    if (signal?.aborted) return null;
    const worker = this.ensureWorker();
    if (!worker) {
      this.runtime = 'typescript';
      const pos = this.resolvePositionSync(params);
      if (!pos) return null;
      return computeLevel2Challenge(pos, params.seed);
    }
    const res = await this.send<Extract<WorkerResponse, { type: 'lookahead-l2' }>>(
      (id) => ({ id, type: 'lookahead-l2', ...params }),
      'lookahead-l2',
      signal
    );
    return res?.challenge ?? null;
  }

  public async requestPlayerMoveEval(
    params: PositionInput & { playedMoveUci: string; seed: number },
    signal?: AbortSignal
  ): Promise<PlayerMoveEvalResult | null> {
    if (signal?.aborted) return null;
    const worker = this.ensureWorker();
    if (!worker) {
      this.runtime = 'typescript';
      const pos = this.resolvePositionSync(params);
      if (!pos) return null;
      const playedMv = parseUciMove(pos, params.playedMoveUci);
      if (!playedMv) return null;
      const check = search(pos, { maxDepth: 2, maxNodes: 4_500, ttEntries: 8_192 }, params.seed);
      const best = check.candidates[0];
      const played = check.candidates.find((c) => movesEqual(c.mv, playedMv));
      if (!best || !played) return null;
      const dropCp = Math.max(0, best.scoreCp - played.scoreCp);
      return {
        playedSan: played.san,
        bestSan: best.san,
        dropCp,
        solid: dropCp <= 50,
      };
    }
    const res = await this.send<Extract<WorkerResponse, { type: 'evaluate-player-move' }>>(
      (id) => ({ id, type: 'evaluate-player-move', ...params }),
      'evaluate-player-move',
      signal
    );
    return res?.evalResult ?? null;
  }

  public async requestGameReview(
    params: { startFen: string; uciMoves: string[]; seed: number },
    signal?: AbortSignal
  ): Promise<GameReviewReport | null> {
    if (signal?.aborted) return null;
    const worker = this.ensureWorker();
    if (!worker) {
      this.runtime = 'typescript';
      return analyzeGame(params.startFen, params.uciMoves, params.seed);
    }
    const res = await this.send<Extract<WorkerResponse, { type: 'review-game' }>>(
      (id) => ({ id, type: 'review-game', ...params }),
      'review-game',
      signal
    );
    return res?.report ?? null;
  }
}

export const engineWorkerClient = new EngineWorkerClient();
