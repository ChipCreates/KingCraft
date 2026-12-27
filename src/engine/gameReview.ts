import {
  Color,
  gameStatus,
  makeMove,
  Move,
  moveToSan,
  moveUci,
  parseFen,
  parseUciMove,
  Position,
} from './core';
import { search } from './search';

export type MoveClassification = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

export interface ClassificationCounts {
  best: number;
  good: number;
  inaccuracy: number;
  mistake: number;
  blunder: number;
}

export interface PlyReviewEntry {
  ply: number;
  side: Color;
  playedSan: string;
  playedUci: string;
  bestSan: string;
  bestUci: string;
  evalBeforeWhiteCp: number;
  evalAfterWhiteCp: number;
  cpLoss: number;
  winProbLoss: number;
  accuracy: number;
  classification: MoveClassification;
}

export interface TurningPoint {
  ply: number;
  side: Color;
  moveLabel: string;
  playedSan: string;
  playedUci: string;
  bestSan: string;
  bestUci: string;
  cpLoss: number;
  winProbLoss: number;
  evalBeforeWhiteCp: number;
  evalAfterWhiteCp: number;
  classification: MoveClassification;
  summary: string;
}

export interface GameReviewReport {
  version: 1;
  startFen: string;
  totalPlies: number;
  whiteAccuracy: number;
  blackAccuracy: number;
  whiteCounts: ClassificationCounts;
  blackCounts: ClassificationCounts;
  /** Evaluation in centipawns from White's perspective at ply 0..totalPlies. */
  evalCurveWhiteCp: number[];
  plies: PlyReviewEntry[];
  turningPoints: TurningPoint[];
  elapsedMs: number;
}

