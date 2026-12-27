import {
  Color,
  hasNonPawnMaterial,
  inCheck,
  isInsufficientMaterial,
  isThreefoldRepetition,
  legalCaptures,
  legalMoves,
  makeMove,
  makeNullMove,
  Move,
  movesEqual,
  moveToSan,
  oppositeColor,
  PieceKind,
  Position,
  splitmix64,
} from './core';
import { EvalBreakdown, evaluate, evaluateFast, PIECE_VALUES } from './eval';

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
  /**
   * Optional bounded root window margin (in centipawns).
   * When set, non-PV root moves strictly worse than `bestRootScore - rootWindowMargin`
   * fail low immediately via alpha-beta cutoff, giving a 3-5x speedup while preserving
   * exact centipawn scores for every candidate within `rootWindowMargin` of the best move.
   */
  rootWindowMargin?: number;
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

const SEE_VALUES: Record<PieceKind, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20_000,
};

const SEE_KNIGHT_DELTAS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
] as const;
const SEE_KING_DELTAS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1], [0, 1],
  [1, -1], [1, 0], [1, 1],
] as const;
const SEE_DIAG_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const SEE_ORTHO_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

// Reusable scratch buffers for zero-allocation SEE
const SEE_OCC = new Uint8Array(64); // 0 = empty, 1..6 = white p..k, 7..12 = black p..k
const SEE_GAINS = new Int32Array(32);

function encodeSeePiece(color: Color, kind: PieceKind): number {
  const base = color === 'w' ? 1 : 7;
  switch (kind) {
    case 'p': return base;
    case 'n': return base + 1;
    case 'b': return base + 2;
    case 'r': return base + 3;
    case 'q': return base + 4;
    case 'k': return base + 5;
  }
}

function findSmallestAttacker(targetSq: number, side: Color): { sq: number; value: number } | null {
  const tf = targetSq & 7;
  const tr = targetSq >> 3;
  const base = side === 'w' ? 1 : 7;
  const pawnCode = base;
  const knightCode = base + 1;
  const bishopCode = base + 2;
  const rookCode = base + 3;
  const queenCode = base + 4;
  const kingCode = base + 5;

  // 1. Pawns
  const pawnSrcRank = side === 'w' ? tr - 1 : tr + 1;
  if (pawnSrcRank >= 0 && pawnSrcRank < 8) {
    if (tf > 0) {
      const sq = (pawnSrcRank << 3) | (tf - 1);
      if (SEE_OCC[sq] === pawnCode) return { sq, value: SEE_VALUES.p };
    }
    if (tf < 7) {
      const sq = (pawnSrcRank << 3) | (tf + 1);
      if (SEE_OCC[sq] === pawnCode) return { sq, value: SEE_VALUES.p };
    }
  }

  // 2. Knights
  for (let i = 0; i < 8; i++) {
    const f = tf + SEE_KNIGHT_DELTAS[i][0];
    const r = tr + SEE_KNIGHT_DELTAS[i][1];
    if (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const sq = (r << 3) | f;
      if (SEE_OCC[sq] === knightCode) return { sq, value: SEE_VALUES.n };
    }
  }

  // Track queen/king candidates while scanning bishops & rooks so we always return least-valuable
  let queenSq = -1;

  // 3. Bishops (and remember any diagonal queen)
  for (let d = 0; d < 4; d++) {
    const df = SEE_DIAG_DIRS[d][0];
    const dr = SEE_DIAG_DIRS[d][1];
    let f = tf + df;
    let r = tr + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const sq = (r << 3) | f;
      const code = SEE_OCC[sq];
      if (code !== 0) {
        if (code === bishopCode) return { sq, value: SEE_VALUES.b };
        if (code === queenCode && queenSq < 0) queenSq = sq;
        break;
      }
      f += df;
      r += dr;
    }
  }

  // 4. Rooks (and remember any orthogonal queen)
  for (let d = 0; d < 4; d++) {
    const df = SEE_ORTHO_DIRS[d][0];
    const dr = SEE_ORTHO_DIRS[d][1];
    let f = tf + df;
    let r = tr + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const sq = (r << 3) | f;
      const code = SEE_OCC[sq];
      if (code !== 0) {
        if (code === rookCode) return { sq, value: SEE_VALUES.r };
        if (code === queenCode && queenSq < 0) queenSq = sq;
        break;
      }
      f += df;
      r += dr;
    }
  }

  // 5. Queens
  if (queenSq >= 0) return { sq: queenSq, value: SEE_VALUES.q };

  // 6. King
  for (let i = 0; i < 8; i++) {
    const f = tf + SEE_KING_DELTAS[i][0];
    const r = tr + SEE_KING_DELTAS[i][1];
    if (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const sq = (r << 3) | f;
      if (SEE_OCC[sq] === kingCode) return { sq, value: SEE_VALUES.k };
    }
  }

  return null;
}

