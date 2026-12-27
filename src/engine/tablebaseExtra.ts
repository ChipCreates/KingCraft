// Exact retrograde tablebase extension: KBNvK and KBBvK.
//
// Kept separate from tablebase.ts (KQ/KR/KP vs K) so the two solvers can
// evolve independently. Method: canonical states under the 8 board
// symmetries (white king folded into the a1-d1-d4 triangle), retrograde
// propagation with on-the-fly predecessor generation. Solved lazily on first
// probe of a signature and cached; only one signature is retained at a time
// to bound memory on low-end devices (~25 MB of typed arrays while solving).
//
// Known maxima used as sanity checks in scripts/check-tablebase.ts:
// KBNvK longest mate is 33 moves, KBBvK is 19 moves.

import { legalMoves, makeMove, moveToSan, PieceKind, Position } from './core';
import { TablebaseResult } from './wasmBridge';

type Pair = 'BN' | 'BB';
type Turn = 0 | 1; // 0 = white (strong side) to move, 1 = black to move

interface State {
  wk: number;
  bk: number;
  p1: number; // bishop
  p2: number; // knight (BN) or second bishop (BB, p1 < p2)
  turn: Turn;
}

interface SolvedPair {
  pair: Pair;
  wdl: Int8Array; // 0 draw/unresolved, 1 win for side to move, 2 loss
  dtm: Int16Array; // plies to mate, -1 = draw
  maxDtmPlies: number;
  legalStates: number;
}

let cached: SolvedPair | null = null;

const fileOf = (sq: number) => sq % 8;
const rankOf = (sq: number) => Math.floor(sq / 8);
const sqOf = (f: number, r: number) => r * 8 + f;
const onBoard = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;
const adjacent = (a: number, b: number) =>
  Math.abs(fileOf(a) - fileOf(b)) <= 1 && Math.abs(rankOf(a) - rankOf(b)) <= 1;

// Dihedral transforms of (file, rank).
const TRANSFORMS: ((f: number, r: number) => [number, number])[] = [
  (f, r) => [f, r],
  (f, r) => [7 - f, r],
  (f, r) => [f, 7 - r],
  (f, r) => [7 - f, 7 - r],
  (f, r) => [r, f],
  (f, r) => [7 - r, f],
  (f, r) => [r, 7 - f],
  (f, r) => [7 - r, 7 - f],
];

const TRANS_SQ: number[][] = TRANSFORMS.map((t) =>
  Array.from({ length: 64 }, (_, sq) => {
    const [f, r] = t(fileOf(sq), rankOf(sq));
    return sqOf(f, r);
  })
);
const KING_MOVES: number[][] = Array.from({ length: 64 }, (_, sq) =>
  [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]]
    .map(([df, dr]) => [fileOf(sq) + df, rankOf(sq) + dr] as const)
    .filter(([f, r]) => onBoard(f, r))
    .map(([f, r]) => sqOf(f, r))
);
const KNIGHT_MOVES: number[][] = Array.from({ length: 64 }, (_, sq) =>
  [[1,2],[2,1],[2,-1],[1,-2],[-1,-2],[-2,-1],[-2,1],[-1,2]]
    .map(([df, dr]) => [fileOf(sq) + df, rankOf(sq) + dr] as const)
    .filter(([f, r]) => onBoard(f, r))
    .map(([f, r]) => sqOf(f, r))
);
const ADJACENT: boolean[][] = Array.from({ length: 64 }, (_, a) =>
  Array.from({ length: 64 }, (_, b) => adjacent(a, b))
);

// White-king triangle: file <= rank, file <= 3 (10 squares).
const inTriangle = (sq: number) => fileOf(sq) <= rankOf(sq) && fileOf(sq) <= 3;
const TRIANGLE_INDEX = new Map<number, number>();
{
  let i = 0;
  for (let sq = 0; sq < 64; sq++) if (inTriangle(sq)) TRIANGLE_INDEX.set(sq, i++);
}

function transformState(s: State, t: (f: number, r: number) => [number, number], pair: Pair): State {
  const map = (sq: number) => {
    const [f, r] = t(fileOf(sq), rankOf(sq));
    return sqOf(f, r);
  };
  let p1 = map(s.p1);
  let p2 = map(s.p2);
  if (pair === 'BB' && p2 < p1) [p1, p2] = [p2, p1];
  return { wk: map(s.wk), bk: map(s.bk), p1, p2, turn: s.turn };
}

