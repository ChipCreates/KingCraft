import {
  inCheck,
  isInsufficientMaterial,
  isThreefoldRepetition,
  legalCaptures,
  legalMoves,
  makeMove,
  Move,
  movesEqual,
  moveToSan,
  Position,
  splitmix64,
} from './core';
import { EvalBreakdown, evaluate, PIECE_VALUES } from './eval';

export const MATE_SCORE = 30_000;
export const MATE_THRESHOLD = 29_000;
const INF = 32_000;
const MAX_PLY = 64;

type Bound = 'Exact' | 'Lower' | 'Upper';

interface TTEntry {
  key: bigint;
  depth: number;
  score: number;
  bound: Bound;
  bestMove: Move | null;
}

export interface SearchLimits {
  maxDepth: number;
  maxNodes: number;
  ttEntries?: number;
}

export interface CandidateMove {
  mv: Move;
  san: string;
  scoreCp: number;
  mateIn: number | null;
  pv: Move[];
  pvSan: string[];
  evalAfter: EvalBreakdown;
}

export interface SearchResult {
  bestMove: Move | null;
  candidates: CandidateMove[];
  depthReached: number;
  nodes: number;
  qnodes: number;
  ttHits: number;
  seed: number;
  elapsedMs: number;
  staticEval: EvalBreakdown;
}

function scoreToTT(score: number, ply: number): number {
  if (score > MATE_THRESHOLD) return score + ply;
  if (score < -MATE_THRESHOLD) return score - ply;
  return score;
}

function scoreFromTT(score: number, ply: number): number {
  if (score > MATE_THRESHOLD) return score - ply;
  if (score < -MATE_THRESHOLD) return score + ply;
  return score;
}

function capturedPieceValue(pos: Position, mv: Move): number {
  if (mv.isEnPassant) return PIECE_VALUES.p;
  const victim = pos.board[mv.to];
  return victim ? PIECE_VALUES[victim.kind] : 0;
}

function scoreTacticalMove(pos: Position, mv: Move): number {
  const victim = capturedPieceValue(pos, mv);
  const attacker = pos.board[mv.from] ? PIECE_VALUES[pos.board[mv.from]!.kind] : 0;
  const promo = mv.promotion ? PIECE_VALUES[mv.promotion] : 0;
  return victim * 10 - attacker + promo * 8;
}

const PROMO_ORD: Record<string, number> = { q: 1, r: 2, b: 3, n: 4 };

function deterministicMoveTieKey(seed: number, posHash: bigint, mv: Move): bigint {
  const promoBits = mv.promotion ? BigInt(PROMO_ORD[mv.promotion]) : 0n;
  const encoded = BigInt(mv.from) | (BigInt(mv.to) << 6n) | (promoBits << 12n);
  const rotated = ((posHash << 17n) | (posHash >> 47n)) & ((1n << 64n) - 1n);
  const mixed = (BigInt(seed >>> 0) + rotated + encoded * 0x9e3779b97f4a7c15n) & ((1n << 64n) - 1n);
  return splitmix64(mixed);
}

function mateDistanceMoves(scoreCp: number): number | null {
  if (scoreCp > MATE_THRESHOLD) {
    const plies = Math.max(1, MATE_SCORE - scoreCp);
    return Math.trunc((plies + 1) / 2);
  }
  if (scoreCp < -MATE_THRESHOLD) {
    const plies = Math.max(1, MATE_SCORE + scoreCp);
    return -Math.trunc((plies + 1) / 2);
  }
  return null;
}

