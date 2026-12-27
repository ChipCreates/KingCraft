// Exact retrograde tablebase for KQvK, KRvK, KPvK (and KB/KN draws).
// Solved on first probe, cached in memory. Strong side normalized to White.

import {
  gameStatus,
  isKingAttacked,
  legalMoves,
  makeMove,
  moveToSan,
  parseFen,
  PieceKind,
  Position,
  toAlgebraic,
} from './core';

export interface TablebaseResult {
  wdl: 'win' | 'draw' | 'loss';
  dtm: number | null; // plies to mate under optimal play
  bestSan: string | null;
  signature: string;
}

type Wdl = 0 | 1 | 2; // unknown/draw, win for side to move, loss for side to move

interface SolvedTable {
  wdl: Int8Array;
  dtm: Int16Array;
}

const tables = new Map<string, SolvedTable>();

function fenFor(wk: number, bk: number, pieceSq: number, kind: PieceKind, turn: 'w' | 'b'): string {
  const board: (string | null)[] = Array(64).fill(null);
  board[wk] = 'K';
  board[bk] = 'k';
  if (pieceSq >= 0) board[pieceSq] = kind.toUpperCase();
  const rows: string[] = [];
  for (let rank = 0; rank < 8; rank++) {
    let row = '';
    let empty = 0;
    for (let file = 0; file < 8; file++) {
      const p = board[rank * 8 + file];
      if (!p) empty++;
      else {
        if (empty) row += empty;
        empty = 0;
        row += p;
      }
    }
    if (empty) row += empty;
    rows.push(row);
  }
  return `${rows.join('/')} ${turn} - - 0 1`;
}

function stateIndex(wk: number, bk: number, pieceSq: number, turn: 'w' | 'b'): number {
  return ((wk * 64 + bk) * 65 + (pieceSq + 1)) * 2 + (turn === 'b' ? 1 : 0);
}

function solve(kind: PieceKind): SolvedTable {
  const cached = tables.get(kind);
  if (cached) return cached;
  const total = 64 * 64 * 65 * 2;
  const wdl = new Int8Array(total);
  const dtm = new Int16Array(total).fill(-1);
  const outDegree = new Int16Array(total);
  const reverse: number[][] = Array.from({ length: total }, () => []);
  const queue: number[] = [];

  const decode = (idx: number) => {
    const turn = idx % 2 === 1 ? 'b' : 'w';
    let rest = Math.floor(idx / 2);
    const pieceSq = (rest % 65) - 1;
    rest = Math.floor(rest / 65);
    const bk = rest % 64;
    const wk = Math.floor(rest / 64);
    return { wk, bk, pieceSq, turn: turn as 'w' | 'b' };
  };

  for (let wk = 0; wk < 64; wk++) {
    for (let bk = 0; bk < 64; bk++) {
      if (wk === bk) continue;
      // Kings may not be adjacent.
      const df = Math.abs((wk % 8) - (bk % 8));
      const dr = Math.abs(Math.floor(wk / 8) - Math.floor(bk / 8));
      if (df <= 1 && dr <= 1) continue;
      for (let pieceSq = 0; pieceSq < 64; pieceSq++) {
        if (pieceSq === wk || pieceSq === bk) continue;
        if (kind === 'p' && (pieceSq < 8 || pieceSq >= 56)) continue;
        for (const turn of ['w', 'b'] as const) {
          const idx = stateIndex(wk, bk, pieceSq, turn);
          const board: Position['board'] = Array(64).fill(null);
          board[wk] = { kind: 'k', color: 'w' };
          board[bk] = { kind: 'k', color: 'b' };
          board[pieceSq] = { kind, color: 'w' };
          const pos: Position = {
            board,
            sideToMove: turn,
            castling: 0,
            epSquare: null,
            halfmoveClock: 0,
            fullmoveNumber: 1,
            hash: 0n,
            history: [],
          };
          // Skip illegal states: side not to move may not be in check.
          if (isKingAttacked(pos, turn === 'w' ? 'b' : 'w')) continue;
          const status = gameStatus(pos);
          if (status.kind === 'Checkmate') {
            wdl[idx] = 2;
            dtm[idx] = 0;
            queue.push(idx);
            continue;
          }
          if (status.kind === 'Draw') {
            wdl[idx] = 0;
            dtm[idx] = -2; // terminal draw marker
            continue;
          }
          const moves = legalMoves(pos);
          let degree = 0;
          let promoEscapeLess = 0;
          for (const mv of moves) {
            const next = makeMove(pos, mv);
            // Find successor state.
            let nwk = -1, nbk = -1, npiece = -1;
            let promoted: PieceKind | null = null;
            for (let sq = 0; sq < 64; sq++) {
              const p = next.board[sq];
              if (!p) continue;
              if (p.kind === 'k' && p.color === 'w') nwk = sq;
              else if (p.kind === 'k' && p.color === 'b') nbk = sq;
              else {
                npiece = sq;
                if (p.kind !== kind) promoted = p.kind;
              }
            }
            if (npiece === -1) {
              // Strong piece captured: KvK draw. Counts as a move that
              // never decrements, so the state can never become a loss.
              degree++;
              continue;
            }
            if (promoted) {
              // Promotion leaves this table; KQ/KR promotion is a known win
              // for the mover unless stalemate/mate already handled.
              const promoTable = solve(promoted);
              const succIdx = stateIndex(nwk, nbk, npiece, next.sideToMove);
              const succWdl = promoTable.wdl[succIdx];
              if (succWdl === 2) {
                // Opponent to move is lost in promoted table: this is a win.
                if (wdl[idx] !== 1) {
                  wdl[idx] = 1;
                  dtm[idx] = promoTable.dtm[succIdx] + 1;
                  queue.push(idx);
                }
              } else if (succWdl === 1) {
                // Promotion walks into a position winning for the opponent:
                // counts as an escape-less move for loss detection.
                degree++;
                promoEscapeLess++;
              }
              continue;
            }
            const succIdx = stateIndex(nwk, nbk, npiece, next.sideToMove);
            reverse[succIdx].push(idx);
            degree++;
          }
          outDegree[idx] = degree;
          if (wdl[idx] === 0 && degree > 0 && degree === promoEscapeLess) {
            wdl[idx] = 2;
            dtm[idx] = 1;
            queue.push(idx);
          }
        }
      }
    }
  }

  // Retrograde propagation.
  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++];
    for (const pred of reverse[idx]) {
      if (wdl[pred] !== 0 || dtm[pred] === -2) continue;
      if (wdl[idx] === 2) {
        // Predecessor can move to a position lost for the opponent.
        wdl[pred] = 1;
        dtm[pred] = dtm[idx] + 1;
        queue.push(pred);
      } else if (wdl[idx] === 1) {
        outDegree[pred]--;
        if (outDegree[pred] === 0) {
          wdl[pred] = 2;
          dtm[pred] = dtm[idx] + 1;
          queue.push(pred);
        }
      }
    }
  }

  const table = { wdl, dtm };
  tables.set(kind, table);
  return table;
}

