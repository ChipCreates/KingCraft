import { probeOpeningBook } from './book';
import {
  Color,
  kingSquare,
  makeMove,
  movesEqual,
  oppositeColor,
  Position,
  splitmix64,
  sqFile,
  sqRank,
} from './core';
import { EvalBreakdown, evaluate } from './eval';
import {
  LevelConfig,
  LevelMoveDecision,
  pickWeightedCandidate,
  runLevelSearch,
  selectBaselineFromSearch,
  StyleId,
  styleBonusCp,
} from './opponent';
import { CandidateMove, MATE_THRESHOLD } from './search';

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

const MASK64 = (1n << 64n) - 1n;

function botMaterialCp(evalRes: EvalBreakdown, bot: Color): number {
  return bot === 'w' ? evalRes.terms.material : -evalRes.terms.material;
}

function fileChar(f: number): string {
  return String.fromCharCode(97 + f);
}

function parseTargetFile(target: string | null): number | null {
  if (!target || target.length === 0) return null;
  const code = target.charCodeAt(0) - 97;
  return code >= 0 && code <= 7 ? code : null;
}

function botHasHeavyPiece(pos: Position, bot: Color): boolean {
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (p && p.color === bot && (p.kind === 'r' || p.kind === 'q')) {
      return true;
    }
  }
  return false;
}

function checkAbandonCondition(
  pos: Position,
  evalRes: EvalBreakdown,
  active: ActivePlan,
  bot: Color
): AbandonReason | null {
  const curMat = botMaterialCp(evalRes, bot);
  if (active.baselineMaterialCp - curMat >= MATERIAL_ABANDON_LOSS_CP) {
    return 'material-loss';
  }

  if (active.plan === 'push-passed-pawn') {
    const passed = bot === 'w' ? evalRes.features.passedPawnsWhite : evalRes.features.passedPawnsBlack;
    if (passed.length === 0) return 'target-gone';
    const tf = parseTargetFile(active.target);
    if (tf !== null && !passed.some((sq) => parseTargetFile(sq) === tf)) {
      return 'target-gone';
    }
  } else if (active.plan === 'open-file') {
    if (!botHasHeavyPiece(pos, bot)) return 'target-gone';
    const tf = parseTargetFile(active.target);
    if (tf !== null) {
      const semi =
        bot === 'w' ? evalRes.features.semiOpenFilesWhite : evalRes.features.semiOpenFilesBlack;
      if (!evalRes.features.openFiles.includes(tf) && !semi.includes(tf)) {
        return 'target-gone';
      }
    }
  } else if (active.plan === 'attack-king') {
    if (evalRes.phase <= 4) {
      return 'endgame-transition';
    }
  }

  return null;
}

function planKindSeedTag(plan: PlanKind): bigint {
  if (plan === 'open-file') return 0n;
  if (plan === 'attack-king') return 1n;
  return 2n;
}