/** Static Exchange Evaluation (SEE) with X-ray slider discovery on `mv.to`. */
export function staticExchangeEval(pos: Position, mv: Move): number {
  if (!mv.isCapture && !mv.promotion) return 0;

  const mover = pos.board[mv.from];
  if (!mover) return 0;

  const board = pos.board;
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    SEE_OCC[sq] = p ? encodeSeePiece(p.color, p.kind) : 0;
  }

  const targetSq = mv.to;
  let initialGain = 0;
  if (mv.isEnPassant) {
    initialGain = SEE_VALUES.p;
    const capSq = mover.color === 'w' ? targetSq - 8 : targetSq + 8;
    SEE_OCC[capSq] = 0;
  } else if (board[targetSq]) {
    initialGain = SEE_VALUES[board[targetSq]!.kind];
  }

  const placedKind: PieceKind = mv.promotion ?? mover.kind;
  if (mv.promotion) {
    initialGain += SEE_VALUES[mv.promotion] - SEE_VALUES.p;
  }

  SEE_OCC[mv.from] = 0;
  SEE_OCC[targetSq] = encodeSeePiece(mover.color, placedKind);

  SEE_GAINS[0] = initialGain;
  let depth = 1;
  let pieceOnTargetVal = SEE_VALUES[placedKind];
  let side: Color = oppositeColor(mover.color);

  while (depth < 31) {
    const atk = findSmallestAttacker(targetSq, side);
    if (!atk) break;
    SEE_GAINS[depth] = pieceOnTargetVal - SEE_GAINS[depth - 1];
    if (Math.max(-SEE_GAINS[depth - 1], SEE_GAINS[depth]) < 0) {
      depth++;
      break;
    }
    SEE_OCC[atk.sq] = 0;
    pieceOnTargetVal = atk.value;
    side = oppositeColor(side);
    depth++;
  }

  for (let i = depth - 1; i > 0; i--) {
    SEE_GAINS[i - 1] = -Math.max(-SEE_GAINS[i - 1], SEE_GAINS[i]);
  }
  return SEE_GAINS[0];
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