export function probeTablebase(pos: Position): TablebaseResult | null {
  const pieces: { kind: PieceKind; color: 'w' | 'b'; sq: number }[] = [];
  let wk = -1, bk = -1;
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p) continue;
    if (p.kind === 'k') {
      if (p.color === 'w') wk = sq;
      else bk = sq;
    } else {
      pieces.push({ kind: p.kind, color: p.color, sq });
    }
  }
  if (pieces.length === 0) {
    return { wdl: 'draw', dtm: null, bestSan: null, signature: 'KvK' };
  }
  if (pieces.length !== 1) return null;
  const piece = pieces[0];
  if (piece.kind === 'b' || piece.kind === 'n') {
    return {
      wdl: 'draw',
      dtm: null,
      bestSan: null,
      signature: `K${piece.kind.toUpperCase()}vK`,
    };
  }
  if (piece.kind !== 'q' && piece.kind !== 'r' && piece.kind !== 'p') return null;

  // Normalize strong side to White by flipping the board if needed.
  const flip = piece.color === 'b';
  const flipSq = (sq: number) => (flip ? (7 - Math.floor(sq / 8)) * 8 + (sq % 8) : sq);
  const nwk = flipSq(flip ? bk : wk);
  const nbk = flipSq(flip ? wk : bk);
  const npiece = flipSq(piece.sq);
  const nturn = flip ? (pos.sideToMove === 'w' ? 'b' : 'w') : pos.sideToMove;

  const table = solve(piece.kind);
  const idx = stateIndex(nwk, nbk, npiece, nturn);
  const value = table.wdl[idx] as Wdl;
  const wdl = value === 1 ? 'win' : value === 2 ? 'loss' : 'draw';

  // Best move: successor table lookup (no recursion).
  let bestSan: string | null = null;
  let bestScore = -Infinity;
  for (const mv of legalMoves(pos)) {
    const next = makeMove(pos, mv);
    let score = 2; // capture of strong piece / promotion handled below
    let nwk2 = -1, nbk2 = -1, npiece2 = -1;
    let nextKind: PieceKind | null = null;
    for (let sq = 0; sq < 64; sq++) {
      const p = next.board[sq];
      if (!p) continue;
      if (p.kind === 'k' && p.color === 'w') nwk2 = sq;
      else if (p.kind === 'k' && p.color === 'b') nbk2 = sq;
      else { npiece2 = sq; nextKind = p.kind; }
    }
    if (npiece2 >= 0 && nextKind) {
      const flip2 = next.board[npiece2]!.color === 'b';
      const f = (sq: number) => (flip2 ? (7 - Math.floor(sq / 8)) * 8 + (sq % 8) : sq);
      const t = solve(nextKind === 'b' || nextKind === 'n' ? 'q' : nextKind);
      const succTurn = flip2 ? (next.sideToMove === 'w' ? 'b' : 'w') : next.sideToMove;
      const succIdx = stateIndex(
        f(flip2 ? nbk2 : nwk2), f(flip2 ? nwk2 : nbk2), f(npiece2), succTurn
      );
      const succWdl = nextKind === 'b' || nextKind === 'n' ? 0 : t.wdl[succIdx];
      score = succWdl === 2 ? 3 : succWdl === 0 ? 2 : 1;
      if (succWdl === 2) score += Math.max(0, 100 - t.dtm[succIdx]) / 1000;
    }
    if (score > bestScore) {
      bestScore = score;
      bestSan = moveToSan(pos, mv);
    }
  }
  return {
    wdl,
    dtm: table.dtm[idx] >= 0 ? table.dtm[idx] : null,
    bestSan,
    signature: `K${piece.kind.toUpperCase()}vK`,
  };
}

export { toAlgebraic };
