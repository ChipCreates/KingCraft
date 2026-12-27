import { kingSquare, PieceKind, Position, sqFile, sqRank, toAlgebraic } from './core';

export const PIECE_VALUES: Record<PieceKind, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0,
};

const PHASE_WEIGHTS: Record<PieceKind, number> = {
  p: 0,
  n: 1,
  b: 1,
  r: 2,
  q: 4,
  k: 0,
};

const MAX_PHASE = 24;
const BISHOP_PAIR_BONUS = 30;
const DOUBLED_PAWN_PENALTY = 14;
const ISOLATED_PAWN_PENALTY = 16;
const CONNECTED_PAWN_BONUS = 8;

const PASSED_PAWN_MG = [0, 5, 10, 20, 35, 60, 100, 0];
const PASSED_PAWN_EG = [0, 10, 20, 40, 70, 115, 180, 0];

const ROOK_OPEN_FILE_BONUS = 22;
const ROOK_SEMI_OPEN_FILE_BONUS = 12;
const QUEEN_OPEN_FILE_BONUS = 8;
const ROOK_SEVENTH_RANK_BONUS = 20;

const SHIELD_PAWN_CLOSE_BONUS = 16;
const SHIELD_PAWN_FAR_BONUS = 8;
const KING_OPEN_FILE_PENALTY = 18;
const KING_SEMI_OPEN_FILE_PENALTY = 10;

export interface EvalTerms {
  material: number;
  pieceSquare: number;
  mobility: number;
  pawnStructure: number;
  kingSafety: number;
  fileControl: number;
}

export interface PositionFeatures {
  openFiles: number[];
  semiOpenFilesWhite: number[];
  semiOpenFilesBlack: number[];
  passedPawnsWhite: string[];
  passedPawnsBlack: string[];
  whiteKingPressure: number;
  blackKingPressure: number;
}

export interface EvalBreakdown {
  whiteCp: number;
  sideToMoveCp: number;
  phase: number;
  terms: EvalTerms;
  features: PositionFeatures;
}

export function sumEvalTerms(t: EvalTerms): number {
  return (
    t.material +
    t.pieceSquare +
    t.mobility +
    t.pawnStructure +
    t.kingSafety +
    t.fileControl
  );
}

const PAWN_MG = [
  0, 0, 0, 0, 0, 0, 0, 0,
  50, 50, 50, 50, 50, 50, 50, 50,
  12, 12, 22, 32, 32, 22, 12, 12,
  6, 6, 12, 26, 26, 12, 6, 6,
  0, 0, 4, 22, 22, 4, 0, 0,
  4, -4, -8, 2, 2, -8, -4, 4,
  6, 10, 10, -20, -20, 10, 10, 6,
  0, 0, 0, 0, 0, 0, 0, 0,
];

const PAWN_EG = [
  0, 0, 0, 0, 0, 0, 0, 0,
  80, 80, 80, 80, 80, 80, 80, 80,
  50, 50, 50, 50, 50, 50, 50, 50,
  30, 30, 30, 30, 30, 30, 30, 30,
  16, 16, 16, 16, 16, 16, 16, 16,
  8, 8, 8, 8, 8, 8, 8, 8,
  4, 4, 4, 4, 4, 4, 4, 4,
  0, 0, 0, 0, 0, 0, 0, 0,
];

const KNIGHT_MG = [
  -45, -35, -25, -25, -25, -25, -35, -45,
  -35, -15, 0, 5, 5, 0, -15, -35,
  -25, 5, 14, 18, 18, 14, 5, -25,
  -25, 8, 18, 24, 24, 18, 8, -25,
  -25, 5, 16, 22, 22, 16, 5, -25,
  -25, 6, 12, 16, 16, 12, 6, -25,
  -35, -15, 0, 4, 4, 0, -15, -35,
  -45, -35, -25, -25, -25, -25, -35, -45,
];

const KNIGHT_EG = [
  -40, -30, -20, -20, -20, -20, -30, -40,
  -30, -15, 0, 4, 4, 0, -15, -30,
  -20, 2, 12, 16, 16, 12, 2, -20,
  -20, 4, 16, 20, 20, 16, 4, -20,
  -20, 4, 16, 20, 20, 16, 4, -20,
  -20, 2, 12, 16, 16, 12, 2, -20,
  -30, -15, 0, 4, 4, 0, -15, -30,
  -40, -30, -20, -20, -20, -20, -30, -40,
];

