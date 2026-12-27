export type Color = 'w' | 'b';
export type PieceKind = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';

export interface Piece {
  color: Color;
  kind: PieceKind;
}

export interface Move {
  from: number; // 0 = a1 .. 63 = h8
  to: number;
  promotion?: 'q' | 'r' | 'b' | 'n';
  isCapture: boolean;
  isEnPassant: boolean;
  isCastle: boolean;
}

export type DrawReason =
  | 'Stalemate'
  | 'FiftyMoveRule'
  | 'ThreefoldRepetition'
  | 'InsufficientMaterial';

export type GameStatus =
  | { kind: 'Ongoing' }
  | { kind: 'Checkmate'; winner: Color }
  | { kind: 'Draw'; reason: DrawReason };

export const START_FEN =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const CASTLE_WK = 1;
export const CASTLE_WQ = 2;
export const CASTLE_BK = 4;
export const CASTLE_BQ = 8;

const PIECE_INDEX: Record<PieceKind, number> = {
  p: 0,
  n: 1,
  b: 2,
  r: 3,
  q: 4,
  k: 5,
};

const MASK64 = (1n << 64n) - 1n;

export function splitmix64(x: bigint): bigint {
  let z = (x + 0x9e3779b97f4a7c15n) & MASK64;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
  return (z ^ (z >> 31n)) & MASK64;
}

const ZOBRIST_PIECE: bigint[][][] = (() => {
  const arr: bigint[][][] = [[], []];
  for (let c = 0; c < 2; c++) {
    for (let k = 0; k < 6; k++) {
      const sqs: bigint[] = [];
      for (let sq = 0; sq < 64; sq++) {
        const idx = BigInt((c * 6 + k) * 64 + sq + 1);
        sqs.push(splitmix64((idx * 0x9e3779b97f4a7c15n) & MASK64));
      }
      arr[c].push(sqs);
    }
  }
  return arr;
})();

const ZOBRIST_SIDE = splitmix64(0xcafebabe12345678n);
const ZOBRIST_CASTLE: bigint[] = Array.from({ length: 16 }, (_, i) =>
  splitmix64(0x1000000000000000n + BigInt(i))
);
const ZOBRIST_EP: bigint[] = Array.from({ length: 8 }, (_, i) =>
  splitmix64(0x2000000000000000n + BigInt(i))
);

export function oppositeColor(c: Color): Color {
  return c === 'w' ? 'b' : 'w';
}

export function sqFile(sq: number): number {
  return sq & 7;
}

export function sqRank(sq: number): number {
  return sq >> 3;
}

export function toAlgebraic(sq: number): string {
  return String.fromCharCode(97 + sqFile(sq)) + String(1 + sqRank(sq));
}

export function fromAlgebraic(s: string): number | null {
  if (s.length !== 2) return null;
  const f = s.charCodeAt(0) - 97;
  const r = s.charCodeAt(1) - 49;
  if (f < 0 || f > 7 || r < 0 || r > 7) return null;
  return r * 8 + f;
}

export function moveUci(mv: Move): string {
  return `${toAlgebraic(mv.from)}${toAlgebraic(mv.to)}${mv.promotion ?? ''}`;
}

export function movesEqual(a: Move, b: Move): boolean {
  return (
    a.from === b.from &&
    a.to === b.to &&
    (a.promotion ?? null) === (b.promotion ?? null)
  );
}

export interface Position {
  board: (Piece | null)[];
  sideToMove: Color;
  castling: number;
  epSquare: number | null;
  halfmoveClock: number;
  fullmoveNumber: number;
  hash: bigint;
  history: bigint[];
}

function computeHash(pos: Omit<Position, 'hash' | 'history'>): bigint {
  let h = 0n;
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (p) {
      h ^= ZOBRIST_PIECE[p.color === 'w' ? 0 : 1][PIECE_INDEX[p.kind]][sq];
    }
  }
  if (pos.sideToMove === 'b') h ^= ZOBRIST_SIDE;
  h ^= ZOBRIST_CASTLE[pos.castling & 15];
  if (pos.epSquare !== null) h ^= ZOBRIST_EP[sqFile(pos.epSquare)];
  return h;
}