/** Canonical representative: lexicographically smallest symmetry image whose
 *  white king lies in the triangle. Invariant over the state's orbit. */
function canonical(s: State, pair: Pair): State {
  let best: State | null = null;
  for (const t of TRANSFORMS) {
    const img = transformState(s, t, pair);
    if (!inTriangle(img.wk)) continue;
    if (
      !best ||
      img.wk < best.wk ||
      (img.wk === best.wk &&
        (img.bk < best.bk ||
          (img.bk === best.bk && (img.p1 < best.p1 || (img.p1 === best.p1 && img.p2 < best.p2)))))
    ) {
      best = img;
    }
  }
  return best!;
}

const TOTAL = 10 * 64 * 64 * 64 * 2;
const TRI_IDX = new Int8Array(64).fill(-1);
for (const [sq, i] of TRIANGLE_INDEX) TRI_IDX[sq] = i;
const TRI_SQUARES = [...TRIANGLE_INDEX.keys()].sort(
  (a, b) => TRIANGLE_INDEX.get(a)! - TRIANGLE_INDEX.get(b)!
);

function indexOf(s: State): number {
  return ((((TRI_IDX[s.wk] * 64 + s.bk) * 64 + s.p1) * 64 + s.p2) << 1) | s.turn;
}

/** Canonical index directly from squares, allocation-free (hot path). */
function canonicalIndex(
  wk: number, bk: number, p1: number, p2: number, turn: Turn, pair: Pair
): number {
  let best = Infinity;
  for (let ti = 0; ti < 8; ti++) {
    const map = TRANS_SQ[ti];
    const nwk = map[wk];
    if (TRI_IDX[nwk] < 0) continue;
    let np1 = map[p1];
    let np2 = map[p2];
    if (pair === 'BB' && np2 < np1) {
      const tmp = np1;
      np1 = np2;
      np2 = tmp;
    }
    const code = (((nwk * 64 + map[bk]) * 64 + np1) * 64 + np2);
    if (code < best) best = code;
  }
  const cp2 = best & 63;
  const cp1 = (best >> 6) & 63;
  const cbk = (best >> 12) & 63;
  const cwk = best >> 18;
  return ((((TRI_IDX[cwk] * 64 + cbk) * 64 + cp1) * 64 + cp2) << 1) | turn;
}
function decode(idx: number): State {
  const turn = (idx & 1) as Turn;
  let rest = idx >> 1;
  const p2 = rest & 63;
  rest >>= 6;
  const p1 = rest & 63;
  rest >>= 6;
  const bk = rest & 63;
  const wk = TRI_SQUARES[rest >> 6];
  return { wk, bk, p1, p2, turn };
}

const KNIGHT_DELTAS = [
  [1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2],
] as const;
const KING_DELTAS = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
] as const;
const BISHOP_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/** Is `sq` attacked by white's bishop on `b` (blockers: wk, bk, other piece)? */
function bishopAttacks(b: number, sq: number, blockers: number[]): boolean {
  const df = fileOf(sq) - fileOf(b);
  const dr = rankOf(sq) - rankOf(b);
  if (df === 0 || Math.abs(df) !== Math.abs(dr)) return false;
  const sf = Math.sign(df);
  const sr = Math.sign(dr);
  let f = fileOf(b) + sf;
  let r = rankOf(b) + sr;
  while (f !== fileOf(sq) || r !== rankOf(sq)) {
    if (blockers.includes(sqOf(f, r))) return false;
    f += sf;
    r += sr;
  }
  return true;
}

function knightAttacks(n: number, sq: number): boolean {
  const df = Math.abs(fileOf(sq) - fileOf(n));
  const dr = Math.abs(rankOf(sq) - rankOf(n));
  return (df === 1 && dr === 2) || (df === 2 && dr === 1);
}

/** Is the black king in check in this state? */
function blackInCheck(s: State, pair: Pair): boolean {
  if (bishopAttacks(s.p1, s.bk, [s.wk, s.p2])) return true;
  if (pair === 'BN') return knightAttacks(s.p2, s.bk);
  return bishopAttacks(s.p2, s.bk, [s.wk, s.p1]);
}

