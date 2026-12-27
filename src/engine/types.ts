// Engine DTOs and presentation constants. All chess computation (search,
// evaluation, opponent/planned move choice, hints, look-ahead, tablebase)
// executes in Rust/WASM; TypeScript holds only types, UI metadata, and
// board-legality presentation logic (core.ts). There is no TS engine.
import type { Move, PieceKind } from './core';

export const PIECE_VALUES: Record<PieceKind, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0,
};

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

export const MATE_SCORE = 30_000;
export const MATE_THRESHOLD = 29_000;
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
    estimatedElo: 650,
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
    estimatedElo: 1000,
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
    estimatedElo: 1400,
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
    estimatedElo: 1650,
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
    estimatedElo: 1850,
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
    estimatedElo: 2050,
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
    estimatedElo: 2450,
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

export const INITIAL_PLAN_HOLD_PLIES = 8;
export const MAX_PLAN_EVAL_SACRIFICE_CP = 75;
export const MATERIAL_ABANDON_LOSS_CP = 200;

export type PlanKind = 'open-file' | 'attack-king' | 'push-passed-pawn';

export type AbandonReason = 'material-loss' | 'target-gone' | 'endgame-transition';

export interface AbandonedPlanNote {
  plan: PlanKind;
  target: string | null;
  reason: AbandonReason;
}

export interface ActivePlan {
  plan: PlanKind;
  target: string | null;
  startedAtPly: number;
  minHoldPlies: number;
  baselineMaterialCp: number;
}

export interface PlanState {
  active: ActivePlan | null;
}

/**
 * Recorded strictly on bot moves only (`INTEGRATION_ADDENDUM.md` §1).
 * The post-game review screen reads ONLY from this log.
 */
export interface PlanLogEntry {
  ply: number;
  plan: PlanKind;
  target: string | null;
  move: string;
  baselineMove: string;
  planChangedChoice: boolean;
  /**
   * Signed centipawns (`baselineChosenCp - planChosenCp`).
   * Strictly `<= MAX_PLAN_EVAL_SACRIFICE_CP` (75). May be negative if the plan
   * bonus steered a lower-level bot onto an objectively stronger move.
   */
  evalGivenUp: number;
  planBonusCp: number;
  cooldownRemainingPlies: number;
  abandonedPrevious?: AbandonedPlanNote;
}

export interface PlannedMoveDecision {
  decision: LevelMoveDecision;
  planState: PlanState;
  logEntry: PlanLogEntry;
}

export const PLAN_META: Record<
  PlanKind,
  { label: string; shortHint: string; description: string }
> = {
  'open-file': {
    label: 'Claim an open file',
    shortHint: 'Steers rooks and queens onto an open or semi-open highway.',
    description:
      'Focuses heavy pieces on an open or semi-open file and looks to penetrate to the seventh rank.',
  },
  'attack-king': {
    label: 'Attack your king',
    shortHint: 'Brings pieces closer to your king and looks for checks and pressure.',
    description:
      'Directs knights, bishops, rooks, and the queen toward squares around the opposing king.',
  },
  'push-passed-pawn': {
    label: 'Push a passed pawn',
    shortHint: 'Advances an unopposed pawn and supports it from behind.',
    description:
      'Drives a passed pawn toward promotion and backs it up with rooks or supporting pieces.',
  },
};

export function emptyPlanState(): PlanState {
  return { active: null };
}

export function formatTargetLabel(target: string | null): string {
  if (!target) return 'general';
  if (target === 'white-king') return 'White king';
  if (target === 'black-king') return 'Black king';
  if (target.endsWith('-file')) return `${target[0]}-file`;
  if (target.endsWith('-pawn')) return `${target.slice(0, 2)} pawn`;
  return target;
}

export function formatAbandonReason(reason: AbandonReason): string {
  if (reason === 'material-loss') return 'material dropped by 2+ pawns';
  if (reason === 'endgame-transition') return 'game entered an endgame';
  return 'target disappeared';
}


export interface PlanSegment {
  plan: PlanKind;
  target: string | null;
  startPly: number;
  endPly: number;
  botMoves: number;
  changedMoves: number;
  abandonedReason?: AbandonReason;
}

export interface PlanLogSummary {
  dominantPlan: PlanKind | null;
  dominantTarget: string | null;
  totalBotMoves: number;
  changedChoiceMoves: number;
  maxEvalGivenUpCp: number;
  segments: PlanSegment[];
}

/** Summarizes a recorded bot plan log strictly from the logged entries (never fabricated). */
export function summarizePlanLog(log: PlanLogEntry[]): PlanLogSummary {
  if (log.length === 0) {
    return {
      dominantPlan: null,
      dominantTarget: null,
      totalBotMoves: 0,
      changedChoiceMoves: 0,
      maxEvalGivenUpCp: 0,
      segments: [],
    };
  }

  const counts: Record<PlanKind, { moves: number; changed: number; lastTarget: string | null }> = {
    'open-file': { moves: 0, changed: 0, lastTarget: null },
    'attack-king': { moves: 0, changed: 0, lastTarget: null },
    'push-passed-pawn': { moves: 0, changed: 0, lastTarget: null },
  };

  const segments: PlanSegment[] = [];
  let changedChoiceMoves = 0;
  let maxEvalGivenUpCp = log[0].evalGivenUp;

  for (const entry of log) {
    counts[entry.plan].moves += 1;
    counts[entry.plan].lastTarget = entry.target;
    if (entry.planChangedChoice) {
      counts[entry.plan].changed += 1;
      changedChoiceMoves += 1;
    }
    if (entry.evalGivenUp > maxEvalGivenUpCp) {
      maxEvalGivenUpCp = entry.evalGivenUp;
    }

    const lastSeg = segments[segments.length - 1];
    if (entry.abandonedPrevious && lastSeg) {
      lastSeg.abandonedReason = entry.abandonedPrevious.reason;
    }

    if (
      lastSeg &&
      lastSeg.plan === entry.plan &&
      !entry.abandonedPrevious
    ) {
      lastSeg.endPly = entry.ply;
      lastSeg.botMoves += 1;
      if (entry.planChangedChoice) lastSeg.changedMoves += 1;
      lastSeg.target = entry.target;
    } else {
      segments.push({
        plan: entry.plan,
        target: entry.target,
        startPly: entry.ply,
        endPly: entry.ply,
        botMoves: 1,
        changedMoves: entry.planChangedChoice ? 1 : 0,
      });
    }
  }

  // Dominant plan: weighted by moves where planChangedChoice was true, then total moves held
  const ranked = (['open-file', 'attack-king', 'push-passed-pawn'] as PlanKind[])
    .filter((k) => counts[k].moves > 0)
    .sort((a, b) => {
      const scoreA = counts[a].changed * 3 + counts[a].moves;
      const scoreB = counts[b].changed * 3 + counts[b].moves;
      return scoreB - scoreA;
    });

  const dominantPlan = ranked[0] ?? null;

  return {
    dominantPlan,
    dominantTarget: dominantPlan ? counts[dominantPlan].lastTarget : null,
    totalBotMoves: log.length,
    changedChoiceMoves,
    maxEvalGivenUpCp,
    segments,
  };
}