const BISHOP_MG = [
  -20, -10, -10, -10, -10, -10, -10, -20,
  -10, 2, 0, 0, 0, 0, 2, -10,
  -10, 4, 8, 12, 12, 8, 4, -10,
  -10, 6, 10, 14, 14, 10, 6, -10,
  -10, 4, 12, 14, 14, 12, 4, -10,
  -10, 10, 10, 10, 10, 10, 10, -10,
  -10, 8, 0, 0, 0, 0, 8, -10,
  -20, -10, -10, -10, -10, -10, -10, -20,
];

const BISHOP_EG = [
  -16, -8, -8, -8, -8, -8, -8, -16,
  -8, 0, 2, 2, 2, 2, 0, -8,
  -8, 2, 8, 10, 10, 8, 2, -8,
  -8, 2, 10, 12, 12, 10, 2, -8,
  -8, 2, 10, 12, 12, 10, 2, -8,
  -8, 2, 8, 10, 10, 8, 2, -8,
  -8, 0, 2, 2, 2, 2, 0, -8,
  -16, -8, -8, -8, -8, -8, -8, -16,
];

const ROOK_MG = [
  0, 0, 2, 4, 4, 2, 0, 0,
  6, 12, 12, 12, 12, 12, 12, 6,
  -4, 0, 0, 0, 0, 0, 0, -4,
  -4, 0, 0, 0, 0, 0, 0, -4,
  -4, 0, 0, 0, 0, 0, 0, -4,
  -4, 0, 0, 0, 0, 0, 0, -4,
  -4, 0, 0, 0, 0, 0, 0, -4,
  0, 0, 2, 8, 8, 2, 0, 0,
];

const ROOK_EG = [
  6, 6, 6, 6, 6, 6, 6, 6,
  10, 10, 10, 10, 10, 10, 10, 10,
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 2, 2, 0, 0, 0,
];

const QUEEN_MG = [
  -20, -10, -10, -5, -5, -10, -10, -20,
  -10, 0, 0, 0, 0, 0, 0, -10,
  -10, 0, 5, 5, 5, 5, 0, -10,
  -5, 0, 5, 8, 8, 5, 0, -5,
  -5, 0, 5, 8, 8, 5, 0, -5,
  -10, 2, 5, 5, 5, 5, 2, -10,
  -10, 0, 2, 0, 0, 2, 0, -10,
  -20, -10, -10, -5, -5, -10, -10, -20,
];

const QUEEN_EG = [
  -16, -8, -8, -4, -4, -8, -8, -16,
  -8, 0, 0, 0, 0, 0, 0, -8,
  -8, 0, 6, 6, 6, 6, 0, -8,
  -4, 0, 6, 10, 10, 6, 0, -4,
  -4, 0, 6, 10, 10, 6, 0, -4,
  -8, 0, 6, 6, 6, 6, 0, -8,
  -8, 0, 0, 0, 0, 0, 0, -8,
  -16, -8, -8, -4, -4, -8, -8, -16,
];

const KING_MG = [
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -20, -30, -30, -40, -40, -30, -30, -20,
  -10, -20, -20, -20, -20, -20, -20, -10,
  18, 20, 0, 0, 0, 0, 20, 18,
  22, 30, 10, 0, 0, 10, 30, 22,
];

const KING_EG = [
  -36, -24, -18, -14, -14, -18, -24, -36,
  -24, -8, 0, 4, 4, 0, -8, -24,
  -18, 0, 14, 18, 18, 14, 0, -18,
  -14, 4, 18, 24, 24, 18, 4, -14,
  -14, 4, 18, 24, 24, 18, 4, -14,
  -18, 0, 14, 18, 18, 14, 0, -18,
  -24, -8, 0, 4, 4, 0, -8, -24,
  -36, -24, -18, -14, -14, -18, -24, -36,
];