function isLegalState(s: State, pair: Pair): boolean {
  const squares = [s.wk, s.bk, s.p1, s.p2];
  if (new Set(squares).size !== 4) return false;
  if (ADJACENT[s.wk][s.bk]) return false;
  if (pair === 'BB' && s.p1 > s.p2) return false;
  // Side not to move may not be in check. White king is only attacked by the
  // black king (adjacency, excluded above); black king by bishop/knight.
  if (s.turn === 0 && blackInCheck(s, pair)) return false;
  return true;
}

interface MoveInfo {
  /** Successor states staying inside this table. */
  successors: State[];
  /** A move leaving the table to a known draw (black captures a minor). */
  hasDrawExit: boolean;
}

function legalSuccessors(s: State, pair: Pair): MoveInfo {
  const successors: State[] = [];
  let hasDrawExit = false;
  if (s.turn === 0) {
    // White king
    for (const to of KING_MOVES[s.wk]) {
      if (to === s.bk || to === s.p1 || to === s.p2 || ADJACENT[to][s.bk]) continue;
      successors.push({ ...s, wk: to, turn: 1 });
    }
    // Bishop(s)
    const bishops: [number, number][] =
      pair === 'BN' ? [[s.p1, 1]] : [[s.p1, 1], [s.p2, 2]];
    for (const [from, which] of bishops) {
      for (const [df, dr] of BISHOP_DIRS) {
        let f = fileOf(from) + df;
        let r = rankOf(from) + dr;
        while (onBoard(f, r)) {
          const to = sqOf(f, r);
          if (to === s.wk || to === s.bk || to === s.p1 || to === s.p2) break;
          const next = { ...s, turn: 1 as Turn };
          if (which === 1) next.p1 = to;
          else next.p2 = to;
          if (pair === 'BB' && next.p1 > next.p2) [next.p1, next.p2] = [next.p2, next.p1];
          successors.push(next);
          f += df;
          r += dr;
        }
      }
    }
    // Knight
    if (pair === 'BN') {
      for (const to of KNIGHT_MOVES[s.p2]) {
        if (to === s.wk || to === s.bk || to === s.p1) continue;
        successors.push({ ...s, p2: to, turn: 1 });
      }
    }
  } else {
    // Black king: destination must not be adjacent to wk or under attack.
    for (const to of KING_MOVES[s.bk]) {
      if (to === s.wk || ADJACENT[to][s.wk]) continue;
      const captures = to === s.p1 || to === s.p2;
      // Attack test on the resulting placement (captured piece removed).
      const after: State = {
        wk: s.wk,
        bk: to,
        p1: to === s.p1 ? -1 : s.p1,
        p2: to === s.p2 ? -1 : s.p2,
        turn: 0,
      };
      const attacked =
        (after.p1 >= 0 && bishopAttacks(after.p1, to, [s.wk, after.p2])) ||
        (pair === 'BN'
          ? after.p2 >= 0 && knightAttacks(after.p2, to)
          : after.p2 >= 0 && bishopAttacks(after.p2, to, [s.wk, after.p1]));
      if (attacked) continue;
      if (captures) hasDrawExit = true; // KBvK / KNvK is a draw
      else successors.push({ ...s, bk: to, turn: 0 });
    }
  }
  return { successors, hasDrawExit };
}

/** All in-table predecessors of a canonical state (canonicalized, deduped). */
function predecessors(s: State, pair: Pair): number[] {
  const out = new Set<number>();
  const consider = (pred: State) => {
    if (!isLegalState(pred, pair)) return;
    out.add(canonicalIndex(pred.wk, pred.bk, pred.p1, pred.p2, pred.turn, pair));
  };
  if (s.turn === 1) {
    // White just moved wk / bishop / knight to its current square.
    // Predecessor must have black king NOT in check (white to move there).
    for (const from of KING_MOVES[s.wk]) {
      if (from === s.bk || from === s.p1 || from === s.p2 || ADJACENT[from][s.bk]) continue;
      consider({ ...s, wk: from, turn: 0 });
    }
    const bishops: [number, number][] =
      pair === 'BN' ? [[s.p1, 1]] : [[s.p1, 1], [s.p2, 2]];
    for (const [to, which] of bishops) {
      for (const [df, dr] of BISHOP_DIRS) {
        let f = fileOf(to) + df;
        let r = rankOf(to) + dr;
        while (onBoard(f, r)) {
          const from = sqOf(f, r);
          if (from === s.wk || from === s.bk || from === s.p1 || from === s.p2) break;
          const pred = { ...s, turn: 0 as Turn };
          if (which === 1) pred.p1 = from;
          else pred.p2 = from;
          if (pair === 'BB' && pred.p1 > pred.p2) [pred.p1, pred.p2] = [pred.p2, pred.p1];
          consider(pred);
          f += df;
          r += dr;
        }
      }
    }
    if (pair === 'BN') {
      for (const from of KNIGHT_MOVES[s.p2]) {
        if (from === s.wk || from === s.bk || from === s.p1) continue;
        consider({ ...s, p2: from, turn: 0 });
      }
    }
  } else {
    // Black king just moved (without capture) to its current square.
    for (const from of KING_MOVES[s.bk]) {
      if (from === s.wk || from === s.p1 || from === s.p2 || ADJACENT[from][s.wk]) continue;
      // The move must have been legal: destination (current bk) not under
      // attack in the predecessor placement — same attackers as now, since
      // only the black king moved and it does not block bishop lines to
      // itself. isLegalState covers the rest.
      const pred: State = { ...s, bk: from, turn: 1 };
      if (blackInCheck(s, pair)) continue; // would have moved into check
      consider(pred);
    }
  }
  return [...out];
}