export function parseFen(fen: string): { ok: true; position: Position } | { ok: false; error: string } {
  const parts = fen.trim().split(/\s+/);
  if (parts.length !== 6) {
    return { ok: false, error: `FEN must have 6 space-separated fields, got ${parts.length}` };
  }

  const ranks = parts[0].split('/');
  if (ranks.length !== 8) {
    return { ok: false, error: 'FEN board must have 8 ranks' };
  }

  const board: (Piece | null)[] = new Array(64).fill(null);
  let whiteKings = 0;
  let blackKings = 0;

  for (let rIdx = 0; rIdx < 8; rIdx++) {
    const rank = 7 - rIdx;
    let file = 0;
    for (const ch of ranks[rIdx]) {
      if (ch >= '1' && ch <= '8') {
        file += Number(ch);
      } else {
        const lower = ch.toLowerCase();
        if (!['p', 'n', 'b', 'r', 'q', 'k'].includes(lower)) {
          return { ok: false, error: `Invalid piece character '${ch}'` };
        }
        if (file >= 8) {
          return { ok: false, error: `Rank ${rank + 1} overflows 8 files` };
        }
        const color: Color = ch === ch.toUpperCase() ? 'w' : 'b';
        const kind = lower as PieceKind;
        if (kind === 'p' && (rank === 0 || rank === 7)) {
          return { ok: false, error: 'Pawns cannot occupy rank 1 or rank 8' };
        }
        if (kind === 'k') {
          if (color === 'w') whiteKings++;
          else blackKings++;
        }
        board[rank * 8 + file] = { color, kind };
        file++;
      }
    }
    if (file !== 8) {
      return { ok: false, error: `Rank ${rank + 1} has ${file} files, expected 8` };
    }
  }

  if (whiteKings !== 1 || blackKings !== 1) {
    return { ok: false, error: 'Each side must have exactly one king' };
  }

  if (parts[1] !== 'w' && parts[1] !== 'b') {
    return { ok: false, error: `Invalid side to move '${parts[1]}'` };
  }
  const sideToMove: Color = parts[1];

  let castling = 0;
  if (parts[2] !== '-') {
    for (const ch of parts[2]) {
      if (ch === 'K') castling |= CASTLE_WK;
      else if (ch === 'Q') castling |= CASTLE_WQ;
      else if (ch === 'k') castling |= CASTLE_BK;
      else if (ch === 'q') castling |= CASTLE_BQ;
      else return { ok: false, error: `Invalid castling flag '${ch}'` };
    }
  }

  let epSquare: number | null = null;
  if (parts[3] !== '-') {
    const sq = fromAlgebraic(parts[3]);
    if (sq === null) {
      return { ok: false, error: `Invalid en passant square '${parts[3]}'` };
    }
    if ((sideToMove === 'w' && sqRank(sq) !== 5) || (sideToMove === 'b' && sqRank(sq) !== 2)) {
      return { ok: false, error: 'En passant square rank disagrees with side to move' };
    }
    epSquare = sq;
  }

  const halfmoveClock = Number(parts[4]);
  const fullmoveNumber = Number(parts[5]);
  if (!Number.isInteger(halfmoveClock) || halfmoveClock < 0) {
    return { ok: false, error: `Invalid halfmove clock '${parts[4]}'` };
  }
  if (!Number.isInteger(fullmoveNumber) || fullmoveNumber < 1) {
    return { ok: false, error: `Invalid fullmove number '${parts[5]}'` };
  }

  const base = { board, sideToMove, castling, epSquare, halfmoveClock, fullmoveNumber };
  const hash = computeHash(base);
  const position: Position = { ...base, hash, history: [hash] };

  if (isKingAttacked(position, oppositeColor(sideToMove))) {
    return { ok: false, error: 'Side not to move cannot be in check' };
  }

  return { ok: true, position };
}

export function startPosition(): Position {
  const res = parseFen(START_FEN);
  if (!res.ok) throw new Error(res.error);
  return res.position;
}

