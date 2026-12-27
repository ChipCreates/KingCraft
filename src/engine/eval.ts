import {
  CASTLE_BK,
  CASTLE_BQ,
  CASTLE_WK,
  CASTLE_WQ,
  kingSquare,
  PieceKind,
  Position,
  sqFile,
  sqRank,
  toAlgebraic,
} from './core';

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
const BACKWARD_PAWN_MG = 12;
const BACKWARD_PAWN_EG = 10;
const CONNECTED_PAWN_BONUS = 8;

const PASSED_PAWN_MG = [0, 5, 10, 20, 35, 60, 100, 0];
const PASSED_PAWN_EG = [0, 10, 20, 40, 70, 115, 180, 0];

const KNIGHT_OUTPOST_MG = 22;
const KNIGHT_OUTPOST_EG = 14;
const KNIGHT_OUTPOST_CENTER_MG = 8;
const KNIGHT_OUTPOST_CENTER_EG = 4;

const ROOK_OPEN_FILE_BONUS = 22;
const ROOK_SEMI_OPEN_FILE_BONUS = 12;
const QUEEN_OPEN_FILE_BONUS = 8;
const ROOK_SEVENTH_RANK_BONUS = 20;

const SHIELD_PAWN_CLOSE_BONUS = 16;
const SHIELD_PAWN_FAR_BONUS = 8;
const KING_OPEN_FILE_PENALTY = 18;
const KING_SEMI_OPEN_FILE_PENALTY = 10;
const UNCASTLED_CENTER_KING_PENALTY = 32;
const FIANCHETTO_HOLE_PENALTY = 18;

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

