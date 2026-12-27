import { probeOpeningBook } from './book';
import { makeMove, Move, Position, splitmix64 } from './core';
import { EvalBreakdown, evaluate } from './eval';
import { CandidateMove, MATE_THRESHOLD, search, SearchResult } from './search';

export type LevelId =
  | 'novice'
  | 'casual'
  | 'club-beginner'
  | 'club-intermediate'
  | 'steady'
  | 'advanced'
  | 'master';

export interface LevelConfig {
  id: LevelId;
  name: string;
  estimatedElo: number;
  description: string;
  maxDepth: number;
  maxNodes: number;
  maxEvalDropCp: number;
  temperatureCp: number;
  tacticalOversightPct: number;
  alwaysPlayMateInOne: boolean;
  /** Maximum ply index (1-based) up to which this tier consults the offline opening book. */
  maxBookPly: number;
}

export const LEVELS: LevelConfig[] = [
  {
    id: 'novice',
    name: 'Novice',
    estimatedElo: 600,
    description:
      'Develops pieces and captures undefended material, but often overlooks multi-move tactics.',
    maxDepth: 2,
    maxNodes: 2_500,
    maxEvalDropCp: 240,
    temperatureCp: 110,
    tacticalOversightPct: 40,
    alwaysPlayMateInOne: false,
    maxBookPly: 2,
  },
  {
    id: 'casual',
    name: 'Casual',
    estimatedElo: 850,
    description:
      'Spots immediate captures and mate-in-one, with occasional positional inaccuracies.',
    maxDepth: 3,
    maxNodes: 6_000,
    maxEvalDropCp: 150,
    temperatureCp: 70,
    tacticalOversightPct: 22,
    alwaysPlayMateInOne: true,
    maxBookPly: 4,
  },
  {
    id: 'club-beginner',
    name: 'Club Beginner',
    estimatedElo: 1100,
    description:
      'Plays principled openings and guards against basic forks while leaving room for steady plans.',
    maxDepth: 4,
    maxNodes: 15_000,
    maxEvalDropCp: 95,
    temperatureCp: 45,
    tacticalOversightPct: 10,
    alwaysPlayMateInOne: true,
    maxBookPly: 6,
  },
  {
    id: 'club-intermediate',
    name: 'Club Intermediate',
    estimatedElo: 1350,
    description:
      'Calculates short tactical sequences cleanly and punishes hanging pieces consistently.',
    maxDepth: 5,
    maxNodes: 40_000,
    maxEvalDropCp: 50,
    temperatureCp: 25,
    tacticalOversightPct: 3,
    alwaysPlayMateInOne: true,
    maxBookPly: 8,
  },
  {
    id: 'steady',
    name: 'Steady',
    estimatedElo: 1600,
    description:
      'Solid tournament play with classical opening theory, clean tactics, and reliable endgame technique.',
    maxDepth: 6,
    maxNodes: 100_000,
    maxEvalDropCp: 20,
    temperatureCp: 12,
    tacticalOversightPct: 0,
    alwaysPlayMateInOne: true,
    maxBookPly: 10,
  },
  {
    id: 'advanced',
    name: 'Advanced',
    estimatedElo: 1850,
    description:
      'Deep PVS + LMR calculation with sharp positional awareness, opening repertoire variety, and precise conversions.',
    maxDepth: 8,
    maxNodes: 250_000,
    maxEvalDropCp: 8,
    temperatureCp: 6,
    tacticalOversightPct: 0,
    alwaysPlayMateInOne: true,
    maxBookPly: 12,
  },
  {
    id: 'master',
    name: 'Master',
    estimatedElo: 2100,
    description:
      'Full-strength clean-room calculation with zero intentional eval drop, full opening book depth, and ruthless endgame mop-up.',
    maxDepth: 10,
    maxNodes: 600_000,
    maxEvalDropCp: 0,
    temperatureCp: 0,
    tacticalOversightPct: 0,
    alwaysPlayMateInOne: true,
    maxBookPly: 14,
  },
];

export type StyleId = 'balanced' | 'attacker' | 'positional' | 'endgame' | 'trickster';

export const STYLES: { id: StyleId; name: string; blurb: string }[] = [
  { id: 'balanced', name: 'Balanced', blurb: 'No style bias; best move wins.' },
  { id: 'attacker', name: 'Attacker', blurb: 'Prefers checks, captures, and king pressure.' },
  { id: 'positional', name: 'Positional', blurb: 'Prefers pawn structure, files, and quiet improvement.' },
  { id: 'endgame', name: 'Endgame Grinder', blurb: 'Prefers trades and pawn pushes toward the endgame.' },
  { id: 'trickster', name: 'Trickster', blurb: 'Prefers complications and sharp, forcing moves.' },
];