export function toFen(pos: Position): string {
  const rankStrs: string[] = [];
  for (let r = 7; r >= 0; r--) {
    let s = '';
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = pos.board[r * 8 + f];
      if (!p) {
        empty++;
      } else {
        if (empty > 0) {
          s += String(empty);
          empty = 0;
        }
        s += p.color === 'w' ? p.kind.toUpperCase() : p.kind;
      }
    }
    if (empty > 0) s += String(empty);
    rankStrs.push(s);
  }
  let c = '';
  if (pos.castling & CASTLE_WK) c += 'K';
  if (pos.castling & CASTLE_WQ) c += 'Q';
  if (pos.castling & CASTLE_BK) c += 'k';
  if (pos.castling & CASTLE_BQ) c += 'q';
  if (!c) c = '-';
  const ep = pos.epSquare === null ? '-' : toAlgebraic(pos.epSquare);
  return `${rankStrs.join('/')} ${pos.sideToMove} ${c} ${ep} ${pos.halfmoveClock} ${pos.fullmoveNumber}`;
}

export function kingSquare(pos: Position, color: Color): number {
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (p && p.color === color && p.kind === 'k') return sq;
  }
  return 0;
}

const KNIGHT_DELTAS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
] as const;

const KING_DELTAS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1], [0, 1],
  [1, -1], [1, 0], [1, 1],
] as const;

const DIAG_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const ORTHO_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

export function isSquareAttacked(pos: Position, sq: number, by: Color): boolean {
  const sf = sqFile(sq);
  const sr = sqRank(sq);

  // Pawn attacks (reverse look from target)
  const pawnSrcRank = by === 'w' ? sr - 1 : sr + 1;
  if (pawnSrcRank >= 0 && pawnSrcRank < 8) {
    for (const df of [-1, 1]) {
      const f = sf + df;
      if (f >= 0 && f < 8) {
        const p = pos.board[pawnSrcRank * 8 + f];
        if (p && p.color === by && p.kind === 'p') return true;
      }
    }
  }

  for (const [df, dr] of KNIGHT_DELTAS) {
    const f = sf + df;
    const r = sr + dr;
    if (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const p = pos.board[r * 8 + f];
      if (p && p.color === by && p.kind === 'n') return true;
    }
  }

  for (const [df, dr] of KING_DELTAS) {
    const f = sf + df;
    const r = sr + dr;
    if (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const p = pos.board[r * 8 + f];
      if (p && p.color === by && p.kind === 'k') return true;
    }
  }

  for (const [df, dr] of DIAG_DIRS) {
    let f = sf + df;
    let r = sr + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const p = pos.board[r * 8 + f];
      if (p) {
        if (p.color === by && (p.kind === 'b' || p.kind === 'q')) return true;
        break;
      }
      f += df;
      r += dr;
    }
  }

  for (const [df, dr] of ORTHO_DIRS) {
    let f = sf + df;
    let r = sr + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const p = pos.board[r * 8 + f];
      if (p) {
        if (p.color === by && (p.kind === 'r' || p.kind === 'q')) return true;
        break;
      }
      f += df;
      r += dr;
    }
  }

  return false;
}

export function isKingAttacked(pos: Position, color: Color): boolean {
  return isSquareAttacked(pos, kingSquare(pos, color), oppositeColor(color));
}

export function inCheck(pos: Position): boolean {
  return isKingAttacked(pos, pos.sideToMove);
}

function castleMask(sq: number): number {
  switch (sq) {
    case 0: return ~CASTLE_WQ;
    case 4: return ~(CASTLE_WK | CASTLE_WQ);
    case 7: return ~CASTLE_WK;
    case 56: return ~CASTLE_BQ;
    case 60: return ~(CASTLE_BK | CASTLE_BQ);
    case 63: return ~CASTLE_BK;
    default: return 0xff;
  }
}