/**
 * Exact TypeScript mirror of stateless `chess_engine::search(&Position, SearchLimits, seed)`.
 * Phase D upgrades: Bounded Root Window, PVS, SEE capture ordering/pruning, Q-Search TT,
 * Null-Move Pruning (NMP), and Late Move Reductions (LMR).
 */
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

  const maxDepth = Math.max(1, Math.min(32, Math.trunc(limits.maxDepth)));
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
    // Never overwrite a deeper search entry with a shallower Q-search (depth 0) entry.
    if (!existing || depth >= existing.depth) {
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

    const origAlpha = alpha;
    let ttMove: Move | null = null;
    const hit = ttProbe(p.hash);
    if (hit) {
      ttHits++;
      ttMove = hit.bestMove;
      const ttScore = scoreFromTT(hit.score, ply);
      if (hit.bound === 'Exact') return ttScore;
      if (hit.bound === 'Lower') {
        if (ttScore >= beta) return ttScore;
        if (ttScore > alpha) alpha = ttScore;
      } else if (ttScore <= alpha) {
        return ttScore;
      }
    }

    const checked = inCheck(p);
    let standPat = -INF;
    if (!checked) {
      standPat = evaluateFast(p);
      if (standPat >= beta) {
        ttStore(p.hash, 0, standPat, ply, 'Lower', null);
        return standPat;
      }
      if (standPat > alpha) alpha = standPat;
    }

    if (ply >= MAX_PLY - 1) return checked ? evaluateFast(p) : standPat;

    const moves = checked ? legalMoves(p) : legalCaptures(p);
    if (moves.length === 0) {
      return checked ? -MATE_SCORE + ply : alpha;
    }

    // Order captures by TT move first, then SEE (with promotion boost)
    const scored = moves.map((mv) => {
      const see = !checked ? staticExchangeEval(p, mv) : 0;
      const prio =
        ttMove && movesEqual(mv, ttMove)
          ? 2_000_000
          : (mv.promotion ? PIECE_VALUES[mv.promotion] * 4 : 0) +
            (!checked ? see * 16 + scoreTacticalMove(p, mv) : scoreTacticalMove(p, mv));
      return { mv, see, prio };
    });
    scored.sort((a, b) => b.prio - a.prio);

    let bestScore = checked ? -INF : standPat;
    let bestMove: Move | null = null;

    for (let i = 0; i < scored.length; i++) {
      const { mv, see } = scored[i];
      if (!checked && !mv.promotion) {
        // Prune strictly losing captures via SEE (e.g., QxP into pawn recapture)
        if (see < 0) continue;
        // Delta pruning guard
        if (standPat + capturedPieceValue(p, mv) + 200 < alpha) continue;
      }
      const next = makeMove(p, mv);
      const score = -quiescence(next, -beta, -alpha, ply + 1);
      if (aborted) return 0;
      if (score > bestScore) {
        bestScore = score;
        bestMove = mv;
        if (score > alpha) {
          alpha = score;
          if (alpha >= beta) {
            ttStore(p.hash, 0, bestScore, ply, 'Lower', bestMove);
            return bestScore;
          }
        }
      }
    }

    const bound: Bound = bestScore <= origAlpha ? 'Upper' : 'Exact';
    ttStore(p.hash, 0, bestScore, ply, bound, bestMove);
    return bestScore;
  };

  const negamax = (
    p: Position,
    depth: number,
    alpha: number,
    beta: number,
    ply: number,
    pvOut: Move[],
    allowNull: boolean
  ): number => {
    pvOut.length = 0;
    if (nodes >= maxNodes) {
      aborted = true;
      return 0;
    }
    nodes++;

    // Automatic draws terminal 0; claimable threefold/50-move also score 0
    // in search (side to move can claim). Root claims handled by orchestration.
    if (
      ply > 0 &&
      (p.halfmoveClock >= 100 || isThreefoldRepetition(p) || isInsufficientMaterial(p))
    ) {
      return 0;
    }

    const checked = inCheck(p);
    let d = depth;
    if (checked && ply < MAX_PLY - 4 && d < 16) {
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

    // Null-Move Pruning (NMP): R = 2 (3 at depth >= 6) when safe from zugzwang
    if (
      allowNull &&
      ply > 0 &&
      !checked &&
      d >= 3 &&
      beta < MATE_THRESHOLD &&
      alpha > -MATE_THRESHOLD &&
      hasNonPawnMaterial(p, p.sideToMove)
    ) {
      const reduction = d >= 6 ? 3 : 2;
      const nullNext = makeNullMove(p);
      const nullPv: Move[] = [];
      const nullScore = -negamax(
        nullNext,
        Math.max(0, d - 1 - reduction),
        -beta,
        -beta + 1,
        ply + 1,
        nullPv,
        false
      );
      if (aborted) return 0;
      if (nullScore >= beta) {
        return beta;
      }
    }

    const moves = legalMoves(p);
    if (moves.length === 0) {
      return checked ? -MATE_SCORE + ply : 0;
    }

    const k0 = ply < MAX_PLY ? killers[ply][0] : null;
    const k1 = ply < MAX_PLY ? killers[ply][1] : null;

    const scoredMoves = moves.map((mv) => {
      let prio: number;
      if (ttMove && movesEqual(mv, ttMove)) {
        prio = 2_000_000;
      } else if (mv.isCapture || mv.promotion) {
        const see = staticExchangeEval(p, mv);
        prio = see >= 0 ? 1_000_000 + see * 16 + scoreTacticalMove(p, mv) : -100_000 + see;
      } else if (k0 && movesEqual(mv, k0)) {
        prio = 400_000;
      } else if (k1 && movesEqual(mv, k1)) {
        prio = 350_000;
      } else {
        prio = history[mv.from * 64 + mv.to];
      }
      return { mv, prio };
    });
    scoredMoves.sort((a, b) => b.prio - a.prio);

    let bestScore = -INF;
    let bestMove: Move | null = null;
    const childPv: Move[] = [];

    for (let moveIdx = 0; moveIdx < scoredMoves.length; moveIdx++) {
      const mv = scoredMoves[moveIdx].mv;
      const next = makeMove(p, mv);
      let score: number;

      if (moveIdx === 0) {
        score = -negamax(next, d - 1, -beta, -alpha, ply + 1, childPv, true);
      } else {
        const isQuiet = !mv.isCapture && !mv.promotion;
        const givesCheck = isQuiet && inCheck(next);
        let needsFullDepthScout = true;

        // Late Move Reductions (LMR) for quiet, non-checking moves after index 2
        if (d >= 3 && moveIdx >= 3 && !checked && isQuiet && !givesCheck) {
          const reduction = d >= 5 && moveIdx >= 8 ? 2 : 1;
          const reducedDepth = Math.max(1, d - 1 - reduction);
          score = -negamax(next, reducedDepth, -alpha - 1, -alpha, ply + 1, childPv, true);
          if (aborted) return 0;
          needsFullDepthScout = score > alpha;
        }

        if (needsFullDepthScout) {
          // Principal Variation Search (PVS) zero-window scout
          score = -negamax(next, d - 1, -alpha - 1, -alpha, ply + 1, childPv, true);
          if (aborted) return 0;
        }

        if (score! > alpha && score! < beta) {
          score = -negamax(next, d - 1, -beta, -alpha, ply + 1, childPv, true);
        }
      }

      if (aborted) return 0;

      if (score! > bestScore) {
        bestScore = score!;
        bestMove = mv;
        if (score! > alpha) {
          alpha = score!;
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

  type RootScore = { mv: Move; score: number; pv: Move[]; exact: boolean };

  const sortRoot = (arr: RootScore[]) => {
    arr.sort((a, b) => {
      // Null-window/bounded scores are upper bounds, not exact scores:
      // an exact score always outranks a bound at the same value.
      if (a.exact !== b.exact) return a.exact ? -1 : 1;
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
        : -evaluateFast(next);
    return { mv, score, pv: [mv], exact: true };
  });
  sortRoot(bestCandidates);

  let depthReached = 0;
  const rootMargin = limits.rootWindowMargin;

  for (let depth = 1; depth <= maxDepth; depth++) {
    if (nodes >= maxNodes) break;

    const ordered = bestCandidates.map((c) => c.mv);
    const iterScores: RootScore[] = [];
    let bestRootScore = -INF;

    for (let i = 0; i < ordered.length; i++) {
      const mv = ordered[i];
      if (nodes >= maxNodes && depth > 1) {
        aborted = true;
        break;
      }
      const next = makeMove(pos, mv);
      const childPv: Move[] = [];
      let score: number;
      let exact = true;

      if (i === 0 || rootMargin === undefined || depth === 1 || bestRootScore <= -MATE_THRESHOLD) {
        score = -negamax(next, depth - 1, -INF, INF, 1, childPv, true);
      } else if (rootMargin === 0) {
        // Pure PVS root search when only the single best move is needed.
        // A fail-low result is an upper bound (<= bestRootScore), not an
        // exact score; recording it as exact ties every move at the bound.
        score = -negamax(next, depth - 1, -bestRootScore - 1, -bestRootScore, 1, childPv, true);
        if (!aborted && score > bestRootScore) {
          score = -negamax(next, depth - 1, -INF, -bestRootScore, 1, childPv, true);
        } else {
          exact = false;
        }
      } else {
        // Bounded root window: exact scores for all candidates within `rootMargin` cp of best,
        // immediate fail-low cutoff for moves strictly worse than `bestRootScore - rootMargin`.
        const floorAlpha = Math.max(-INF + 1, bestRootScore - rootMargin - 1);
        score = -negamax(next, depth - 1, -INF, -floorAlpha, 1, childPv, true);
        exact = score > floorAlpha;
      }

      if (aborted) break;
      if (score > bestRootScore) {
        bestRootScore = score;
      }
      iterScores.push({ mv, score, pv: [mv, ...childPv], exact });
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