/** Style preference bonus in centipawns, applied within the level's eval-drop cap. */
export function styleBonusCp(pos: Position, cand: CandidateMove, style: StyleId): number {
  if (style === 'balanced') return 0;
  const san = cand.san;
  const terms = cand.evalAfter.terms;
  const sign = pos.sideToMove === 'w' ? 1 : -1;
  switch (style) {
    case 'attacker':
      return (san.includes('+') ? 28 : 0) + (san.includes('x') ? 16 : 0) +
        Math.max(0, Math.min(24, sign * terms.kingSafety * 0.15));
    case 'positional':
      return Math.max(0, Math.min(24, sign * (terms.pawnStructure + terms.fileControl) * 0.12)) +
        (san.includes('x') ? -6 : 8);
    case 'endgame':
      return (san.includes('x') ? 14 : 0) + (cand.mv.promotion ? 30 : 0) +
        Math.max(0, Math.min(20, sign * terms.pawnStructure * 0.1));
    case 'trickster':
      return (san.includes('+') ? 20 : 0) + (san.includes('x') ? 12 : 0) +
        Math.max(0, Math.min(20, sign * terms.mobility * 0.1));
  }
}

export function getLevelConfig(id: LevelId): LevelConfig {
  return LEVELS.find((l) => l.id === id) ?? LEVELS[1];
}

export interface LevelMoveDecision {
  mv: Move;
  san: string;
  levelId: LevelId;
  bestScoreCp: number;
  chosenScoreCp: number;
  evalDropCp: number;
  candidatesConsidered: number;
  depthReached: number;
  nodes: number;
  seed: number;
  evalAfter: EvalBreakdown;
  fromBook?: boolean;
  openingName?: string;
}

export interface HintDecision {
  mv: Move;
  san: string;
  scoreCp: number;
  mateIn: number | null;
  primaryReason: string;
  evalAfter: EvalBreakdown;
}

const MASK64 = (1n << 64n) - 1n;

export function pickWeightedCandidate(
  pool: CandidateMove[],
  bestCp: number,
  temperatureCp: number,
  seed: number,
  posHash: bigint
): CandidateMove {
  const temp = BigInt(Math.max(10, temperatureCp));
  const weights: bigint[] = [];
  let total = 0n;

  for (const cand of pool) {
    const drop = BigInt(Math.max(0, bestCp - cand.scoreCp));
    const scaled = (drop * 10n) / temp;
    const denom = 100n + scaled * scaled;
    const w = 1_000_000n / denom > 1n ? 1_000_000n / denom : 1n;
    weights.push(w);
    total += w;
  }

  const draw =
    splitmix64(((BigInt(seed >>> 0) * 0x517cc1b727220a95n) & MASK64) ^ posHash) % total;

  let acc = 0n;
  for (let i = 0; i < pool.length; i++) {
    acc += weights[i];
    if (draw < acc) return pool[i];
  }
  return pool[0];
}

export function estimatedPlyFromPosition(pos: Position): number {
  return (Math.max(1, pos.fullmoveNumber) - 1) * 2 + (pos.sideToMove === 'w' ? 1 : 2);
}

/** Runs the single deterministic level-budgeted search shared by baseline and plan selection. */
export function runLevelSearch(
  pos: Position,
  level: LevelConfig,
  seed: number,
  rootWindowMargin?: number
): SearchResult {
  const rotHash = ((pos.hash << 13n) | (pos.hash >> 51n)) & MASK64;
  const roll = Number(splitmix64(BigInt(seed >>> 0) ^ rotHash) % 100n);
  const oversight = roll < level.tacticalOversightPct && level.maxDepth > 1;
  const effectiveDepth = oversight ? level.maxDepth - 1 : level.maxDepth;
  const effectiveNodes = oversight ? Math.max(500, Math.trunc(level.maxNodes / 2)) : level.maxNodes;
  const ttEntries = level.maxNodes >= 200_000 ? 65_536 : 32_768;

  const computedMargin =
    rootWindowMargin !== undefined
      ? rootWindowMargin
      : level.maxEvalDropCp === 0
        ? 0
        : level.maxEvalDropCp + 40;

  return search(
    pos,
    {
      maxDepth: effectiveDepth,
      maxNodes: effectiveNodes,
      ttEntries,
      rootWindowMargin: computedMargin,
    },
    seed
  );
}