export function makeMove(pos: Position, mv: Move): Position {
  const board = pos.board.slice();
  const us = pos.sideToMove;
  const them = oppositeColor(us);
  const usIdx = us === 'w' ? 0 : 1;
  const themIdx = 1 - usIdx;
  const mover = board[mv.from]!;

  let hash = pos.hash;
  hash ^= ZOBRIST_CASTLE[pos.castling & 15];
  if (pos.epSquare !== null) hash ^= ZOBRIST_EP[sqFile(pos.epSquare)];

  board[mv.from] = null;
  hash ^= ZOBRIST_PIECE[usIdx][PIECE_INDEX[mover.kind]][mv.from];

  if (mv.isEnPassant) {
    const capSq = us === 'w' ? mv.to - 8 : mv.to + 8;
    board[capSq] = null;
    hash ^= ZOBRIST_PIECE[themIdx][0][capSq];
  } else if (board[mv.to]) {
    const cap = board[mv.to]!;
    hash ^= ZOBRIST_PIECE[themIdx][PIECE_INDEX[cap.kind]][mv.to];
  }

  const placedKind: PieceKind = mv.promotion ?? mover.kind;
  board[mv.to] = { color: us, kind: placedKind };
  hash ^= ZOBRIST_PIECE[usIdx][PIECE_INDEX[placedKind]][mv.to];

  if (mv.isCastle) {
    let rFrom = 7;
    let rTo = 5;
    if (mv.to === 2) { rFrom = 0; rTo = 3; }
    else if (mv.to === 62) { rFrom = 63; rTo = 61; }
    else if (mv.to === 58) { rFrom = 56; rTo = 59; }
    board[rFrom] = null;
    board[rTo] = { color: us, kind: 'r' };
    hash ^= ZOBRIST_PIECE[usIdx][PIECE_INDEX.r][rFrom];
    hash ^= ZOBRIST_PIECE[usIdx][PIECE_INDEX.r][rTo];
  }

  const castling = pos.castling & castleMask(mv.from) & castleMask(mv.to) & 15;
  hash ^= ZOBRIST_CASTLE[castling];

  let epSquare: number | null = null;
  if (mover.kind === 'p' && Math.abs(sqRank(mv.from) - sqRank(mv.to)) === 2) {
    epSquare = (mv.from + mv.to) >> 1;
    hash ^= ZOBRIST_EP[sqFile(epSquare)];
  }

  const irreversible = mover.kind === 'p' || mv.isCapture;
  const halfmoveClock = irreversible ? 0 : pos.halfmoveClock + 1;
  const fullmoveNumber = us === 'b' ? pos.fullmoveNumber + 1 : pos.fullmoveNumber;

  hash ^= ZOBRIST_SIDE;
  const history = irreversible ? [hash] : [...pos.history, hash];

  return {
    board,
    sideToMove: them,
    castling,
    epSquare,
    halfmoveClock,
    fullmoveNumber,
    hash,
    history,
  };
}

/** Plays a null (pass) move for Null-Move Pruning inside search. */
export function makeNullMove(pos: Position): Position {
  let hash = pos.hash ^ ZOBRIST_SIDE;
  if (pos.epSquare !== null) {
    hash ^= ZOBRIST_EP[sqFile(pos.epSquare)];
  }
  return {
    board: pos.board,
    sideToMove: oppositeColor(pos.sideToMove),
    castling: pos.castling,
    epSquare: null,
    halfmoveClock: pos.halfmoveClock + 1,
    fullmoveNumber: pos.sideToMove === 'b' ? pos.fullmoveNumber + 1 : pos.fullmoveNumber,
    hash,
    history: pos.history,
  };
}

/** True when `color` owns at least one non-pawn, non-king piece (N, B, R, or Q). */
export function hasNonPawnMaterial(pos: Position, color: Color): boolean {
  const board = pos.board;
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (p && p.color === color && p.kind !== 'p' && p.kind !== 'k') {
      return true;
    }
  }
  return false;
}