function selectBestPlan(
  pos: Position,
  evalRes: EvalBreakdown,
  bot: Color,
  ply: number,
  seed: number
): ActivePlan {
  const candidates: { score: number; plan: PlanKind; target: string | null }[] = [];
  const matCp = botMaterialCp(evalRes, bot);

  // 1. Push Passed Pawn
  const passed = bot === 'w' ? evalRes.features.passedPawnsWhite : evalRes.features.passedPawnsBlack;
  if (passed.length > 0) {
    let bestPawn = passed[0];
    let bestAdvance = -1;
    for (const sq of passed) {
      const rank = Number(sq[1]) - 1;
      const adv = bot === 'w' ? rank : 7 - rank;
      if (adv > bestAdvance) {
        bestAdvance = adv;
        bestPawn = sq;
      }
    }
    const endgameBoost = (24 - evalRes.phase) * 3;
    candidates.push({
      score: 70 + endgameBoost,
      plan: 'push-passed-pawn',
      target: `${bestPawn}-pawn`,
    });
  }

  // 2. Open File
  if (botHasHeavyPiece(pos, bot)) {
    const semi =
      bot === 'w' ? evalRes.features.semiOpenFilesWhite : evalRes.features.semiOpenFilesBlack;
    const pickCentral = (files: number[]) => {
      if (files.length === 0) return null;
      return [...files].sort((a, b) => Math.abs(a - 3.5) - Math.abs(b - 3.5))[0];
    };
    const bestOpen = pickCentral(evalRes.features.openFiles);
    const bestSemi = pickCentral(semi);
    if (bestOpen !== null) {
      candidates.push({
        score: 66,
        plan: 'open-file',
        target: `${fileChar(bestOpen)}-file`,
      });
    } else if (bestSemi !== null) {
      candidates.push({
        score: 54,
        plan: 'open-file',
        target: `${fileChar(bestSemi)}-file`,
      });
    }
  }

  // 3. Attack King
  if (evalRes.phase >= 6) {
    const enemyTarget = bot === 'w' ? 'black-king' : 'white-king';
    const pressure =
      bot === 'w' ? evalRes.features.blackKingPressure : evalRes.features.whiteKingPressure;
    candidates.push({
      score: 58 + pressure * 2,
      plan: 'attack-king',
      target: enemyTarget,
    });
  }

  if (candidates.length === 0) {
    return {
      plan: 'attack-king',
      target: bot === 'w' ? 'black-king' : 'white-king',
      startedAtPly: ply,
      minHoldPlies: INITIAL_PLAN_HOLD_PLIES,
      baselineMaterialCp: matCp,
    };
  }

  let best = candidates[0];
  let bestScore = -Infinity;
  for (const c of candidates) {
    const jitter = Number(
      splitmix64((BigInt(seed >>> 0) ^ ((planKindSeedTag(c.plan) * 0x9e3779b9n) & MASK64)) & MASK64) %
        17n
    );
    const total = c.score + jitter;
    if (total > bestScore) {
      bestScore = total;
      best = c;
    }
  }

  return {
    plan: best.plan,
    target: best.target,
    startedAtPly: ply,
    minHoldPlies: INITIAL_PLAN_HOLD_PLIES,
    baselineMaterialCp: matCp,
  };
}

function refreshPassedPawnTarget(evalRes: EvalBreakdown, active: ActivePlan, bot: Color): ActivePlan {
  if (active.plan !== 'push-passed-pawn') return active;
  const tf = parseTargetFile(active.target);
  if (tf === null) return active;
  const passed = bot === 'w' ? evalRes.features.passedPawnsWhite : evalRes.features.passedPawnsBlack;
  const updated = passed.find((sq) => parseTargetFile(sq) === tf);
  if (updated) {
    return { ...active, target: `${updated}-pawn` };
  }
  return active;
}

export function computePlanMoveBonus(
  posBefore: Position,
  beforeEval: EvalBreakdown,
  cand: CandidateMove,
  active: ActivePlan,
  bot: Color
): number {
  const mv = cand.mv;
  const movedPiece = posBefore.board[mv.from]?.kind ?? null;
  const sign = bot === 'w' ? 1 : -1;

  if (active.plan === 'open-file') {
    const tf = parseTargetFile(active.target);
    let bonus = 0;
    if (tf !== null) {
      if (sqFile(mv.to) === tf) {
        if (movedPiece === 'r') bonus += 44;
        else if (movedPiece === 'q') bonus += 26;
        else if (movedPiece === 'p' && mv.isCapture) bonus += 20;

        const target7th = bot === 'w' ? 6 : 1;
        if (movedPiece === 'r' && sqRank(mv.to) === target7th) {
          bonus += 16;
        }
      } else if (movedPiece === 'p' && sqFile(mv.from) === tf && mv.isCapture) {
        bonus += 24;
      }
    }
    const fcDelta = (cand.evalAfter.terms.fileControl - beforeEval.terms.fileControl) * sign;
    if (fcDelta > 0) bonus += Math.min(18, Math.trunc(fcDelta / 2));
    return Math.max(0, Math.min(60, bonus));
  }

  if (active.plan === 'attack-king') {
    let bonus = 0;
    const ekSq = kingSquare(posBefore, oppositeColor(bot));
    const beforeDist =
      Math.abs(sqFile(mv.from) - sqFile(ekSq)) + Math.abs(sqRank(mv.from) - sqRank(ekSq));
    const afterDist =
      Math.abs(sqFile(mv.to) - sqFile(ekSq)) + Math.abs(sqRank(mv.to) - sqRank(ekSq));

    if (
      (movedPiece === 'q' || movedPiece === 'r' || movedPiece === 'b' || movedPiece === 'n') &&
      afterDist < beforeDist
    ) {
      bonus += Math.min(30, (beforeDist - afterDist) * 12);
    }

    const pressureDelta =
      bot === 'w'
        ? cand.evalAfter.features.blackKingPressure - beforeEval.features.blackKingPressure
        : cand.evalAfter.features.whiteKingPressure - beforeEval.features.whiteKingPressure;
    if (pressureDelta > 0) bonus += Math.min(32, pressureDelta * 10);

    if (cand.san.endsWith('+') || cand.san.endsWith('#')) {
      bonus += 22;
    }
    return Math.max(0, Math.min(60, bonus));
  }

  // push-passed-pawn
  let bonus = 0;
  const tf = parseTargetFile(active.target);
  if (movedPiece === 'p' && tf !== null && sqFile(mv.from) === tf) {
    bonus += 48;
    if (mv.promotion) bonus += 12;
  } else if (movedPiece === 'r' && tf !== null && sqFile(mv.to) === tf) {
    bonus += 28;
  }
  const psDelta = (cand.evalAfter.terms.pawnStructure - beforeEval.terms.pawnStructure) * sign;
  if (psDelta > 0) bonus += Math.min(18, Math.trunc(psDelta / 2));
  return Math.max(0, Math.min(60, bonus));
}