function solvePair(pair: Pair): SolvedPair {
  if (cached?.pair === pair) return cached;
  const wdl = new Int8Array(TOTAL);
  const dtm = new Int16Array(TOTAL).fill(-1);
  const outDegree = new Int32Array(TOTAL).fill(-1); // -1 = illegal/non-canonical
  const queue: number[] = [];
  let legalStates = 0;

  for (let idx = 0; idx < TOTAL; idx++) {
    const s = decode(idx);
    if (!isLegalState(s, pair)) continue;
    if (canonicalIndex(s.wk, s.bk, s.p1, s.p2, s.turn, pair) !== idx) continue;
    legalStates++;
    const { successors, hasDrawExit } = legalSuccessors(s, pair);
    if (successors.length === 0 && !hasDrawExit) {
      if (s.turn === 1 && blackInCheck(s, pair)) {
        wdl[idx] = 2; // checkmated
        dtm[idx] = 0;
        queue.push(idx);
      }
      // else stalemate: draw, never propagates
      outDegree[idx] = 0;
      continue;
    }
    // Count distinct canonical successors: predecessor generation dedupes by
    // canonical index, so symmetric duplicate moves must decrement only once.
    const distinctSuccessors = new Set(
      successors.map((succ) =>
        canonicalIndex(succ.wk, succ.bk, succ.p1, succ.p2, succ.turn, pair)
      )
    ).size;
    // A draw exit means this state can never become a loss: pin outDegree
    // above any possible decrement count.
    outDegree[idx] = distinctSuccessors + (hasDrawExit ? 1000 : 0);
  }

  let head = 0;
  let maxDtmPlies = 0;
  while (head < queue.length) {
    const idx = queue[head++];
    const s = decode(idx);
    for (const predIdx of predecessors(s, pair)) {
      if (outDegree[predIdx] < 0 || wdl[predIdx] !== 0) continue;
      if (wdl[idx] === 2) {
        wdl[predIdx] = 1;
        dtm[predIdx] = dtm[idx] + 1;
        if (dtm[predIdx] > maxDtmPlies) maxDtmPlies = dtm[predIdx];
        queue.push(predIdx);
      } else if (wdl[idx] === 1) {
        outDegree[predIdx]--;
        if (outDegree[predIdx] === 0) {
          wdl[predIdx] = 2;
          dtm[predIdx] = dtm[idx] + 1;
          if (dtm[predIdx] > maxDtmPlies) maxDtmPlies = dtm[predIdx];
          queue.push(predIdx);
        }
      }
    }
  }

  cached = { pair, wdl, dtm, maxDtmPlies, legalStates };
  return cached;
}

/** Coverage + longest-mate stats; solves the signature if needed. */
export function tablebaseExtraStats(pair: Pair): { maxDtmPlies: number; legalStates: number } {
  const solved = solvePair(pair);
  return { maxDtmPlies: solved.maxDtmPlies, legalStates: solved.legalStates };
}

export const TABLEBASE_EXTRA_SIGNATURES = ['KBNvK', 'KBBvK'] as const;

/**
 * Probe KBNvK / KBBvK (either color strong). Returns null for other material.
 * First probe of a signature solves it exactly (seconds on desktop, longer
 * on low-end phones) and caches it.
 */