export function legalMoves(pos: Position): Move[] {
  const pseudo: Move[] = [];
  const us = pos.sideToMove;
  const them = oppositeColor(us);

  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p || p.color !== us) continue;
    const sf = sqFile(sq);
    const sr = sqRank(sq);

    if (p.kind === 'p') {
      const dir = us === 'w' ? 1 : -1;
      const startRank = us === 'w' ? 1 : 6;
      const promoRank = us === 'w' ? 7 : 0;
      const r1 = sr + dir;
      if (r1 >= 0 && r1 < 8) {
        const oneSq = r1 * 8 + sf;
        if (!pos.board[oneSq]) {
          if (r1 === promoRank) {
            for (const promo of ['q', 'r', 'b', 'n'] as const) {
              pseudo.push({ from: sq, to: oneSq, promotion: promo, isCapture: false, isEnPassant: false, isCastle: false });
            }
          } else {
            pseudo.push({ from: sq, to: oneSq, isCapture: false, isEnPassant: false, isCastle: false });
            if (sr === startRank) {
              const twoSq = (sr + dir * 2) * 8 + sf;
              if (!pos.board[twoSq]) {
                pseudo.push({ from: sq, to: twoSq, isCapture: false, isEnPassant: false, isCastle: false });
              }
            }
          }
        }
        for (const df of [-1, 1]) {
          const cf = sf + df;
          if (cf < 0 || cf > 7) continue;
          const capSq = r1 * 8 + cf;
          const target = pos.board[capSq];
          if (target && target.color === them) {
            if (r1 === promoRank) {
              for (const promo of ['q', 'r', 'b', 'n'] as const) {
                pseudo.push({ from: sq, to: capSq, promotion: promo, isCapture: true, isEnPassant: false, isCastle: false });
              }
            } else {
              pseudo.push({ from: sq, to: capSq, isCapture: true, isEnPassant: false, isCastle: false });
            }
          } else if (pos.epSquare === capSq) {
            pseudo.push({ from: sq, to: capSq, isCapture: true, isEnPassant: true, isCastle: false });
          }
        }
      }
    } else if (p.kind === 'n') {
      for (const [df, dr] of KNIGHT_DELTAS) {
        const f = sf + df;
        const r = sr + dr;
        if (f < 0 || f > 7 || r < 0 || r > 7) continue;
        const to = r * 8 + f;
        const target = pos.board[to];
        if (!target || target.color === them) {
          pseudo.push({ from: sq, to, isCapture: Boolean(target), isEnPassant: false, isCastle: false });
        }
      }
    } else if (p.kind === 'k') {
      for (const [df, dr] of KING_DELTAS) {
        const f = sf + df;
        const r = sr + dr;
        if (f < 0 || f > 7 || r < 0 || r > 7) continue;
        const to = r * 8 + f;
        const target = pos.board[to];
        if (!target || target.color === them) {
          pseudo.push({ from: sq, to, isCapture: Boolean(target), isEnPassant: false, isCastle: false });
        }
      }
    } else {
      const dirs =
        p.kind === 'b'
          ? DIAG_DIRS
          : p.kind === 'r'
            ? ORTHO_DIRS
            : [...DIAG_DIRS, ...ORTHO_DIRS];
      for (const [df, dr] of dirs) {
        let f = sf + df;
        let r = sr + dr;
        while (f >= 0 && f < 8 && r >= 0 && r < 8) {
          const to = r * 8 + f;
          const target = pos.board[to];
          if (!target) {
            pseudo.push({ from: sq, to, isCapture: false, isEnPassant: false, isCastle: false });
          } else {
            if (target.color === them) {
              pseudo.push({ from: sq, to, isCapture: true, isEnPassant: false, isCastle: false });
            }
            break;
          }
          f += df;
          r += dr;
        }
      }
    }
  }

  // Castling
  if (!inCheck(pos)) {
    if (us === 'w') {
      if (
        (pos.castling & CASTLE_WK) !== 0 &&
        !pos.board[5] && !pos.board[6] &&
        !isSquareAttacked(pos, 5, 'b') && !isSquareAttacked(pos, 6, 'b')
      ) {
        pseudo.push({ from: 4, to: 6, isCapture: false, isEnPassant: false, isCastle: true });
      }
      if (
        (pos.castling & CASTLE_WQ) !== 0 &&
        !pos.board[1] && !pos.board[2] && !pos.board[3] &&
        !isSquareAttacked(pos, 3, 'b') && !isSquareAttacked(pos, 2, 'b')
      ) {
        pseudo.push({ from: 4, to: 2, isCapture: false, isEnPassant: false, isCastle: true });
      }
    } else {
      if (
        (pos.castling & CASTLE_BK) !== 0 &&
        !pos.board[61] && !pos.board[62] &&
        !isSquareAttacked(pos, 61, 'w') && !isSquareAttacked(pos, 62, 'w')
      ) {
        pseudo.push({ from: 60, to: 62, isCapture: false, isEnPassant: false, isCastle: true });
      }
      if (
        (pos.castling & CASTLE_BQ) !== 0 &&
        !pos.board[57] && !pos.board[58] && !pos.board[59] &&
        !isSquareAttacked(pos, 59, 'w') && !isSquareAttacked(pos, 58, 'w')
      ) {
        pseudo.push({ from: 60, to: 58, isCapture: false, isEnPassant: false, isCastle: true });
      }
    }
  }

  return pseudo.filter((mv) => !isKingAttacked(makeMove(pos, mv), us));
}