/**
 * Exact TypeScript mirror of `crates/chess-opponent/src/plans.rs::choose_planned_move`.
 * Dual-run honesty harness with identical `seed` and `MAX_PLAN_EVAL_SACRIFICE_CP = 75`.
 */
export function choosePlannedMove(
  pos: Position,
  level: LevelConfig,
  prevState: PlanState,
  ply: number,
  seed: number,
  style: StyleId = 'balanced'
): PlannedMoveDecision | null {
  const bot = pos.sideToMove;
  const beforeEval = evaluate(pos);

  let abandonedPrevious: AbandonedPlanNote | undefined;
  let activePlan: ActivePlan;

  if (prevState.active) {
    const reason = checkAbandonCondition(pos, beforeEval, prevState.active, bot);
    if (reason) {
      abandonedPrevious = {
        plan: prevState.active.plan,
        target: prevState.active.target,
        reason,
      };
      activePlan = selectBestPlan(pos, beforeEval, bot, ply, seed);
    } else {
      const held = Math.max(0, ply - prevState.active.startedAtPly);
      if (held < prevState.active.minHoldPlies) {
        activePlan = refreshPassedPawnTarget(beforeEval, prevState.active, bot);
      } else {
        const fresh = selectBestPlan(pos, beforeEval, bot, ply, seed);
        activePlan =
          fresh.plan === prevState.active.plan
            ? refreshPassedPawnTarget(beforeEval, prevState.active, bot)
            : fresh;
      }
    }
  } else {
    activePlan = selectBestPlan(pos, beforeEval, bot, ply, seed);
  }

  // 1b. Curated offline opening book lookup (deterministic, zero eval drop, planChangedChoice = false)
  const bookHit = probeOpeningBook(pos, ply, level.maxBookPly, seed);
  if (bookHit) {
    const evalAfter = evaluate(makeMove(pos, bookHit.mv));
    const botScore = bot === 'w' ? evalAfter.whiteCp : -evalAfter.whiteCp;
    const held = Math.max(0, ply - activePlan.startedAtPly);
    const cooldownRemainingPlies = Math.max(0, activePlan.minHoldPlies - held);
    return {
      decision: {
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
      },
      planState: { active: activePlan },
      logEntry: {
        ply,
        plan: activePlan.plan,
        target: activePlan.target,
        move: bookHit.san,
        baselineMove: bookHit.san,
        planChangedChoice: false,
        evalGivenUp: 0,
        planBonusCp: 0,
        cooldownRemainingPlies,
        ...(abandonedPrevious ? { abandonedPrevious } : {}),
      },
    };
  }

  // Cap plan sacrifice tighter on Advanced (~1850) and Master (~2100) to protect GM Elo ceiling,
  // while always remaining strictly <= MAX_PLAN_EVAL_SACRIFICE_CP (75 cp).
  const tierPlanSacrificeCap =
    level.id === 'master'
      ? 15
      : level.id === 'advanced'
        ? 30
        : MAX_PLAN_EVAL_SACRIFICE_CP;

  // Single deterministic search shared by Run #1 (baseline) and Run #2 (plan bonus)
  const rootMargin = level.maxEvalDropCp + tierPlanSacrificeCap + 40;
  const searchRes = runLevelSearch(pos, level, seed, rootMargin);
  const rawBest = searchRes.candidates[0];
  if (!rawBest) return null;

  // Run #1: Baseline (no plan bonus), exact same seed
  const baseline = selectBaselineFromSearch(pos, level, seed, searchRes, style);
  if (!baseline) return null;

  let chosenCand: CandidateMove;
  let chosenBonus = 0;

  if (level.alwaysPlayMateInOne && rawBest.mateIn === 1) {
    chosenCand = rawBest;
    chosenBonus = 0;
  } else {
    // Run #2: With plan bonus, exact same seed, strictly capped at tierPlanSacrificeCap <= 75
    const baselineNotMated = baseline.chosenScoreCp > -MATE_THRESHOLD;
    const planScored: { adj: CandidateMove; rawCp: number; bonus: number }[] = [];

    for (const c of searchRes.candidates) {
      const evalSacrifice = baseline.chosenScoreCp - c.scoreCp;
      if (evalSacrifice > tierPlanSacrificeCap) continue;
      if (baselineNotMated && c.scoreCp <= -MATE_THRESHOLD) continue;

      const bonus = computePlanMoveBonus(pos, beforeEval, c, activePlan, bot) + styleBonusCp(pos, c, style);
      planScored.push({
        adj: { ...c, scoreCp: c.scoreCp + bonus },
        rawCp: c.scoreCp,
        bonus,
      });
    }

    if (planScored.length === 0) {
      const fb = searchRes.candidates.find((c) => movesEqual(c.mv, baseline.mv)) ?? rawBest;
      chosenCand = fb;
      chosenBonus = computePlanMoveBonus(pos, beforeEval, fb, activePlan, bot);
    } else {
      planScored.sort((a, b) => b.adj.scoreCp - a.adj.scoreCp);
      const planBestScore = planScored[0].adj.scoreCp;
      const pool = planScored
        .filter((item) => planBestScore - item.adj.scoreCp <= level.maxEvalDropCp)
        .slice(0, 6)
        .map((item) => item.adj);

      const pickedAdj =
        pool.length <= 1 || level.maxEvalDropCp <= 0
          ? planScored[0].adj
          : pickWeightedCandidate(pool, planBestScore, level.temperatureCp, seed, pos.hash);

      const match = planScored.find((item) => movesEqual(item.adj.mv, pickedAdj.mv)) ?? planScored[0];
      chosenCand = { ...match.adj, scoreCp: match.rawCp };
      chosenBonus = match.bonus;
    }
  }

  const planChangedChoice = !movesEqual(chosenCand.mv, baseline.mv);
  const evalGivenUp = planChangedChoice ? baseline.chosenScoreCp - chosenCand.scoreCp : 0;
  const held = Math.max(0, ply - activePlan.startedAtPly);
  const cooldownRemainingPlies = Math.max(0, activePlan.minHoldPlies - held);

  const decision: LevelMoveDecision = {
    mv: chosenCand.mv,
    san: chosenCand.san,
    levelId: level.id,
    bestScoreCp: rawBest.scoreCp,
    chosenScoreCp: chosenCand.scoreCp,
    evalDropCp: Math.max(0, rawBest.scoreCp - chosenCand.scoreCp),
    candidatesConsidered: Math.min(6, searchRes.candidates.length),
    depthReached: searchRes.depthReached,
    nodes: searchRes.nodes,
    seed,
    evalAfter: chosenCand.evalAfter,
  };

  const logEntry: PlanLogEntry = {
    ply,
    plan: activePlan.plan,
    target: activePlan.target,
    move: chosenCand.san,
    baselineMove: baseline.san,
    planChangedChoice,
    evalGivenUp,
    planBonusCp: chosenBonus,
    cooldownRemainingPlies,
    ...(abandonedPrevious ? { abandonedPrevious } : {}),
  };

  return {
    decision,
    planState: { active: activePlan },
    logEntry,
  };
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