/** Selects the baseline (no-plan) move from an already-computed `SearchResult`. */
export function selectBaselineFromSearch(
  pos: Position,
  level: LevelConfig,
  seed: number,
  result: SearchResult,
  style: StyleId = 'balanced'
): LevelMoveDecision | null {
  const best = result.candidates[0];
  if (!best) return null;

  if (level.alwaysPlayMateInOne && best.mateIn === 1) {
    return {
      mv: best.mv,
      san: best.san,
      levelId: level.id,
      bestScoreCp: best.scoreCp,
      chosenScoreCp: best.scoreCp,
      evalDropCp: 0,
      candidatesConsidered: 1,
      depthReached: result.depthReached,
      nodes: result.nodes,
      seed,
      evalAfter: best.evalAfter,
    };
  }

  const bestIsNotMated = best.scoreCp > -MATE_THRESHOLD;
  const pool = result.candidates
    .filter((c) => {
      const withinDrop = best.scoreCp - c.scoreCp <= level.maxEvalDropCp;
      const avoidsSelfMate = !bestIsNotMated || c.scoreCp > -MATE_THRESHOLD;
      return withinDrop && avoidsSelfMate;
    })
    .slice(0, 6);

  const styledPool =
    style === 'balanced'
      ? pool
      : pool
          .map((c) => ({ ...c, scoreCp: c.scoreCp + styleBonusCp(pos, c, style) }))
          .sort((a, b) => b.scoreCp - a.scoreCp);
  const styledBest = styledPool[0] ?? best;
  const picked =
    styledPool.length <= 1 || level.maxEvalDropCp <= 0
      ? styledBest
      : pickWeightedCandidate(styledPool, styledBest.scoreCp, level.temperatureCp, seed, pos.hash);
  const chosen = pool.find((c) => c.mv.from === picked.mv.from && c.mv.to === picked.mv.to) ?? best;

  return {
    mv: chosen.mv,
    san: chosen.san,
    levelId: level.id,
    bestScoreCp: best.scoreCp,
    chosenScoreCp: chosen.scoreCp,
    evalDropCp: Math.max(0, best.scoreCp - chosen.scoreCp),
    candidatesConsidered: pool.length,
    depthReached: result.depthReached,
    nodes: result.nodes,
    seed,
    evalAfter: chosen.evalAfter,
  };
}

/** Exact TypeScript mirror of `crates/chess-opponent/src/levels.rs::choose_level_move`. */
export function chooseLevelMove(
  pos: Position,
  level: LevelConfig,
  seed: number,
  style: StyleId = 'balanced'
): LevelMoveDecision | null {
  const ply = estimatedPlyFromPosition(pos);
  const bookHit = probeOpeningBook(pos, ply, level.maxBookPly, seed);
  if (bookHit) {
    const evalAfter = evaluate(makeMove(pos, bookHit.mv));
    const botScore = pos.sideToMove === 'w' ? evalAfter.whiteCp : -evalAfter.whiteCp;
    return {
      mv: bookHit.mv,
      san: bookHit.san,
      levelId: level.id,
      bestScoreCp: botScore,
      chosenScoreCp: botScore,
      evalDropCp: 0,
      candidatesConsidered: bookHit.candidatesInBook,
      depthReached: 0,
      nodes: 0,
      seed,
      evalAfter,
      fromBook: true,
      openingName: bookHit.opening,
    };
  }

  const result = runLevelSearch(pos, level, seed);
  return selectBaselineFromSearch(pos, level, seed, result, style);
}

/** Beginner hint strictly grounded in separated `EvalTerms` deltas (Principle #4). */
export function computeHint(pos: Position, seed: number): HintDecision | null {
  const before = evaluate(pos);
  const res = search(
    pos,
    { maxDepth: 4, maxNodes: 20_000, ttEntries: 16_384, rootWindowMargin: 40 },
    seed
  );
  const best = res.candidates[0];
  if (!best) return null;

  let primaryReason = 'Keeps your position active and balanced.';
  if (best.mateIn !== null && best.mateIn > 0) {
    primaryReason = `Forces checkmate in ${best.mateIn}.`;
  } else if (best.mv.isCastle) {
    primaryReason = 'Castles to safeguard your king and bring the rook into play.';
  } else {
    const sign = pos.sideToMove === 'w' ? 1 : -1;
    const diffs: [number, string][] = [
      [(best.evalAfter.terms.material - before.terms.material) * sign, 'Wins or secures material.'],
      [
        (best.evalAfter.terms.kingSafety - before.terms.kingSafety) * sign,
        'Improves king safety or increases pressure near the opponent king.',
      ],
      [
        (best.evalAfter.terms.fileControl - before.terms.fileControl) * sign,
        'Claims an open or semi-open file with a heavy piece.',
      ],
      [
        (best.evalAfter.terms.pawnStructure - before.terms.pawnStructure) * sign,
        'Strengthens pawn structure or advances a passed pawn.',
      ],
      [
        (best.evalAfter.terms.mobility - before.terms.mobility) * sign,
        'Opens more safe squares for your pieces.',
      ],
      [
        (best.evalAfter.terms.pieceSquare - before.terms.pieceSquare) * sign,
        'Places your piece on a stronger square.',
      ],
    ];
    diffs.sort((a, b) => b[0] - a[0]);
    if (diffs[0][0] > 0) {
      primaryReason = diffs[0][1];
    }
  }

  return {
    mv: best.mv,
    san: best.san,
    scoreCp: best.scoreCp,
    mateIn: best.mateIn,
    primaryReason,
    evalAfter: best.evalAfter,
  };
}