export function legalCaptures(pos: Position): Move[] {
  const pseudo: Move[] = [];
  const us = pos.sideToMove;
  const them = oppositeColor(us);

  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p || p.color !== us) continue;
    const sf = sqFile(sq);
    const sr = sqRank(sq);

    if (p.kind === 'p') {
      const dir = us === 'w' ? 1 : -1;
      const promoRank = us === 'w' ? 7 : 0;
      const r1 = sr + dir;
      if (r1 >= 0 && r1 < 8) {
        if (r1 === promoRank) {
          const oneSq = r1 * 8 + sf;
          if (!pos.board[oneSq]) {
            for (const promo of ['q', 'r', 'b', 'n'] as const) {
              pseudo.push({ from: sq, to: oneSq, promotion: promo, isCapture: false, isEnPassant: false, isCastle: false });
            }
          }
        }
        for (const df of [-1, 1]) {
          const cf = sf + df;
          if (cf < 0 || cf > 7) continue;
          const capSq = r1 * 8 + cf;
          const target = pos.board[capSq];
          if (target && target.color === them) {
            if (r1 === promoRank) {
              for (const promo of ['q', 'r', 'b', 'n'] as const) {
                pseudo.push({ from: sq, to: capSq, promotion: promo, isCapture: true, isEnPassant: false, isCastle: false });
              }
            } else {
              pseudo.push({ from: sq, to: capSq, isCapture: true, isEnPassant: false, isCastle: false });
            }
          } else if (pos.epSquare === capSq) {
            pseudo.push({ from: sq, to: capSq, isCapture: true, isEnPassant: true, isCastle: false });
          }
        }
      }
    } else if (p.kind === 'n') {
      for (const [df, dr] of KNIGHT_DELTAS) {
        const f = sf + df;
        const r = sr + dr;
        if (f < 0 || f > 7 || r < 0 || r > 7) continue;
        const to = r * 8 + f;
        const target = pos.board[to];
        if (target && target.color === them) {
          pseudo.push({ from: sq, to, isCapture: true, isEnPassant: false, isCastle: false });
        }
      }
    } else if (p.kind === 'k') {
      for (const [df, dr] of KING_DELTAS) {
        const f = sf + df;
        const r = sr + dr;
        if (f < 0 || f > 7 || r < 0 || r > 7) continue;
        const to = r * 8 + f;
        const target = pos.board[to];
        if (target && target.color === them) {
          pseudo.push({ from: sq, to, isCapture: true, isEnPassant: false, isCastle: false });
        }
      }
    } else {
      const dirs =
        p.kind === 'b'
          ? DIAG_DIRS
          : p.kind === 'r'
            ? ORTHO_DIRS
            : [...DIAG_DIRS, ...ORTHO_DIRS];
      for (const [df, dr] of dirs) {
        let f = sf + df;
        let r = sr + dr;
        while (f >= 0 && f < 8 && r >= 0 && r < 8) {
          const to = r * 8 + f;
          const target = pos.board[to];
          if (target) {
            if (target.color === them) {
              pseudo.push({ from: sq, to, isCapture: true, isEnPassant: false, isCastle: false });
            }
            break;
          }
          f += df;
          r += dr;
        }
      }
    }
  }

  return pseudo.filter((mv) => !isKingAttacked(makeMove(pos, mv), us));
}

