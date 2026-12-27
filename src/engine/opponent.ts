import { Move, Position, splitmix64 } from './core';
import { EvalBreakdown, evaluate } from './eval';
import { CandidateMove, MATE_THRESHOLD, search } from './search';

export type LevelId =
  | 'novice'
  | 'casual'
  | 'club-beginner'
  | 'club-intermediate'
  | 'steady';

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
  },
  {
    id: 'casual',
    name: 'Casual',
    estimatedElo: 850,
    description:
      'Spots immediate captures and mate-in-one, with occasional positional inaccuracies.',
    maxDepth: 2,
    maxNodes: 5_000,
    maxEvalDropCp: 160,
    temperatureCp: 75,
    tacticalOversightPct: 25,
    alwaysPlayMateInOne: true,
  },
  {
    id: 'club-beginner',
    name: 'Club Beginner',
    estimatedElo: 1100,
    description:
      'Plays principled openings and guards against basic forks while leaving room for steady plans.',
    maxDepth: 3,
    maxNodes: 10_000,
    maxEvalDropCp: 100,
    temperatureCp: 48,
    tacticalOversightPct: 12,
    alwaysPlayMateInOne: true,
  },
  {
    id: 'club-intermediate',
    name: 'Club Intermediate',
    estimatedElo: 1350,
    description:
      'Calculates short tactical sequences cleanly and punishes hanging pieces consistently.',
    maxDepth: 3,
    maxNodes: 20_000,
    maxEvalDropCp: 55,
    temperatureCp: 28,
    tacticalOversightPct: 4,
    alwaysPlayMateInOne: true,
  },
  {
    id: 'steady',
    name: 'Steady',
    estimatedElo: 1600,
    description:
      'Full node-budgeted alpha-beta play with tight candidate selection and reliable endgame technique.',
    maxDepth: 4,
    maxNodes: 35_000,
    maxEvalDropCp: 15,
    temperatureCp: 12,
    tacticalOversightPct: 0,
    alwaysPlayMateInOne: true,
  },
];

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

/** Exact TypeScript mirror of `crates/chess-opponent/src/levels.rs::choose_level_move`. */
export function chooseLevelMove(
  pos: Position,
  level: LevelConfig,
  seed: number
): LevelMoveDecision | null {
  const rotHash = ((pos.hash << 13n) | (pos.hash >> 51n)) & MASK64;
  const roll = Number(splitmix64(BigInt(seed >>> 0) ^ rotHash) % 100n);
  const oversight = roll < level.tacticalOversightPct && level.maxDepth > 1;
  const effectiveDepth = oversight ? level.maxDepth - 1 : level.maxDepth;
  const effectiveNodes = oversight ? Math.max(500, Math.trunc(level.maxNodes / 2)) : level.maxNodes;

  const result = search(
    pos,
    { maxDepth: effectiveDepth, maxNodes: effectiveNodes, ttEntries: 16_384 },
    seed
  );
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

  const chosen =
    pool.length <= 1 || level.maxEvalDropCp <= 0
      ? best
      : pickWeightedCandidate(pool, best.scoreCp, level.temperatureCp, seed, pos.hash);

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

/** Beginner hint strictly grounded in separated `EvalTerms` deltas (Principle #4). */
export function computeHint(pos: Position, seed: number): HintDecision | null {
  const before = evaluate(pos);
  const res = search(pos, { maxDepth: 3, maxNodes: 12_000, ttEntries: 16_384 }, seed);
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
