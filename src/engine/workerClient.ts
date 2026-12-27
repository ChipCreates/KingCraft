import type {
  PlayerMoveEvalResult,
  PositionInput,
  WorkerRequest,
  WorkerResponse,
} from './engine.worker';
import { GameReviewReport } from './gameReview';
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
import type { EngineRuntimeKind, TablebaseResult } from './wasmBridge';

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
  private runtime: EngineRuntimeKind = 'unavailable';
  private unavailable = false;
  private listeners = new Set<() => void>();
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
        if (data.runtime) {
          this.runtime = data.runtime;
          const was = this.unavailable;
          this.unavailable = data.runtime === 'unavailable';
          if (was !== this.unavailable) this.notify();
        }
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

  /** True after an operation reported the Rust/WASM engine unavailable. */
  public isUnavailable(): boolean {
    return this.unavailable;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }

  private markUnavailable(): void {
    this.runtime = 'unavailable';
    this.lastOutcome = 'unavailable';
    if (!this.unavailable) {
      this.unavailable = true;
      this.notify();
    }
  }

  /** Reset worker state and probe the engine again (UI retry). */
  public async retryEngine(): Promise<boolean> {
    if (this.worker) this.resetWorker(this.worker);
    this.workerInitAttempted = false;
    const ev = await this.requestEvaluate({
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    });
    return ev !== null;
  }

  public async requestEvaluate(
    params: PositionInput,
    signal?: AbortSignal
  ): Promise<EvalBreakdown | null> {
    if (signal?.aborted) return null;
    if (!this.ensureWorker()) {
      this.markUnavailable();
      return null;
    }
    const res = await this.send<Extract<WorkerResponse, { type: 'evaluate' }>>(
      (id) => ({ id, type: 'evaluate', ...params }),
      'evaluate',
      signal
    );
    return res?.evalBreakdown ?? null;
  }

  private send<TRes extends WorkerResponse>(
    buildRequest: (id: number) => WorkerRequest,
    expectedType: TRes['type'],
    signal?: AbortSignal,
    timeoutMs: number = WORKER_TIMEOUT_MS
  ): Promise<TRes | null> {
    this.lastOperation = expectedType;
    if (signal?.aborted) {
      this.lastOutcome = 'cancellation';
      return Promise.resolve(null);
    }

    const worker = this.ensureWorker();
    if (!worker) {
      this.markUnavailable();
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
      }, timeoutMs);
      const onAbort = () => {
        // Hard cancellation via worker termination and recreation (not
        // cooperative in-search cancellation): SharedArrayBuffer requires
        // COOP/COEP headers GitHub Pages cannot set, and a synchronous WASM
        // search cannot observe a posted cancel message mid-search.
        // Terminating the worker stops execution promptly; the next request
        // spawns a fresh worker. All pending requests resolve null and no
        // stale response can be applied because the terminated worker is gone.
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

  public async requestBotMove(
    params: PositionInput & { levelId: LevelId; seed: number; styleId?: StyleId },
    signal?: AbortSignal
  ): Promise<LevelMoveDecision | null> {
    if (signal?.aborted) return null;
    if (!this.ensureWorker()) {
      this.markUnavailable();
      return null;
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
    if (!this.ensureWorker()) {
      this.markUnavailable();
      return null;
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
    if (!this.ensureWorker()) {
      this.markUnavailable();
      return null;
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
    if (!this.ensureWorker()) {
      this.markUnavailable();
      return null;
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
    if (!this.ensureWorker()) {
      this.markUnavailable();
      return null;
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
    if (!this.ensureWorker()) {
      this.markUnavailable();
      return null;
    }
    const res = await this.send<Extract<WorkerResponse, { type: 'evaluate-player-move' }>>(
      (id) => ({ id, type: 'evaluate-player-move', ...params }),
      'evaluate-player-move',
      signal
    );
    return res?.evalResult ?? null;
  }

  /** Exact tablebase probe via Rust/WASM in the worker. First probe of a
   * signature solves it there (seconds), so the timeout is generous.
   * Null = no tablebase for this material, or engine unavailable
   * (distinguish via isUnavailable()/getLastOutcome()). */
  public async requestTablebase(
    fen: string,
    signal?: AbortSignal
  ): Promise<TablebaseResult | null> {
    if (signal?.aborted) return null;
    if (!this.ensureWorker()) {
      this.markUnavailable();
      return null;
    }
    const res = await this.send<Extract<WorkerResponse, { type: 'tablebase' }>>(
      (id) => ({ id, type: 'tablebase', fen }),
      'tablebase',
      signal,
      180_000
    );
    return res?.result ?? null;
  }

  public async requestGameReview(
    params: { startFen: string; uciMoves: string[]; seed: number },
    signal?: AbortSignal
  ): Promise<GameReviewReport | null> {
    if (signal?.aborted) return null;
    if (!this.ensureWorker()) {
      this.markUnavailable();
      return null;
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