function centerManhattan(f: number, r: number): number {
  const df = Math.max(3 - f, f - 4);
  const dr = Math.max(3 - r, r - 4);
  return df + dr;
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

/** Exact TypeScript mirror of `crates/chess-engine/src/eval.rs` (Phase D GM Eval). */
export function evaluate(pos: Position): EvalBreakdown {
  let phase = 0;
  let material = 0;
  let wNonKingMat = 0;
  let bNonKingMat = 0;
  let wBishops = 0;
  let bBishops = 0;
  let wLightBishop = false;
  let wDarkBishop = false;
  let bLightBishop = false;
  let bDarkBishop = false;
  let wQueens = 0;
  let bQueens = 0;
  let pstMg = 0;
  let pstEg = 0;

  const wPawnFiles = new Array(8).fill(0);
  const bPawnFiles = new Array(8).fill(0);
  const wPawnSqs: number[] = [];
  const bPawnSqs: number[] = [];
  const wKnightSqs: number[] = [];
  const bKnightSqs: number[] = [];
  const wPawnAtk = new Uint8Array(64);
  const bPawnAtk = new Uint8Array(64);

  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p) continue;
    const isWhite = p.color === 'w';
    const sign = isWhite ? 1 : -1;
    const val = PIECE_VALUES[p.kind];
    phase += PHASE_WEIGHTS[p.kind];
    material += sign * val;
    if (isWhite) wNonKingMat += val;
    else bNonKingMat += val;

    const f = sqFile(sq);
    const r = sqRank(sq);
    if (p.kind === 'b') {
      const isLight = ((f + r) & 1) === 1;
      if (isWhite) {
        wBishops++;
        if (isLight) wLightBishop = true;
        else wDarkBishop = true;
      } else {
        bBishops++;
        if (isLight) bLightBishop = true;
        else bDarkBishop = true;
      }
    } else if (p.kind === 'q') {
      if (isWhite) wQueens++;
      else bQueens++;
    } else if (p.kind === 'n') {
      if (isWhite) wKnightSqs.push(sq);
      else bKnightSqs.push(sq);
    }

    const visRank = isWhite ? 7 - r : r;
    const idx = visRank * 8 + f;
    pstMg += sign * PST_MG[p.kind][idx];
    pstEg += sign * PST_EG[p.kind][idx];

    if (p.kind === 'p') {
      if (isWhite) {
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

  // Knight Outpost Bonus (rank 4..6, defended by own pawn, unattackable by enemy pawns on adjacent files)
  for (const sq of wKnightSqs) {
    const f = sqFile(sq);
    const r = sqRank(sq);
    if (r >= 3 && r <= 5 && wPawnAtk[sq] === 1) {
      const canBeAttacked = bPawnSqs.some(
        (bsq) => sqRank(bsq) > r && Math.abs(sqFile(bsq) - f) === 1
      );
      if (!canBeAttacked) {
        pstMg += KNIGHT_OUTPOST_MG + (f >= 2 && f <= 5 ? KNIGHT_OUTPOST_CENTER_MG : 0);
        pstEg += KNIGHT_OUTPOST_EG + (f >= 2 && f <= 5 ? KNIGHT_OUTPOST_CENTER_EG : 0);
      }
    }
  }
  for (const sq of bKnightSqs) {
    const f = sqFile(sq);
    const r = sqRank(sq);
    if (r >= 2 && r <= 4 && bPawnAtk[sq] === 1) {
      const canBeAttacked = wPawnSqs.some(
        (wsq) => sqRank(wsq) < r && Math.abs(sqFile(wsq) - f) === 1
      );
      if (!canBeAttacked) {
        pstMg -= KNIGHT_OUTPOST_MG + (f >= 2 && f <= 5 ? KNIGHT_OUTPOST_CENTER_MG : 0);
        pstEg -= KNIGHT_OUTPOST_EG + (f >= 2 && f <= 5 ? KNIGHT_OUTPOST_CENTER_EG : 0);
      }
    }
  }

  const wKingSq = kingSquare(pos, 'w');
  const bKingSq = kingSquare(pos, 'b');
  const wkf = sqFile(wKingSq);
  const wkr = sqRank(wKingSq);
  const bkf = sqFile(bKingSq);
  const bkr = sqRank(bKingSq);

  // Endgame Mop-Up Term: drive losing king to edges/corners & close king-to-king distance
  let mopUp = 0;
  if (phase <= 6) {
    const kingManhattan = Math.abs(wkf - bkf) + Math.abs(wkr - bkr);
    if (wNonKingMat >= 400 && wNonKingMat - bNonKingMat >= 400 && bNonKingMat <= 200) {
      mopUp += centerManhattan(bkf, bkr) * 14 + (14 - kingManhattan) * 8;
    } else if (bNonKingMat >= 400 && bNonKingMat - wNonKingMat >= 400 && wNonKingMat <= 200) {
      mopUp -= centerManhattan(wkf, wkr) * 14 + (14 - kingManhattan) * 8;
    }
  }

  let pieceSquare = taper(pstMg, pstEg, phase) + mopUp;

  // Mobility + King Ring Pressure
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

  // Pawn structure & Passed Pawns (including king proximity, blockade, protected, connected, backward)
  let pawnMg = 0;
  let pawnEg = 0;
  const passedPawnsWhite: string[] = [];
  const passedPawnsBlack: string[] = [];
  const wPassedSqs: number[] = [];
  const bPassedSqs: number[] = [];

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
    } else if (wPawnAtk[sq] === 0 && r < 7) {
      const hasSupportBehind = wPawnSqs.some(
        (osq) => Math.abs(sqFile(osq) - f) === 1 && sqRank(osq) <= r
      );
      if (!hasSupportBehind && bPawnAtk[(r + 1) * 8 + f] === 1) {
        pawnMg -= BACKWARD_PAWN_MG;
        pawnEg -= BACKWARD_PAWN_EG;
      }
    }

    if (wPawnAtk[sq] === 1) {
      pawnMg += CONNECTED_PAWN_BONUS;
      pawnEg += CONNECTED_PAWN_BONUS;
    }
    const blockedByEnemyPawn = bPawnSqs.some(
      (bsq) => sqRank(bsq) > r && Math.abs(sqFile(bsq) - f) <= 1
    );
    if (!blockedByEnemyPawn) {
      let mgBonus = PASSED_PAWN_MG[r];
      let egBonus = PASSED_PAWN_EG[r];
      if (wPawnAtk[sq] === 1) {
        mgBonus += 12;
        egBonus += 22;
      }
      if (r < 7) {
        const stopSq = (r + 1) * 8 + f;
        const stopOcc = pos.board[stopSq];
        if (stopOcc && stopOcc.color === 'b') {
          mgBonus -= Math.trunc((PASSED_PAWN_MG[r] * 25) / 100);
          egBonus -= Math.trunc((PASSED_PAWN_EG[r] * 35) / 100);
        }
        if (r >= 3) {
          const ownDist = Math.max(Math.abs(wkf - f), Math.abs(wkr - (r + 1)));
          const enemyDist = Math.max(Math.abs(bkf - f), Math.abs(bkr - (r + 1)));
          egBonus += (enemyDist * 5 - ownDist * 2) * (r - 2);
        }
      }
      pawnMg += mgBonus;
      pawnEg += egBonus;
      passedPawnsWhite.push(toAlgebraic(sq));
      wPassedSqs.push(sq);
    }
  }

  for (const sq of bPawnSqs) {
    const f = sqFile(sq);
    const r = sqRank(sq);
    const adj = (f > 0 ? bPawnFiles[f - 1] : 0) + (f < 7 ? bPawnFiles[f + 1] : 0);
    if (adj === 0) {
      pawnMg += ISOLATED_PAWN_PENALTY;
      pawnEg += ISOLATED_PAWN_PENALTY;
    } else if (bPawnAtk[sq] === 0 && r > 0) {
      const hasSupportBehind = bPawnSqs.some(
        (osq) => Math.abs(sqFile(osq) - f) === 1 && sqRank(osq) >= r
      );
      if (!hasSupportBehind && wPawnAtk[(r - 1) * 8 + f] === 1) {
        pawnMg += BACKWARD_PAWN_MG;
        pawnEg += BACKWARD_PAWN_EG;
      }
    }

    if (bPawnAtk[sq] === 1) {
      pawnMg -= CONNECTED_PAWN_BONUS;
      pawnEg -= CONNECTED_PAWN_BONUS;
    }
    const blockedByEnemyPawn = wPawnSqs.some(
      (wsq) => sqRank(wsq) < r && Math.abs(sqFile(wsq) - f) <= 1
    );
    if (!blockedByEnemyPawn) {
      const relRank = 7 - r;
      let mgBonus = PASSED_PAWN_MG[relRank];
      let egBonus = PASSED_PAWN_EG[relRank];
      if (bPawnAtk[sq] === 1) {
        mgBonus += 12;
        egBonus += 22;
      }
      if (r > 0) {
        const stopSq = (r - 1) * 8 + f;
        const stopOcc = pos.board[stopSq];
        if (stopOcc && stopOcc.color === 'w') {
          mgBonus -= Math.trunc((PASSED_PAWN_MG[relRank] * 25) / 100);
          egBonus -= Math.trunc((PASSED_PAWN_EG[relRank] * 35) / 100);
        }
        if (relRank >= 3) {
          const ownDist = Math.max(Math.abs(bkf - f), Math.abs(bkr - (r - 1)));
          const enemyDist = Math.max(Math.abs(wkf - f), Math.abs(wkr - (r - 1)));
          egBonus += (enemyDist * 5 - ownDist * 2) * (relRank - 2);
        }
      }
      pawnMg -= mgBonus;
      pawnEg -= egBonus;
      passedPawnsBlack.push(toAlgebraic(sq));
      bPassedSqs.push(sq);
    }
  }

  // Connected passed pawns on the 5th/6th/7th ranks
  for (const sq of wPassedSqs) {
    const f = sqFile(sq);
    const r = sqRank(sq);
    if (r >= 4) {
      const hasAdjPassed = wPassedSqs.some(
        (osq) => Math.abs(sqFile(osq) - f) === 1 && Math.abs(sqRank(osq) - r) <= 1
      );
      if (hasAdjPassed) {
        pawnMg += r >= 5 ? 25 : 14;
        pawnEg += r >= 5 ? 55 : 30;
      }
    }
  }
  for (const sq of bPassedSqs) {
    const f = sqFile(sq);
    const r = sqRank(sq);
    const relRank = 7 - r;
    if (relRank >= 4) {
      const hasAdjPassed = bPassedSqs.some(
        (osq) => Math.abs(sqFile(osq) - f) === 1 && Math.abs(sqRank(osq) - r) <= 1
      );
      if (hasAdjPassed) {
        pawnMg -= relRank >= 5 ? 25 : 14;
        pawnEg -= relRank >= 5 ? 55 : 30;
      }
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

  // King Safety (pawn shield, open files, uncastled center king, fianchetto holes)
  const hasOwnPawnAt = (sq: number, color: 'w' | 'b') => {
    const p = pos.board[sq];
    return Boolean(p && p.color === color && p.kind === 'p');
  };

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

    if (color === 'w') {
      if (bQueens > 0 && (pos.castling & (CASTLE_WK | CASTLE_WQ)) === 0 && kr === 0 && (kf === 3 || kf === 4)) {
        s -= UNCASTLED_CENTER_KING_PENALTY;
      }
      if (kf >= 5 && kr <= 1 && !hasOwnPawnAt(14, 'w') && hasOwnPawnAt(22, 'w') && !wLightBishop && (bQueens > 0 || bLightBishop)) {
        s -= FIANCHETTO_HOLE_PENALTY;
      }
      if (kf <= 2 && kr <= 1 && !hasOwnPawnAt(9, 'w') && hasOwnPawnAt(17, 'w') && !wDarkBishop && (bQueens > 0 || bDarkBishop)) {
        s -= FIANCHETTO_HOLE_PENALTY;
      }
    } else {
      if (wQueens > 0 && (pos.castling & (CASTLE_BK | CASTLE_BQ)) === 0 && kr === 7 && (kf === 3 || kf === 4)) {
        s -= UNCASTLED_CENTER_KING_PENALTY;
      }
      if (kf >= 5 && kr >= 6 && !hasOwnPawnAt(54, 'b') && hasOwnPawnAt(46, 'b') && !bDarkBishop && (wQueens > 0 || wDarkBishop)) {
        s -= FIANCHETTO_HOLE_PENALTY;
      }
      if (kf <= 2 && kr >= 6 && !hasOwnPawnAt(49, 'b') && hasOwnPawnAt(41, 'b') && !bLightBishop && (wQueens > 0 || wLightBishop)) {
        s -= FIANCHETTO_HOLE_PENALTY;
      }
    }
    return s;
  };

  let kingSafety = 0;
  if (phase > 0) {
    const wSafe = singleKingSafety(wKingSq, 'w') - whiteKingPressure * 3;
    const bSafe = singleKingSafety(bKingSq, 'b') - blackKingPressure * 3;
    kingSafety = Math.trunc(((wSafe - bSafe) * phase) / MAX_PHASE);
  }

  // Opposite-Colored Bishops Endgame Scaling (phase == 2, exactly 1 bishop each on opposite colors)
  const isOppositeColoredBishops =
    phase === 2 &&
    wBishops === 1 &&
    bBishops === 1 &&
    ((wLightBishop && bDarkBishop) || (wDarkBishop && bLightBishop));

  if (isOppositeColoredBishops) {
    material = Math.trunc((material * 55) / 100);
    pieceSquare = Math.trunc((pieceSquare * 55) / 100);
    mobility = Math.trunc((mobility * 55) / 100);
    kingSafety = Math.trunc((kingSafety * 55) / 100);
    fileControl = Math.trunc((fileControl * 55) / 100);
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

// Reusable scratch buffers for zero-allocation fast evaluation inside search leaves/qnodes.
const FAST_W_PAWN_FILES = new Int8Array(8);
const FAST_B_PAWN_FILES = new Int8Array(8);
const FAST_W_PAWN_SQS = new Int8Array(16);
const FAST_B_PAWN_SQS = new Int8Array(16);
const FAST_W_KNIGHT_SQS = new Int8Array(10);
const FAST_B_KNIGHT_SQS = new Int8Array(10);
const FAST_W_PASSED_SQS = new Int8Array(16);
const FAST_B_PASSED_SQS = new Int8Array(16);
const FAST_W_PAWN_ATK = new Uint8Array(64);
const FAST_B_PAWN_ATK = new Uint8Array(64);

/**
 * Fast allocation-free mirror of `evaluate(pos).sideToMoveCp` (mirrors Rust `evaluate_fast`).
 * Produces the exact same centipawn integer as `evaluate(pos)` without allocating Sets or strings.
 */
export function evaluateFast(pos: Position): number {
  FAST_W_PAWN_FILES.fill(0);
  FAST_B_PAWN_FILES.fill(0);
  FAST_W_PAWN_ATK.fill(0);
  FAST_B_PAWN_ATK.fill(0);

  let wPawnCount = 0;
  let bPawnCount = 0;
  let wKnightCount = 0;
  let bKnightCount = 0;
  let wPassedCount = 0;
  let bPassedCount = 0;
  let phase = 0;
  let material = 0;
  let wNonKingMat = 0;
  let bNonKingMat = 0;
  let wBishops = 0;
  let bBishops = 0;
  let wLightBishop = false;
  let wDarkBishop = false;
  let bLightBishop = false;
  let bDarkBishop = false;
  let wQueens = 0;
  let bQueens = 0;
  let pstMg = 0;
  let pstEg = 0;
  let wKingSq = 0;
  let bKingSq = 0;

  const board = pos.board;
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p) continue;
    const isWhite = p.color === 'w';
    const sign = isWhite ? 1 : -1;
    const kind = p.kind;
    const val = PIECE_VALUES[kind];
    phase += PHASE_WEIGHTS[kind];
    material += sign * val;
    if (isWhite) wNonKingMat += val;
    else bNonKingMat += val;

    const f = sq & 7;
    const r = sq >> 3;
    if (kind === 'b') {
      const isLight = ((f + r) & 1) === 1;
      if (isWhite) {
        wBishops++;
        if (isLight) wLightBishop = true;
        else wDarkBishop = true;
      } else {
        bBishops++;
        if (isLight) bLightBishop = true;
        else bDarkBishop = true;
      }
    } else if (kind === 'q') {
      if (isWhite) wQueens++;
      else bQueens++;
    } else if (kind === 'n') {
      if (isWhite) {
        if (wKnightCount < 10) FAST_W_KNIGHT_SQS[wKnightCount++] = sq;
      } else {
        if (bKnightCount < 10) FAST_B_KNIGHT_SQS[bKnightCount++] = sq;
      }
    } else if (kind === 'k') {
      if (isWhite) wKingSq = sq;
      else bKingSq = sq;
    }

    const visRank = isWhite ? 7 - r : r;
    const idx = (visRank << 3) | f;
    pstMg += sign * PST_MG[kind][idx];
    pstEg += sign * PST_EG[kind][idx];

    if (kind === 'p') {
      if (isWhite) {
        FAST_W_PAWN_FILES[f]++;
        if (wPawnCount < 16) FAST_W_PAWN_SQS[wPawnCount++] = sq;
        if (r + 1 < 8) {
          if (f > 0) FAST_W_PAWN_ATK[((r + 1) << 3) | (f - 1)] = 1;
          if (f < 7) FAST_W_PAWN_ATK[((r + 1) << 3) | (f + 1)] = 1;
        }
      } else {
        FAST_B_PAWN_FILES[f]++;
        if (bPawnCount < 16) FAST_B_PAWN_SQS[bPawnCount++] = sq;
        if (r - 1 >= 0) {
          if (f > 0) FAST_B_PAWN_ATK[((r - 1) << 3) | (f - 1)] = 1;
          if (f < 7) FAST_B_PAWN_ATK[((r - 1) << 3) | (f + 1)] = 1;
        }
      }
    }
  }

  if (wBishops >= 2) material += BISHOP_PAIR_BONUS;
  if (bBishops >= 2) material -= BISHOP_PAIR_BONUS;
  if (phase > MAX_PHASE) phase = MAX_PHASE;

  for (let i = 0; i < wKnightCount; i++) {
    const sq = FAST_W_KNIGHT_SQS[i];
    const f = sq & 7;
    const r = sq >> 3;
    if (r >= 3 && r <= 5 && FAST_W_PAWN_ATK[sq] === 1) {
      let attacked = false;
      for (let j = 0; j < bPawnCount; j++) {
        const bsq = FAST_B_PAWN_SQS[j];
        if ((bsq >> 3) > r && Math.abs((bsq & 7) - f) === 1) {
          attacked = true;
          break;
        }
      }
      if (!attacked) {
        pstMg += KNIGHT_OUTPOST_MG + (f >= 2 && f <= 5 ? KNIGHT_OUTPOST_CENTER_MG : 0);
        pstEg += KNIGHT_OUTPOST_EG + (f >= 2 && f <= 5 ? KNIGHT_OUTPOST_CENTER_EG : 0);
      }
    }
  }
  for (let i = 0; i < bKnightCount; i++) {
    const sq = FAST_B_KNIGHT_SQS[i];
    const f = sq & 7;
    const r = sq >> 3;
    if (r >= 2 && r <= 4 && FAST_B_PAWN_ATK[sq] === 1) {
      let attacked = false;
      for (let j = 0; j < wPawnCount; j++) {
        const wsq = FAST_W_PAWN_SQS[j];
        if ((wsq >> 3) < r && Math.abs((wsq & 7) - f) === 1) {
          attacked = true;
          break;
        }
      }
      if (!attacked) {
        pstMg -= KNIGHT_OUTPOST_MG + (f >= 2 && f <= 5 ? KNIGHT_OUTPOST_CENTER_MG : 0);
        pstEg -= KNIGHT_OUTPOST_EG + (f >= 2 && f <= 5 ? KNIGHT_OUTPOST_CENTER_EG : 0);
      }
    }
  }

  const wkf = wKingSq & 7;
  const wkr = wKingSq >> 3;
  const bkf = bKingSq & 7;
  const bkr = bKingSq >> 3;

  let mopUp = 0;
  if (phase <= 6) {
    const kingManhattan = Math.abs(wkf - bkf) + Math.abs(wkr - bkr);
    if (wNonKingMat >= 400 && wNonKingMat - bNonKingMat >= 400 && bNonKingMat <= 200) {
      mopUp += centerManhattan(bkf, bkr) * 14 + (14 - kingManhattan) * 8;
    } else if (bNonKingMat >= 400 && bNonKingMat - wNonKingMat >= 400 && wNonKingMat <= 200) {
      mopUp -= centerManhattan(wkf, wkr) * 14 + (14 - kingManhattan) * 8;
    }
  }

  let pieceSquare = taper(pstMg, pstEg, phase) + mopUp;

  let mobility = 0;
  let whiteKingPressure = 0;
  let blackKingPressure = 0;

  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p || p.kind === 'p' || p.kind === 'k') continue;
    const isWhite = p.color === 'w';
    const sign = isWhite ? 1 : -1;
    const enemyPawnAtk = isWhite ? FAST_B_PAWN_ATK : FAST_W_PAWN_ATK;
    const tkf = isWhite ? bkf : wkf;
    const tkr = isWhite ? bkr : wkr;
    const sf = sq & 7;
    const sr = sq >> 3;

    let safeMoves = 0;
    let zoneHits = 0;

    if (p.kind === 'n') {
      for (let i = 0; i < 8; i++) {
        const f = sf + KNIGHT_DELTAS[i][0];
        const r = sr + KNIGHT_DELTAS[i][1];
        if (f >= 0 && f < 8 && r >= 0 && r < 8) {
          const to = (r << 3) | f;
          const occ = board[to];
          if ((!occ || occ.color !== p.color) && enemyPawnAtk[to] === 0) safeMoves++;
          if (Math.abs(f - tkf) <= 1 && Math.abs(r - tkr) <= 1) zoneHits++;
        }
      }
      mobility += sign * (safeMoves - 4) * 4;
      if (isWhite) blackKingPressure += zoneHits * 2;
      else whiteKingPressure += zoneHits * 2;
    } else {
      const dirs =
        p.kind === 'b'
          ? DIAG_DIRS
          : p.kind === 'r'
            ? ORTHO_DIRS
            : null;
      const runDirs = (dirList: readonly (readonly [number, number])[]) => {
        for (let d = 0; d < dirList.length; d++) {
          const df = dirList[d][0];
          const dr = dirList[d][1];
          let f = sf + df;
          let r = sr + dr;
          while (f >= 0 && f < 8 && r >= 0 && r < 8) {
            const to = (r << 3) | f;
            const occ = board[to];
            if ((!occ || occ.color !== p.color) && enemyPawnAtk[to] === 0) safeMoves++;
            if (Math.abs(f - tkf) <= 1 && Math.abs(r - tkr) <= 1) zoneHits++;
            if (occ) break;
            f += df;
            r += dr;
          }
        }
      };
      if (dirs) {
        runDirs(dirs);
      } else {
        runDirs(DIAG_DIRS);
        runDirs(ORTHO_DIRS);
      }
      if (p.kind === 'b') {
        mobility += sign * (safeMoves - 5) * 4;
        if (isWhite) blackKingPressure += zoneHits * 2;
        else whiteKingPressure += zoneHits * 2;
      } else if (p.kind === 'r') {
        mobility += sign * (safeMoves - 6) * 3;
        if (isWhite) blackKingPressure += zoneHits * 3;
        else whiteKingPressure += zoneHits * 3;
      } else {
        mobility += sign * (safeMoves - 10) * 2;
        if (isWhite) blackKingPressure += zoneHits * 5;
        else whiteKingPressure += zoneHits * 5;
      }
    }
  }

  let pawnMg = 0;
  let pawnEg = 0;

  for (let f = 0; f < 8; f++) {
    if (FAST_W_PAWN_FILES[f] > 1) {
      const pen = (FAST_W_PAWN_FILES[f] - 1) * DOUBLED_PAWN_PENALTY;
      pawnMg -= pen;
      pawnEg -= pen;
    }
    if (FAST_B_PAWN_FILES[f] > 1) {
      const pen = (FAST_B_PAWN_FILES[f] - 1) * DOUBLED_PAWN_PENALTY;
      pawnMg += pen;
      pawnEg += pen;
    }
  }

  for (let i = 0; i < wPawnCount; i++) {
    const sq = FAST_W_PAWN_SQS[i];
    const f = sq & 7;
    const r = sq >> 3;
    const adj = (f > 0 ? FAST_W_PAWN_FILES[f - 1] : 0) + (f < 7 ? FAST_W_PAWN_FILES[f + 1] : 0);
    if (adj === 0) {
      pawnMg -= ISOLATED_PAWN_PENALTY;
      pawnEg -= ISOLATED_PAWN_PENALTY;
    } else if (FAST_W_PAWN_ATK[sq] === 0 && r < 7) {
      let hasSupportBehind = false;
      for (let j = 0; j < wPawnCount; j++) {
        const osq = FAST_W_PAWN_SQS[j];
        if (Math.abs((osq & 7) - f) === 1 && (osq >> 3) <= r) {
          hasSupportBehind = true;
          break;
        }
      }
      if (!hasSupportBehind && FAST_B_PAWN_ATK[((r + 1) << 3) | f] === 1) {
        pawnMg -= BACKWARD_PAWN_MG;
        pawnEg -= BACKWARD_PAWN_EG;
      }
    }

    if (FAST_W_PAWN_ATK[sq] === 1) {
      pawnMg += CONNECTED_PAWN_BONUS;
      pawnEg += CONNECTED_PAWN_BONUS;
    }
    let blocked = false;
    for (let j = 0; j < bPawnCount; j++) {
      const bsq = FAST_B_PAWN_SQS[j];
      if ((bsq >> 3) > r && Math.abs((bsq & 7) - f) <= 1) {
        blocked = true;
        break;
      }
    }
    if (!blocked) {
      let mgBonus = PASSED_PAWN_MG[r];
      let egBonus = PASSED_PAWN_EG[r];
      if (FAST_W_PAWN_ATK[sq] === 1) {
        mgBonus += 12;
        egBonus += 22;
      }
      if (r < 7) {
        const stopOcc = board[((r + 1) << 3) | f];
        if (stopOcc && stopOcc.color === 'b') {
          mgBonus -= Math.trunc((PASSED_PAWN_MG[r] * 25) / 100);
          egBonus -= Math.trunc((PASSED_PAWN_EG[r] * 35) / 100);
        }
        if (r >= 3) {
          const ownDist = Math.max(Math.abs(wkf - f), Math.abs(wkr - (r + 1)));
          const enemyDist = Math.max(Math.abs(bkf - f), Math.abs(bkr - (r + 1)));
          egBonus += (enemyDist * 5 - ownDist * 2) * (r - 2);
        }
      }
      pawnMg += mgBonus;
      pawnEg += egBonus;
      if (wPassedCount < 16) FAST_W_PASSED_SQS[wPassedCount++] = sq;
    }
  }

  for (let i = 0; i < bPawnCount; i++) {
    const sq = FAST_B_PAWN_SQS[i];
    const f = sq & 7;
    const r = sq >> 3;
    const adj = (f > 0 ? FAST_B_PAWN_FILES[f - 1] : 0) + (f < 7 ? FAST_B_PAWN_FILES[f + 1] : 0);
    if (adj === 0) {
      pawnMg += ISOLATED_PAWN_PENALTY;
      pawnEg += ISOLATED_PAWN_PENALTY;
    } else if (FAST_B_PAWN_ATK[sq] === 0 && r > 0) {
      let hasSupportBehind = false;
      for (let j = 0; j < bPawnCount; j++) {
        const osq = FAST_B_PAWN_SQS[j];
        if (Math.abs((osq & 7) - f) === 1 && (osq >> 3) >= r) {
          hasSupportBehind = true;
          break;
        }
      }
      if (!hasSupportBehind && FAST_W_PAWN_ATK[((r - 1) << 3) | f] === 1) {
        pawnMg += BACKWARD_PAWN_MG;
        pawnEg += BACKWARD_PAWN_EG;
      }
    }

    if (FAST_B_PAWN_ATK[sq] === 1) {
      pawnMg -= CONNECTED_PAWN_BONUS;
      pawnEg -= CONNECTED_PAWN_BONUS;
    }
    let blocked = false;
    for (let j = 0; j < wPawnCount; j++) {
      const wsq = FAST_W_PAWN_SQS[j];
      if ((wsq >> 3) < r && Math.abs((wsq & 7) - f) <= 1) {
        blocked = true;
        break;
      }
    }
    if (!blocked) {
      const relRank = 7 - r;
      let mgBonus = PASSED_PAWN_MG[relRank];
      let egBonus = PASSED_PAWN_EG[relRank];
      if (FAST_B_PAWN_ATK[sq] === 1) {
        mgBonus += 12;
        egBonus += 22;
      }
      if (r > 0) {
        const stopOcc = board[((r - 1) << 3) | f];
        if (stopOcc && stopOcc.color === 'w') {
          mgBonus -= Math.trunc((PASSED_PAWN_MG[relRank] * 25) / 100);
          egBonus -= Math.trunc((PASSED_PAWN_EG[relRank] * 35) / 100);
        }
        if (relRank >= 3) {
          const ownDist = Math.max(Math.abs(bkf - f), Math.abs(bkr - (r - 1)));
          const enemyDist = Math.max(Math.abs(wkf - f), Math.abs(wkr - (r - 1)));
          egBonus += (enemyDist * 5 - ownDist * 2) * (relRank - 2);
        }
      }
      pawnMg -= mgBonus;
      pawnEg -= egBonus;
      if (bPassedCount < 16) FAST_B_PASSED_SQS[bPassedCount++] = sq;
    }
  }

  for (let i = 0; i < wPassedCount; i++) {
    const sq = FAST_W_PASSED_SQS[i];
    const f = sq & 7;
    const r = sq >> 3;
    if (r >= 4) {
      for (let j = 0; j < wPassedCount; j++) {
        const osq = FAST_W_PASSED_SQS[j];
        if (Math.abs((osq & 7) - f) === 1 && Math.abs((osq >> 3) - r) <= 1) {
          pawnMg += r >= 5 ? 25 : 14;
          pawnEg += r >= 5 ? 55 : 30;
          break;
        }
      }
    }
  }
  for (let i = 0; i < bPassedCount; i++) {
    const sq = FAST_B_PASSED_SQS[i];
    const f = sq & 7;
    const r = sq >> 3;
    const relRank = 7 - r;
    if (relRank >= 4) {
      for (let j = 0; j < bPassedCount; j++) {
        const osq = FAST_B_PASSED_SQS[j];
        if (Math.abs((osq & 7) - f) === 1 && Math.abs((osq >> 3) - r) <= 1) {
          pawnMg -= relRank >= 5 ? 25 : 14;
          pawnEg -= relRank >= 5 ? 55 : 30;
          break;
        }
      }
    }
  }

  const pawnStructure = taper(pawnMg, pawnEg, phase);

  let fileControl = 0;
  for (let f = 0; f < 8; f++) {
    const hasW = FAST_W_PAWN_FILES[f] > 0;
    const hasB = FAST_B_PAWN_FILES[f] > 0;
    let wR = 0;
    let bR = 0;
    let wQ = 0;
    let bQ = 0;
    for (let r = 0; r < 8; r++) {
      const p = board[(r << 3) | f];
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
    const p7 = board[48 + f];
    if (p7 && p7.color === 'w' && p7.kind === 'r') fileControl += ROOK_SEVENTH_RANK_BONUS;
    const p2 = board[8 + f];
    if (p2 && p2.color === 'b' && p2.kind === 'r') fileControl -= ROOK_SEVENTH_RANK_BONUS;
  }

  let kingSafety = 0;
  if (phase > 0) {
    const hasOwnPawnAt = (sq: number, color: 'w' | 'b') => {
      const p = board[sq];
      return Boolean(p && p.color === color && p.kind === 'p');
    };
    const singleSafety = (kf: number, kr: number, color: 'w' | 'b') => {
      const dir = color === 'w' ? 1 : -1;
      const ownFiles = color === 'w' ? FAST_W_PAWN_FILES : FAST_B_PAWN_FILES;
      const enemyFiles = color === 'w' ? FAST_B_PAWN_FILES : FAST_W_PAWN_FILES;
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
        const p1 = r1 >= 0 && r1 < 8 ? board[(r1 << 3) | f] : null;
        const p2 = r2 >= 0 && r2 < 8 ? board[(r2 << 3) | f] : null;
        if (p1 && p1.color === color && p1.kind === 'p') s += SHIELD_PAWN_CLOSE_BONUS;
        else if (p2 && p2.color === color && p2.kind === 'p') s += SHIELD_PAWN_FAR_BONUS;
      }

      if (color === 'w') {
        if (bQueens > 0 && (pos.castling & (CASTLE_WK | CASTLE_WQ)) === 0 && kr === 0 && (kf === 3 || kf === 4)) {
          s -= UNCASTLED_CENTER_KING_PENALTY;
        }
        if (kf >= 5 && kr <= 1 && !hasOwnPawnAt(14, 'w') && hasOwnPawnAt(22, 'w') && !wLightBishop && (bQueens > 0 || bLightBishop)) {
          s -= FIANCHETTO_HOLE_PENALTY;
        }
        if (kf <= 2 && kr <= 1 && !hasOwnPawnAt(9, 'w') && hasOwnPawnAt(17, 'w') && !wDarkBishop && (bQueens > 0 || bDarkBishop)) {
          s -= FIANCHETTO_HOLE_PENALTY;
        }
      } else {
        if (wQueens > 0 && (pos.castling & (CASTLE_BK | CASTLE_BQ)) === 0 && kr === 7 && (kf === 3 || kf === 4)) {
          s -= UNCASTLED_CENTER_KING_PENALTY;
        }
        if (kf >= 5 && kr >= 6 && !hasOwnPawnAt(54, 'b') && hasOwnPawnAt(46, 'b') && !bDarkBishop && (wQueens > 0 || wDarkBishop)) {
          s -= FIANCHETTO_HOLE_PENALTY;
        }
        if (kf <= 2 && kr >= 6 && !hasOwnPawnAt(49, 'b') && hasOwnPawnAt(41, 'b') && !bLightBishop && (wQueens > 0 || wLightBishop)) {
          s -= FIANCHETTO_HOLE_PENALTY;
        }
      }
      return s;
    };
    const wSafe = singleSafety(wkf, wkr, 'w') - whiteKingPressure * 3;
    const bSafe = singleSafety(bkf, bkr, 'b') - blackKingPressure * 3;
    kingSafety = Math.trunc(((wSafe - bSafe) * phase) / MAX_PHASE);
  }

  const isOppositeColoredBishops =
    phase === 2 &&
    wBishops === 1 &&
    bBishops === 1 &&
    ((wLightBishop && bDarkBishop) || (wDarkBishop && bLightBishop));

  if (isOppositeColoredBishops) {
    material = Math.trunc((material * 55) / 100);
    pieceSquare = Math.trunc((pieceSquare * 55) / 100);
    mobility = Math.trunc((mobility * 55) / 100);
    kingSafety = Math.trunc((kingSafety * 55) / 100);
    fileControl = Math.trunc((fileControl * 55) / 100);
  }

  const whiteCp = material + pieceSquare + mobility + pawnStructure + kingSafety + fileControl;
  return pos.sideToMove === 'w' ? whiteCp : -whiteCp;
}