export function parseUciMove(pos: Position, uci: string): Move | null {
  const s = uci.trim().toLowerCase();
  if (s.length !== 4 && s.length !== 5) return null;
  const from = fromAlgebraic(s.slice(0, 2));
  const to = fromAlgebraic(s.slice(2, 4));
  if (from === null || to === null) return null;
  const promo = s.length === 5 ? (s[4] as 'q' | 'r' | 'b' | 'n') : undefined;
  for (const mv of legalMoves(pos)) {
    if (mv.from === from && mv.to === to && (mv.promotion ?? undefined) === promo) {
      return mv;
    }
  }
  return null;
}

/**
 * Rebuilds a `Position` from `startFen` + UCI move history so Zobrist repetition
 * tracking (`pos.history`) is preserved accurately across Web Worker boundaries.
 */
export function positionFromMoveHistory(
  startFen: string,
  uciMoves?: string[]
): { ok: true; position: Position } | { ok: false; error: string } {
  const parsed = parseFen(startFen);
  if (!parsed.ok) return parsed;
  if (!uciMoves || uciMoves.length === 0) return parsed;

  let cur = parsed.position;
  for (let i = 0; i < uciMoves.length; i++) {
    const mv = parseUciMove(cur, uciMoves[i]);
    if (!mv) {
      return { ok: false, error: `Illegal UCI move '${uciMoves[i]}' at ply ${i + 1}` };
    }
    cur = makeMove(cur, mv);
  }
  return { ok: true, position: cur };
}

export function isThreefoldRepetition(pos: Position): boolean {
  let count = 0;
  for (const h of pos.history) {
    if (h === pos.hash) count++;
  }
  return count >= 3;
}

export function isInsufficientMaterial(pos: Position): boolean {
  let wb = 0;
  let bb = 0;
  let wn = 0;
  let bn = 0;
  let wbSq = -1;
  let bbSq = -1;
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p || p.kind === 'k') continue;
    if (p.kind === 'p' || p.kind === 'r' || p.kind === 'q') return false;
    if (p.kind === 'b') {
      if (p.color === 'w') { wb++; wbSq = sq; }
      else { bb++; bbSq = sq; }
    } else if (p.kind === 'n') {
      if (p.color === 'w') wn++;
      else bn++;
    }
  }
  const total = wb + bb + wn + bn;
  if (total <= 1) return true;
  if (total === 2 && wb === 1 && bb === 1) {
    const wLight = (sqFile(wbSq) + sqRank(wbSq)) % 2 === 1;
    const bLight = (sqFile(bbSq) + sqRank(bbSq)) % 2 === 1;
    return wLight === bLight;
  }
  return false;
}

/** FIDE timeout helper: returns true if `color` still has material that can theoretically force or construct mate. */
export function hasMatingMaterial(pos: Position, color: Color): boolean {
  let bishops = 0;
  let knights = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p || p.color !== color || p.kind === 'k') continue;
    if (p.kind === 'p' || p.kind === 'r' || p.kind === 'q') return true;
    if (p.kind === 'b') bishops++;
    if (p.kind === 'n') knights++;
  }
  return bishops + knights >= 2;
}

export function gameStatus(pos: Position): GameStatus {
  const moves = legalMoves(pos);
  if (moves.length === 0) {
    if (inCheck(pos)) {
      return { kind: 'Checkmate', winner: oppositeColor(pos.sideToMove) };
    }
    return { kind: 'Draw', reason: 'Stalemate' };
  }
  if (pos.halfmoveClock >= 100) return { kind: 'Draw', reason: 'FiftyMoveRule' };
  if (isThreefoldRepetition(pos)) return { kind: 'Draw', reason: 'ThreefoldRepetition' };
  if (isInsufficientMaterial(pos)) return { kind: 'Draw', reason: 'InsufficientMaterial' };
  return { kind: 'Ongoing' };
}