const PST_MG: Record<PieceKind, number[]> = {
  p: PAWN_MG, n: KNIGHT_MG, b: BISHOP_MG, r: ROOK_MG, q: QUEEN_MG, k: KING_MG,
};
const PST_EG: Record<PieceKind, number[]> = {
  p: PAWN_EG, n: KNIGHT_EG, b: BISHOP_EG, r: ROOK_EG, q: QUEEN_EG, k: KING_EG,
};

function taper(mg: number, eg: number, phase: number): number {
  return Math.trunc((mg * phase + eg * (MAX_PHASE - phase)) / MAX_PHASE);
}

function kingZoneSet(ksq: number): Set<number> {
  const s = new Set<number>([ksq]);
  const kf = sqFile(ksq);
  const kr = sqRank(ksq);
  for (let df = -1; df <= 1; df++) {
    for (let dr = -1; dr <= 1; dr++) {
      const f = kf + df;
      const r = kr + dr;
      if (f >= 0 && f < 8 && r >= 0 && r < 8) s.add(r * 8 + f);
    }
  }
  return s;
}

const KNIGHT_DELTAS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
] as const;
const DIAG_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const ORTHO_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/** Exact TypeScript mirror of `crates/chess-engine/src/eval.rs`. */
export function evaluate(pos: Position): EvalBreakdown {
  let phase = 0;
  let material = 0;
  let wBishops = 0;
  let bBishops = 0;
  let pstMg = 0;
  let pstEg = 0;

  const wPawnFiles = new Array(8).fill(0);
  const bPawnFiles = new Array(8).fill(0);
  const wPawnSqs: number[] = [];
  const bPawnSqs: number[] = [];
  const wPawnAtk = new Uint8Array(64);
  const bPawnAtk = new Uint8Array(64);

  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p) continue;
    const sign = p.color === 'w' ? 1 : -1;
    phase += PHASE_WEIGHTS[p.kind];
    material += sign * PIECE_VALUES[p.kind];
    if (p.kind === 'b') {
      if (p.color === 'w') wBishops++;
      else bBishops++;
    }
    const f = sqFile(sq);
    const r = sqRank(sq);
    const visRank = p.color === 'w' ? 7 - r : r;
    const idx = visRank * 8 + f;
    pstMg += sign * PST_MG[p.kind][idx];
    pstEg += sign * PST_EG[p.kind][idx];

    if (p.kind === 'p') {
      if (p.color === 'w') {
        wPawnFiles[f]++;
        wPawnSqs.push(sq);
        if (r + 1 < 8) {
          if (f > 0) wPawnAtk[(r + 1) * 8 + (f - 1)] = 1;
          if (f < 7) wPawnAtk[(r + 1) * 8 + (f + 1)] = 1;
        }
      } else {
        bPawnFiles[f]++;
        bPawnSqs.push(sq);
        if (r - 1 >= 0) {
          if (f > 0) bPawnAtk[(r - 1) * 8 + (f - 1)] = 1;
          if (f < 7) bPawnAtk[(r - 1) * 8 + (f + 1)] = 1;
        }
      }
    }
  }

  if (wBishops >= 2) material += BISHOP_PAIR_BONUS;
  if (bBishops >= 2) material -= BISHOP_PAIR_BONUS;
  phase = Math.min(phase, MAX_PHASE);

  const pieceSquare = taper(pstMg, pstEg, phase);

  // Mobility + King Ring Pressure
  const wKingSq = kingSquare(pos, 'w');
  const bKingSq = kingSquare(pos, 'b');
  const wKingZone = kingZoneSet(wKingSq);
  const bKingZone = kingZoneSet(bKingSq);

  let mobility = 0;
  let whiteKingPressure = 0;
  let blackKingPressure = 0;

  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p || p.kind === 'p' || p.kind === 'k') continue;
    const sign = p.color === 'w' ? 1 : -1;
    const enemyPawnAtk = p.color === 'w' ? bPawnAtk : wPawnAtk;
    const targetZone = p.color === 'w' ? bKingZone : wKingZone;
    const sf = sqFile(sq);
    const sr = sqRank(sq);

    let safeMoves = 0;
    let zoneHits = 0;

    const visit = (to: number) => {
      const occ = pos.board[to];
      if ((!occ || occ.color !== p.color) && enemyPawnAtk[to] === 0) {
        safeMoves++;
      }
      if (targetZone.has(to)) zoneHits++;
    };

    if (p.kind === 'n') {
      for (const [df, dr] of KNIGHT_DELTAS) {
        const f = sf + df;
        const r = sr + dr;
        if (f >= 0 && f < 8 && r >= 0 && r < 8) visit(r * 8 + f);
      }
      mobility += sign * (safeMoves - 4) * 4;
      if (p.color === 'w') blackKingPressure += zoneHits * 2;
      else whiteKingPressure += zoneHits * 2;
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
          visit(to);
          if (pos.board[to]) break;
          f += df;
          r += dr;
        }
      }
      if (p.kind === 'b') {
        mobility += sign * (safeMoves - 5) * 4;
        if (p.color === 'w') blackKingPressure += zoneHits * 2;
        else whiteKingPressure += zoneHits * 2;
      } else if (p.kind === 'r') {
        mobility += sign * (safeMoves - 6) * 3;
        if (p.color === 'w') blackKingPressure += zoneHits * 3;
        else whiteKingPressure += zoneHits * 3;
      } else {
        mobility += sign * (safeMoves - 10) * 2;
        if (p.color === 'w') blackKingPressure += zoneHits * 5;
        else whiteKingPressure += zoneHits * 5;
      }
    }
  }

  // Pawn structure & Passed Pawns
  let pawnMg = 0;
  let pawnEg = 0;
  const passedPawnsWhite: string[] = [];
  const passedPawnsBlack: string[] = [];

  for (let f = 0; f < 8; f++) {
    if (wPawnFiles[f] > 1) {
      const pen = (wPawnFiles[f] - 1) * DOUBLED_PAWN_PENALTY;
      pawnMg -= pen;
      pawnEg -= pen;
    }
    if (bPawnFiles[f] > 1) {
      const pen = (bPawnFiles[f] - 1) * DOUBLED_PAWN_PENALTY;
      pawnMg += pen;
      pawnEg += pen;
    }
  }

  for (const sq of wPawnSqs) {
    const f = sqFile(sq);
    const r = sqRank(sq);
    const adj = (f > 0 ? wPawnFiles[f - 1] : 0) + (f < 7 ? wPawnFiles[f + 1] : 0);
    if (adj === 0) {
      pawnMg -= ISOLATED_PAWN_PENALTY;
      pawnEg -= ISOLATED_PAWN_PENALTY;
    }
    if (wPawnAtk[sq] === 1) {
      pawnMg += CONNECTED_PAWN_BONUS;
      pawnEg += CONNECTED_PAWN_BONUS;
    }
    const blocked = bPawnSqs.some((bsq) => sqRank(bsq) > r && Math.abs(sqFile(bsq) - f) <= 1);
    if (!blocked) {
      pawnMg += PASSED_PAWN_MG[r];
      pawnEg += PASSED_PAWN_EG[r];
      passedPawnsWhite.push(toAlgebraic(sq));
    }
  }

  for (const sq of bPawnSqs) {
    const f = sqFile(sq);
    const r = sqRank(sq);
    const adj = (f > 0 ? bPawnFiles[f - 1] : 0) + (f < 7 ? bPawnFiles[f + 1] : 0);
    if (adj === 0) {
      pawnMg += ISOLATED_PAWN_PENALTY;
      pawnEg += ISOLATED_PAWN_PENALTY;
    }
    if (bPawnAtk[sq] === 1) {
      pawnMg -= CONNECTED_PAWN_BONUS;
      pawnEg -= CONNECTED_PAWN_BONUS;
    }
    const blocked = wPawnSqs.some((wsq) => sqRank(wsq) < r && Math.abs(sqFile(wsq) - f) <= 1);
    if (!blocked) {
      const relRank = 7 - r;
      pawnMg -= PASSED_PAWN_MG[relRank];
      pawnEg -= PASSED_PAWN_EG[relRank];
      passedPawnsBlack.push(toAlgebraic(sq));
    }
  }

  const pawnStructure = taper(pawnMg, pawnEg, phase);

  // Open / Semi-Open Files + Rook on 7th
  const openFiles: number[] = [];
  const semiOpenFilesWhite: number[] = [];
  const semiOpenFilesBlack: number[] = [];
  let fileControl = 0;

  for (let f = 0; f < 8; f++) {
    const hasW = wPawnFiles[f] > 0;
    const hasB = bPawnFiles[f] > 0;
    if (!hasW && !hasB) openFiles.push(f);
    else if (!hasW && hasB) semiOpenFilesWhite.push(f);
    else if (hasW && !hasB) semiOpenFilesBlack.push(f);

    let wR = 0;
    let bR = 0;
    let wQ = 0;
    let bQ = 0;
    for (let r = 0; r < 8; r++) {
      const p = pos.board[r * 8 + f];
      if (!p) continue;
      if (p.kind === 'r') {
        if (p.color === 'w') wR++;
        else bR++;
      } else if (p.kind === 'q') {
        if (p.color === 'w') wQ++;
        else bQ++;
      }
    }
    if (!hasW && !hasB) {
      fileControl += (wR - bR) * ROOK_OPEN_FILE_BONUS;
      fileControl += (wQ - bQ) * QUEEN_OPEN_FILE_BONUS;
    } else {
      if (!hasW) fileControl += wR * ROOK_SEMI_OPEN_FILE_BONUS;
      if (!hasB) fileControl -= bR * ROOK_SEMI_OPEN_FILE_BONUS;
    }
  }

  for (let f = 0; f < 8; f++) {
    const p7 = pos.board[6 * 8 + f];
    if (p7 && p7.color === 'w' && p7.kind === 'r') fileControl += ROOK_SEVENTH_RANK_BONUS;
    const p2 = pos.board[1 * 8 + f];
    if (p2 && p2.color === 'b' && p2.kind === 'r') fileControl -= ROOK_SEVENTH_RANK_BONUS;
  }

  // King Safety
  const singleKingSafety = (ksq: number, color: 'w' | 'b') => {
    const kf = sqFile(ksq);
    const kr = sqRank(ksq);
    const dir = color === 'w' ? 1 : -1;
    const ownFiles = color === 'w' ? wPawnFiles : bPawnFiles;
    const enemyFiles = color === 'w' ? bPawnFiles : wPawnFiles;
    let s = 0;
    for (let df = -1; df <= 1; df++) {
      const f = kf + df;
      if (f < 0 || f > 7) continue;
      const hasOwn = ownFiles[f] > 0;
      const hasEnemy = enemyFiles[f] > 0;
      if (!hasOwn && !hasEnemy) s -= KING_OPEN_FILE_PENALTY;
      else if (!hasOwn) s -= KING_SEMI_OPEN_FILE_PENALTY;

      const r1 = kr + dir;
      const r2 = kr + dir * 2;
      const p1 = r1 >= 0 && r1 < 8 ? pos.board[r1 * 8 + f] : null;
      const p2 = r2 >= 0 && r2 < 8 ? pos.board[r2 * 8 + f] : null;
      if (p1 && p1.color === color && p1.kind === 'p') s += SHIELD_PAWN_CLOSE_BONUS;
      else if (p2 && p2.color === color && p2.kind === 'p') s += SHIELD_PAWN_FAR_BONUS;
    }
    return s;
  };

  let kingSafety = 0;
  if (phase > 0) {
    const wSafe = singleKingSafety(wKingSq, 'w') - whiteKingPressure * 3;
    const bSafe = singleKingSafety(bKingSq, 'b') - blackKingPressure * 3;
    kingSafety = Math.trunc(((wSafe - bSafe) * phase) / MAX_PHASE);
  }

  const terms: EvalTerms = {
    material,
    pieceSquare,
    mobility,
    pawnStructure,
    kingSafety,
    fileControl,
  };
  const whiteCp = sumEvalTerms(terms);
  const sideToMoveCp = pos.sideToMove === 'w' ? whiteCp : -whiteCp;

  return {
    whiteCp,
    sideToMoveCp,
    phase,
    terms,
    features: {
      openFiles,
      semiOpenFilesWhite,
      semiOpenFilesBlack,
      passedPawnsWhite,
      passedPawnsBlack,
      whiteKingPressure,
      blackKingPressure,
    },
  };
}