function emptyCounts(): ClassificationCounts {
  return { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** Lichess win-probability curve mapping centipawns (mover POV) into [0, 100]. */
export function centipawnsToWinProb(cp: number): number {
  const clamped = clamp(cp, -1200, 1200);
  const expTerm = Math.exp(-0.00368208 * clamped);
  return 50 + 50 * (2 / (1 + expTerm) - 1);
}

/** Single-move accuracy percentage [0, 100] from mover's win-probability drop. */
export function moveAccuracyFromWinDrop(winBefore: number, winAfter: number): number {
  const drop = Math.max(0, winBefore - winAfter);
  const raw = 103.1668 * Math.exp(-0.04354 * drop) - 3.1669;
  return clamp(raw, 0, 100);
}

export function classifyCentipawnLoss(cpLoss: number, matchedBest: boolean): MoveClassification {
  if (matchedBest || cpLoss <= 10) return 'best';
  if (cpLoss <= 45) return 'good';
  if (cpLoss <= 110) return 'inaccuracy';
  if (cpLoss <= 220) return 'mistake';
  return 'blunder';
}

export function formatEvalWhiteCp(cp: number): string {
  if (Math.abs(cp) >= 9000) return cp > 0 ? '+M' : '-M';
  const pawns = cp / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

function formatMoveLabel(ply: number, san: string): string {
  const moveNum = Math.ceil(ply / 2);
  return ply % 2 === 1 ? `${moveNum}. ${san}` : `${moveNum}... ${san}`;
}

function buildTurningPointSummary(
  side: Color,
  playedSan: string,
  bestSan: string,
  classification: MoveClassification,
  beforeCp: number,
  afterCp: number
): string {
  const actor = side === 'w' ? 'White' : 'Black';
  const verb =
    classification === 'blunder'
      ? 'blundered with'
      : classification === 'mistake'
        ? 'slipped with'
        : 'lost ground with';
  return `${actor} ${verb} ${playedSan} (${formatEvalWhiteCp(beforeCp)} → ${formatEvalWhiteCp(afterCp)}). Best was ${bestSan}.`;
}

/**
 * Evaluates a complete (or in-progress) game offline using bounded-window alpha-beta search.
 * Single search per ply keeps a 60–80 ply game review comfortably around 1–2.5 seconds in a Worker.
 */
export interface ReviewNodeEval {
  whiteCp: number;
  bestSan: string;
  bestUci: string;
}

/** Node evaluator: production worker supplies Rust/WASM search; default is
 * the TypeScript fallback search. Classification/accuracy stay orchestration. */
export type ReviewNodeEvaluator = (
  pos: Position,
  idx: number,
  maxDepth: number,
  maxNodes: number,
  seed: number
) => ReviewNodeEval;

export function analyzeGame(
  startFen: string,
  uciMoves: string[],
  seed = 1337,
  nodeEvaluator?: ReviewNodeEvaluator
): GameReviewReport | null {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const parsed = parseFen(startFen);
  if (!parsed.ok) return null;

  const positions: Position[] = [parsed.position];
  const playedMoves: { move: Move; san: string; uci: string; side: Color }[] = [];

  let cur = parsed.position;
  for (let i = 0; i < uciMoves.length; i++) {
    const mv = parseUciMove(cur, uciMoves[i]);
    if (!mv) {
      // Invalid history must fail explicitly, not silently truncate.
      throw new Error(`analyzeGame: illegal UCI move at ply ${i + 1}: ${uciMoves[i]}`);
    }
    const san = moveToSan(cur, mv);
    const uci = moveUci(mv);
    playedMoves.push({ move: mv, san, uci, side: cur.sideToMove });
    cur = makeMove(cur, mv);
    positions.push(cur);
  }

  const totalPlies = playedMoves.length;
  const whiteCounts = emptyCounts();
  const blackCounts = emptyCounts();

  if (totalPlies === 0) {
    return {
      version: 1,
      startFen,
      totalPlies: 0,
      whiteAccuracy: 100,
      blackAccuracy: 100,
      whiteCounts,
      blackCounts,
      evalCurveWhiteCp: [0],
      plies: [],
      turningPoints: [],
      elapsedMs: 0,
    };
  }

  // Adaptive per-ply budget so typical 60-ply games finish in ~2-3s off-thread in TypeScript
  const maxDepth = 3;
  const maxNodes = totalPlies <= 45 ? 3_800 : totalPlies <= 85 ? 2_800 : 2_000;

  type NodeEval = ReviewNodeEval;

  const evalNode = (pos: Position, idx: number): NodeEval => {
    if (nodeEvaluator) {
      return nodeEvaluator(pos, idx, maxDepth, maxNodes, (seed + idx * 37) >>> 0);
    }
    const st = gameStatus(pos);
    if (st.kind === 'Checkmate') {
      const whiteCp = st.winner === 'w' ? 10_000 : -10_000;
      return { whiteCp, bestSan: '', bestUci: '' };
    }
    if (st.kind === 'Draw') {
      return { whiteCp: 0, bestSan: '', bestUci: '' };
    }
    const res = search(
      pos,
      {
        maxDepth,
        maxNodes,
        ttEntries: 16_384,
        rootWindowMargin: 120,
      },
      (seed + idx * 37) >>> 0
    );
    const bestCand = res.candidates[0];
    const bestScoreCp = bestCand?.scoreCp ?? res.staticEval.sideToMoveCp;
    const whiteCp = pos.sideToMove === 'w' ? bestScoreCp : -bestScoreCp;
    return {
      whiteCp,
      bestSan: bestCand?.san ?? '',
      bestUci: res.bestMove ? moveUci(res.bestMove) : '',
    };
  };

  const nodeEvals: NodeEval[] = new Array(totalPlies + 1);
  for (let i = 0; i <= totalPlies; i++) {
    nodeEvals[i] = evalNode(positions[i], i);
  }

  const evalCurveWhiteCp = nodeEvals.map((e) => e.whiteCp);
  const plies: PlyReviewEntry[] = [];
  let whiteAccSum = 0;
  let whiteMoveCount = 0;
  let blackAccSum = 0;
  let blackMoveCount = 0;

  for (let i = 0; i < totalPlies; i++) {
    const played = playedMoves[i];
    const before = nodeEvals[i];
    const after = nodeEvals[i + 1];

    const bestUci = before.bestUci || played.uci;
    const bestSan = before.bestSan || played.san;
    const matchedBest = played.uci === bestUci;

    const beforeMoverCp = played.side === 'w' ? before.whiteCp : -before.whiteCp;
    const afterMoverCp = played.side === 'w' ? after.whiteCp : -after.whiteCp;

    let cpLoss = 0;
    if (!matchedBest) {
      // Avoid penalizing a move that still delivers a forced mate
      if (beforeMoverCp >= 9000 && afterMoverCp >= 9000) {
        cpLoss = 0;
      } else {
        const cappedBefore = clamp(beforeMoverCp, -1200, 1200);
        const cappedAfter = clamp(afterMoverCp, -1200, 1200);
        cpLoss = Math.max(0, Math.round(cappedBefore - cappedAfter));
      }
    }

    const winBefore = centipawnsToWinProb(beforeMoverCp);
    const winAfter = matchedBest ? winBefore : centipawnsToWinProb(afterMoverCp);
    const winProbLoss = Math.max(0, Number((winBefore - winAfter).toFixed(1)));
    const accuracy = matchedBest
      ? 100
      : Number(moveAccuracyFromWinDrop(winBefore, winAfter).toFixed(1));
    const classification = classifyCentipawnLoss(cpLoss, matchedBest);

    if (played.side === 'w') {
      whiteCounts[classification]++;
      whiteAccSum += accuracy;
      whiteMoveCount++;
    } else {
      blackCounts[classification]++;
      blackAccSum += accuracy;
      blackMoveCount++;
    }

    plies.push({
      ply: i + 1,
      side: played.side,
      playedSan: played.san,
      playedUci: played.uci,
      bestSan,
      bestUci,
      evalBeforeWhiteCp: before.whiteCp,
      evalAfterWhiteCp: after.whiteCp,
      cpLoss,
      winProbLoss,
      accuracy,
      classification,
    });
  }

  const turningPoints: TurningPoint[] = plies
    .filter((p) => p.classification !== 'best' && (p.cpLoss >= 46 || p.winProbLoss >= 7))
    .map((p) => ({
      entry: p,
      severity: p.winProbLoss * 3 + Math.min(p.cpLoss, 600) * 0.15,
    }))
    .sort((a, b) => b.severity - a.severity)
    .slice(0, 3)
    .map(({ entry }) => ({
      ply: entry.ply,
      side: entry.side,
      moveLabel: formatMoveLabel(entry.ply, entry.playedSan),
      playedSan: entry.playedSan,
      playedUci: entry.playedUci,
      bestSan: entry.bestSan,
      bestUci: entry.bestUci,
      cpLoss: entry.cpLoss,
      winProbLoss: entry.winProbLoss,
      evalBeforeWhiteCp: entry.evalBeforeWhiteCp,
      evalAfterWhiteCp: entry.evalAfterWhiteCp,
      classification: entry.classification,
      summary: buildTurningPointSummary(
        entry.side,
        entry.playedSan,
        entry.bestSan,
        entry.classification,
        entry.evalBeforeWhiteCp,
        entry.evalAfterWhiteCp
      ),
    }));

  const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    version: 1,
    startFen,
    totalPlies,
    whiteAccuracy: whiteMoveCount > 0 ? Number((whiteAccSum / whiteMoveCount).toFixed(1)) : 100,
    blackAccuracy: blackMoveCount > 0 ? Number((blackAccSum / blackMoveCount).toFixed(1)) : 100,
    whiteCounts,
    blackCounts,
    evalCurveWhiteCp,
    plies,
    turningPoints,
    elapsedMs: Math.max(1, Math.round(finishedAt - startedAt)),
  };
}