export function probeTablebaseExtra(pos: Position): TablebaseResult | null {
  let wk = -1;
  let bk = -1;
  const white: { kind: PieceKind; sq: number }[] = [];
  const black: { kind: PieceKind; sq: number }[] = [];
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p) continue;
    if (p.kind === 'k') {
      if (p.color === 'w') wk = sq;
      else bk = sq;
    } else if (p.color === 'w') white.push({ kind: p.kind, sq });
    else black.push({ kind: p.kind, sq });
  }
  const strong = white.length === 2 && black.length === 0 ? white : black.length === 2 && white.length === 0 ? black : null;
  if (!strong) return null;
  const kinds = strong.map((p) => p.kind).sort().join('');
  const pair: Pair | null = kinds === 'bn' ? 'BN' : kinds === 'bb' ? 'BB' : null;
  if (!pair) return null;

  const strongIsWhite = strong === white;
  // Normalize: strong side becomes "white" by swapping king identities and
  // mirroring ranks (bishop color parity is preserved under rank mirror
  // composed with the canonical symmetry fold, and knight geometry is
  // mirror-invariant). Simpler and safe: when black is strong, flip ranks.
  const flip = (sq: number) => (strongIsWhite ? sq : sqOf(fileOf(sq), 7 - rankOf(sq)));
  const bishop = strong.find((p) => p.kind === 'b')!;
  const other = strong.find((p) => p !== bishop)!;
  let p1 = flip(bishop.sq);
  let p2 = flip(other.sq);
  if (pair === 'BB' && p2 < p1) [p1, p2] = [p2, p1];
  const state: State = {
    wk: flip(strongIsWhite ? wk : bk),
    bk: flip(strongIsWhite ? bk : wk),
    p1,
    p2,
    turn: (pos.sideToMove === 'w') === strongIsWhite ? 0 : 1,
  };
  const solved = solvePair(pair);
  const idx = indexOf(canonical(state, pair));
  const value = solved.wdl[idx];
  const wdl = value === 1 ? 'win' : value === 2 ? 'loss' : 'draw';

  // Best move by successor lookup in the real position.
  let bestSan: string | null = null;
  let bestScore = -Infinity;
  for (const mv of legalMoves(pos)) {
    const next = makeMove(pos, mv);
    const probe = probeTablebaseExtraShallow(next, solved, pair);
    // probe === null means a minor was captured: known draw.
    const succWdl = probe?.wdl ?? 0;
    const succDtm = probe?.dtm ?? -1;
    let score = succWdl === 2 ? 3000 - succDtm : succWdl === 0 ? 2000 : 1000 + succDtm;
    if (score > bestScore) {
      bestScore = score;
      bestSan = moveToSan(pos, mv);
    }
  }
  return {
    wdl,
    dtm: solved.dtm[idx] >= 0 ? solved.dtm[idx] : null,
    bestSan,
    signature: pair === 'BN' ? 'KBNvK' : 'KBBvK',
  };
}

function probeTablebaseExtraShallow(
  pos: Position,
  solved: SolvedPair,
  pair: Pair
): { wdl: number; dtm: number } | null {
  let wk = -1;
  let bk = -1;
  const white: { kind: PieceKind; sq: number }[] = [];
  const black: { kind: PieceKind; sq: number }[] = [];
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p) continue;
    if (p.kind === 'k') {
      if (p.color === 'w') wk = sq;
      else bk = sq;
    } else if (p.color === 'w') white.push({ kind: p.kind, sq });
    else black.push({ kind: p.kind, sq });
  }
  const strong = white.length === 2 && black.length === 0 ? white : black.length === 2 && white.length === 0 ? black : null;
  if (!strong) return null;
  const strongIsWhite = strong === white;
  const flip = (sq: number) => (strongIsWhite ? sq : sqOf(fileOf(sq), 7 - rankOf(sq)));
  const bishop = strong.find((p) => p.kind === 'b')!;
  const other = strong.find((p) => p !== bishop)!;
  let p1 = flip(bishop.sq);
  let p2 = flip(other.sq);
  if (pair === 'BB' && p2 < p1) [p1, p2] = [p2, p1];
  const state: State = {
    wk: flip(strongIsWhite ? wk : bk),
    bk: flip(strongIsWhite ? bk : wk),
    p1,
    p2,
    turn: (pos.sideToMove === 'w') === strongIsWhite ? 0 : 1,
  };
  const idx = indexOf(canonical(state, pair));
  return { wdl: solved.wdl[idx], dtm: solved.dtm[idx] };
}