export function moveToSan(pos: Position, mv: Move): string {
  const mover = pos.board[mv.from]!;
  let san = '';

  if (mv.isCastle) {
    san = sqFile(mv.to) === 6 ? 'O-O' : 'O-O-O';
  } else if (mover.kind === 'p') {
    if (mv.isCapture) san += String.fromCharCode(97 + sqFile(mv.from)) + 'x';
    san += toAlgebraic(mv.to);
    if (mv.promotion) san += '=' + mv.promotion.toUpperCase();
  } else {
    san += mover.kind.toUpperCase();
    const others = legalMoves(pos).filter(
      (m) =>
        m.from !== mv.from &&
        m.to === mv.to &&
        pos.board[m.from]?.kind === mover.kind
    );
    if (others.length > 0) {
      const sameFile = others.some((m) => sqFile(m.from) === sqFile(mv.from));
      const sameRank = others.some((m) => sqRank(m.from) === sqRank(mv.from));
      if (!sameFile) san += String.fromCharCode(97 + sqFile(mv.from));
      else if (!sameRank) san += String(1 + sqRank(mv.from));
      else san += toAlgebraic(mv.from);
    }
    if (mv.isCapture) san += 'x';
    san += toAlgebraic(mv.to);
  }

  const after = makeMove(pos, mv);
  if (inCheck(after)) {
    san += legalMoves(after).length === 0 ? '#' : '+';
  }
  return san;
}

export function parseSan(pos: Position, token: string): Move | null {
  const cleaned = token.replace(/[+#!?]+$/g, '');
  for (const mv of legalMoves(pos)) {
    const san = moveToSan(pos, mv).replace(/[+#]+$/g, '');
    if (san === cleaned) return mv;
  }
  return null;
}

export function perft(pos: Position, depth: number): number {
  if (depth === 0) return 1;
  const moves = legalMoves(pos);
  if (depth === 1) return moves.length;
  let total = 0;
  for (const mv of moves) {
    total += perft(makeMove(pos, mv), depth - 1);
  }
  return total;
}

export function perftDivide(pos: Position, depth: number): { uci: string; san: string; nodes: number }[] {
  const moves = legalMoves(pos);
  return moves.map((mv) => ({
    uci: moveUci(mv),
    san: moveToSan(pos, mv),
    nodes: depth <= 1 ? 1 : perft(makeMove(pos, mv), depth - 1),
  }));
}

export interface PgnValidationResult {
  valid: boolean;
  plies: number;
  resultTag: string | null;
  finalPosition?: Position;
  error?: string;
}

export function validatePgn(pgn: string): PgnValidationResult {
  let startFen: string | null = null;
  const movetextLines: string[] = [];

  for (const line of pgn.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      const m = trimmed.match(/^\[FEN\s+"([^"]+)"\]$/);
      if (m) startFen = m[1];
    } else if (trimmed.length > 0) {
      movetextLines.push(trimmed);
    }
  }

  let pos: Position;
  if (startFen) {
    const parsed = parseFen(startFen);
    if (!parsed.ok) {
      return { valid: false, plies: 0, resultTag: null, error: `Invalid PGN FEN header: ${parsed.error}` };
    }
    pos = parsed.position;
  } else {
    pos = startPosition();
  }

  // Strip comments and variations
  const raw = movetextLines.join(' ');
  let cleaned = '';
  let braceDepth = 0;
  let parenDepth = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '(' && braceDepth === 0) parenDepth++;
    else if (ch === ')' && braceDepth === 0) parenDepth = Math.max(0, parenDepth - 1);
    else if (braceDepth === 0 && parenDepth === 0) cleaned += ch;
  }

  const tokens = cleaned
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !t.startsWith('$'))
    .map((t) => {
      const dot = t.lastIndexOf('.');
      if (dot !== -1 && /^[0-9.]+$/.test(t.slice(0, dot))) {
        return t.slice(dot + 1);
      }
      return t;
    })
    .filter((t) => t.length > 0);

  let plies = 0;
  let resultTag: string | null = null;
  for (const tok of tokens) {
    if (tok === '1-0' || tok === '0-1' || tok === '1/2-1/2' || tok === '*') {
      resultTag = tok;
      break;
    }
    const mv = parseSan(pos, tok);
    if (!mv) {
      return {
        valid: false,
        plies,
        resultTag: null,
        error: `Ply ${plies + 1}: Illegal or unrecognized SAN move '${tok}' (FEN: ${toFen(pos)})`,
      };
    }
    pos = makeMove(pos, mv);
    plies++;
  }

  return { valid: true, plies, resultTag, finalPosition: pos };
}