/** Exact TypeScript mirror of stateless `chess_engine::search(&Position, SearchLimits, seed)`. */
export function search(pos: Position, limits: SearchLimits, seed: number): SearchResult {
  const t0 = performance.now();
  const staticEval = evaluate(pos);
  const rootMoves = legalMoves(pos);

  if (rootMoves.length === 0) {
    return {
      bestMove: null,
      candidates: [],
      depthReached: 0,
      nodes: 0,
      qnodes: 0,
      ttHits: 0,
      seed,
      elapsedMs: performance.now() - t0,
      staticEval,
    };
  }

  const maxDepth = Math.max(1, Math.min(12, Math.trunc(limits.maxDepth)));
  const maxNodes = Math.max(1, Math.trunc(limits.maxNodes));
  const ttCap = 1 << Math.ceil(Math.log2(Math.max(1024, limits.ttEntries ?? 16_384)));
  const ttMask = BigInt(ttCap - 1);
  const tt: (TTEntry | null)[] = new Array(ttCap).fill(null);

  const killers: [Move | null, Move | null][] = Array.from({ length: MAX_PLY }, () => [null, null]);
  const history = new Int32Array(64 * 64);

  const tieKeys = new Map<string, bigint>();
  for (const mv of rootMoves) {
    tieKeys.set(`${mv.from}-${mv.to}-${mv.promotion ?? ''}`, deterministicMoveTieKey(seed, pos.hash, mv));
  }

  let nodes = 0;
  let qnodes = 0;
  let ttHits = 0;
  let aborted = false;

  const ttProbe = (key: bigint): TTEntry | null => {
    const entry = tt[Number(key & ttMask)];
    return entry && entry.key === key ? entry : null;
  };

  const ttStore = (
    key: bigint,
    depth: number,
    score: number,
    ply: number,
    bound: Bound,
    bestMove: Move | null
  ) => {
    const idx = Number(key & ttMask);
    const existing = tt[idx];
    if (!existing || existing.key === key || depth >= existing.depth) {
      tt[idx] = { key, depth, score: scoreToTT(score, ply), bound, bestMove };
    }
  };

  const quiescence = (p: Position, alpha: number, beta: number, ply: number): number => {
    if (nodes >= maxNodes) {
      aborted = true;
      return 0;
    }
    nodes++;
    qnodes++;

    const checked = inCheck(p);
    let standPat = 0;
    if (!checked) {
      standPat = evaluate(p).sideToMoveCp;
      if (standPat >= beta) return beta;
      if (standPat > alpha) alpha = standPat;
    }

    if (ply >= MAX_PLY - 1) return evaluate(p).sideToMoveCp;

    const moves = checked ? legalMoves(p) : legalCaptures(p);
    if (moves.length === 0) {
      return checked ? -MATE_SCORE + ply : alpha;
    }

    moves.sort((a, b) => scoreTacticalMove(p, b) - scoreTacticalMove(p, a));

    for (const mv of moves) {
      if (!checked && !mv.promotion) {
        if (standPat + capturedPieceValue(p, mv) + 200 < alpha) continue;
      }
      const next = makeMove(p, mv);
      const score = -quiescence(next, -beta, -alpha, ply + 1);
      if (aborted) return 0;
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    return alpha;
  };

  const negamax = (
    p: Position,
    depth: number,
    alpha: number,
    beta: number,
    ply: number,
    pvOut: Move[]
  ): number => {
    pvOut.length = 0;
    if (nodes >= maxNodes) {
      aborted = true;
      return 0;
    }
    nodes++;

    if (
      ply > 0 &&
      (p.halfmoveClock >= 100 || isThreefoldRepetition(p) || isInsufficientMaterial(p))
    ) {
      return 0;
    }

    const checked = inCheck(p);
    let d = depth;
    if (checked && ply < MAX_PLY - 4 && d < 12) {
      d++;
    }

    if (d <= 0 || ply >= MAX_PLY - 1) {
      return quiescence(p, alpha, beta, ply);
    }

    const origAlpha = alpha;
    let ttMove: Move | null = null;
    const hit = ttProbe(p.hash);
    if (hit) {
      ttHits++;
      ttMove = hit.bestMove;
      if (hit.depth >= d) {
        const ttScore = scoreFromTT(hit.score, ply);
        if (hit.bound === 'Exact') return ttScore;
        if (hit.bound === 'Lower') {
          if (ttScore >= beta) return ttScore;
          if (ttScore > alpha) alpha = ttScore;
        } else if (ttScore <= alpha) {
          return ttScore;
        }
      }
    }

    const moves = legalMoves(p);
    if (moves.length === 0) {
      return checked ? -MATE_SCORE + ply : 0;
    }

    const k0 = ply < MAX_PLY ? killers[ply][0] : null;
    const k1 = ply < MAX_PLY ? killers[ply][1] : null;

    const scoreOrder = (mv: Move): number => {
      if (ttMove && movesEqual(mv, ttMove)) return 1_000_000;
      if (mv.isCapture || mv.promotion) return 500_000 + scoreTacticalMove(p, mv);
      if (k0 && movesEqual(mv, k0)) return 400_000;
      if (k1 && movesEqual(mv, k1)) return 350_000;
      return history[mv.from * 64 + mv.to];
    };
    moves.sort((a, b) => scoreOrder(b) - scoreOrder(a));

    let bestScore = -INF;
    let bestMove: Move | null = null;
    const childPv: Move[] = [];

    for (const mv of moves) {
      const next = makeMove(p, mv);
      const score = -negamax(next, d - 1, -beta, -alpha, ply + 1, childPv);
      if (aborted) return 0;

      if (score > bestScore) {
        bestScore = score;
        bestMove = mv;
        if (score > alpha) {
          alpha = score;
          pvOut.length = 0;
          pvOut.push(mv, ...childPv);
        }
        if (alpha >= beta) {
          if (!mv.isCapture && !mv.promotion && ply < MAX_PLY) {
            if (!killers[ply][0] || !movesEqual(killers[ply][0]!, mv)) {
              killers[ply][1] = killers[ply][0];
              killers[ply][0] = mv;
            }
            const hIdx = mv.from * 64 + mv.to;
            history[hIdx] = Math.min(100_000, history[hIdx] + d * d);
          }
          break;
        }
      }
    }

    const bound: Bound =
      bestScore <= origAlpha ? 'Upper' : bestScore >= beta ? 'Lower' : 'Exact';
    ttStore(p.hash, d, bestScore, ply, bound, bestMove);
    return bestScore;
  };

  type RootScore = { mv: Move; score: number; pv: Move[] };

  const sortRoot = (arr: RootScore[]) => {
    arr.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const ka = tieKeys.get(`${a.mv.from}-${a.mv.to}-${a.mv.promotion ?? ''}`) ?? 0n;
      const kb = tieKeys.get(`${b.mv.from}-${b.mv.to}-${b.mv.promotion ?? ''}`) ?? 0n;
      return kb > ka ? 1 : kb < ka ? -1 : 0;
    });
  };

  let bestCandidates: RootScore[] = rootMoves.map((mv) => {
    const next = makeMove(pos, mv);
    const nextMoves = legalMoves(next);
    const score =
      nextMoves.length === 0
        ? inCheck(next)
          ? MATE_SCORE - 1
          : 0
        : -evaluate(next).sideToMoveCp;
    return { mv, score, pv: [mv] };
  });
  sortRoot(bestCandidates);

  let depthReached = 0;

  for (let depth = 1; depth <= maxDepth; depth++) {
    if (nodes >= maxNodes) break;

    const ordered = bestCandidates.map((c) => c.mv);
    const iterScores: RootScore[] = [];

    for (const mv of ordered) {
      if (nodes >= maxNodes && depth > 1) {
        aborted = true;
        break;
      }
      const next = makeMove(pos, mv);
      const childPv: Move[] = [];
      const score = -negamax(next, depth - 1, -INF, INF, 1, childPv);
      if (aborted) break;
      iterScores.push({ mv, score, pv: [mv, ...childPv] });
    }

    if (!aborted && iterScores.length === ordered.length) {
      sortRoot(iterScores);
      ttStore(pos.hash, depth, iterScores[0].score, 0, 'Exact', iterScores[0].mv);
      bestCandidates = iterScores;
      depthReached = depth;
      if (Math.abs(bestCandidates[0].score) > MATE_THRESHOLD) break;
    } else {
      break;
    }
  }

  const candidates: CandidateMove[] = bestCandidates.map(({ mv, score, pv }) => {
    const pvSan: string[] = [];
    let cur = pos;
    for (const step of pv) {
      pvSan.push(moveToSan(cur, step));
      cur = makeMove(cur, step);
    }
    return {
      mv,
      san: moveToSan(pos, mv),
      scoreCp: score,
      mateIn: mateDistanceMoves(score),
      pv,
      pvSan,
      evalAfter: evaluate(makeMove(pos, mv)),
    };
  });

  return {
    bestMove: candidates[0]?.mv ?? null,
    candidates,
    depthReached,
    nodes,
    qnodes,
    ttHits,
    seed,
    elapsedMs: performance.now() - t0,
    staticEval,
  };
}
