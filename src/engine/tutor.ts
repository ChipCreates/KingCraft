import coreCurriculumJson from '../../lessons/curriculum-v2.json';
import {
  legalMoves,
  makeMove,
  Move,
  movesEqual,
  moveToSan,
  parseFen,
  parseSan,
  Position,
  toAlgebraic,
} from './core';
import { search } from './search';

export type LessonStage = 'basics' | 'openings' | 'middlegame' | 'endgames';

export type BranchNode =
  | {
      role: 'player';
      move: string;
      correct: boolean;
      feedback: string;
      children: BranchNode[];
    }
  | {
      role: 'opponent';
      move: string;
      feedback: string;
      children: BranchNode[];
    };

export interface Lesson {
  id: string;
  version: number;
  stage: LessonStage;
  title: string;
  idea: string;
  exampleFen: string;
  exampleMoves: string[];
  exampleNote: string;
  fen: string;
  playOutFen: string;
  hints: string[];
  source: string;
  license: string;
  root: BranchNode[];
}

export interface LessonPack {
  packId: string;
  packVersion: number;
  license: string;
  lessons: Lesson[];
}

export const CORE_CURRICULUM: LessonPack = coreCurriculumJson as LessonPack;

export const STAGE_META: Record<LessonStage, { order: number; label: string; subtitle: string }> = {
  basics: {
    order: 1,
    label: 'Stage 1 · Basics',
    subtitle: 'Hanging pieces, attacks, and defenses',
  },
  openings: {
    order: 2,
    label: 'Stage 2 · Openings',
    subtitle: 'Development, center control, and early traps',
  },
  middlegame: {
    order: 3,
    label: 'Stage 3 · Middlegame',
    subtitle: 'Forcing tactics and mating patterns',
  },
  endgames: {
    order: 4,
    label: 'Stage 4 · Endgames',
    subtitle: 'Opposition, king activity, and checkmate technique',
  },
};

export function stripSanSuffix(san: string): string {
  return san.replace(/[+#!?]+$/g, '');
}

// =============================================================================
// Lesson Schema v1 Runner (`INTEGRATION_ADDENDUM.md` §2)
// =============================================================================

export type LessonStepOutcome =
  | {
      kind: 'correct-advance';
      playerSan: string;
      feedback: string;
      opponentReplySan: string | null;
      opponentReplyMove: Move | null;
      opponentFeedback: string | null;
      nextPosition: Position;
      nextMovePath: string[];
      nextNodes: BranchNode[];
    }
  | {
      kind: 'lesson-complete';
      playerSan: string;
      feedback: string;
      nextPosition: Position;
      nextMovePath: string[];
    }
  | {
      kind: 'scripted-refutation';
      playerSan: string;
      feedback: string;
    }
  | {
      kind: 'unlisted-legal-move';
      playerSan: string;
      suggestedHint: string | null;
    };

export function evaluateLessonMove(params: {
  lesson: Lesson;
  position: Position;
  activeNodes: BranchNode[];
  movePath: string[];
  hintsUsed: number;
  mv: Move;
}): LessonStepOutcome {
  const { lesson, position, activeNodes, movePath, hintsUsed, mv } = params;
  const playerSan = moveToSan(position, mv);
  const cleanSan = stripSanSuffix(playerSan);

  for (const node of activeNodes) {
    if (node.role !== 'player') continue;
    if (stripSanSuffix(node.move) !== cleanSan) continue;

    if (!node.correct) {
      return {
        kind: 'scripted-refutation',
        playerSan,
        feedback: node.feedback,
      };
    }

    const posAfterPlayer = makeMove(position, mv);
    const pathAfterPlayer = [...movePath, playerSan];

    const firstChild = node.children[0];
    if (firstChild && firstChild.role === 'opponent') {
      const oppMove = parseSan(posAfterPlayer, firstChild.move);
      if (oppMove) {
        const oppSan = moveToSan(posAfterPlayer, oppMove);
        const posAfterOpp = makeMove(posAfterPlayer, oppMove);
        const pathAfterOpp = [...pathAfterPlayer, oppSan];

        if (firstChild.children.length === 0) {
          return {
            kind: 'lesson-complete',
            playerSan,
            feedback: node.feedback,
            nextPosition: posAfterOpp,
            nextMovePath: pathAfterOpp,
          };
        }

        return {
          kind: 'correct-advance',
          playerSan,
          feedback: node.feedback,
          opponentReplySan: oppSan,
          opponentReplyMove: oppMove,
          opponentFeedback: firstChild.feedback,
          nextPosition: posAfterOpp,
          nextMovePath: pathAfterOpp,
          nextNodes: firstChild.children,
        };
      }
    }

    if (node.children.length === 0) {
      return {
        kind: 'lesson-complete',
        playerSan,
        feedback: node.feedback,
        nextPosition: posAfterPlayer,
        nextMovePath: pathAfterPlayer,
      };
    }

    return {
      kind: 'correct-advance',
      playerSan,
      feedback: node.feedback,
      opponentReplySan: null,
      opponentReplyMove: null,
      opponentFeedback: null,
      nextPosition: posAfterPlayer,
      nextMovePath: pathAfterPlayer,
      nextNodes: node.children,
    };
  }

  // Unlisted legal move: board stays put, lesson does NOT advance, logged separately.
  const hintIdx = Math.min(hintsUsed, Math.max(0, lesson.hints.length - 1));
  return {
    kind: 'unlisted-legal-move',
    playerSan,
    suggestedHint: lesson.hints[hintIdx] ?? null,
  };
}

// =============================================================================
// Look-Ahead Level 1 & Level 2 (`INTEGRATION_ADDENDUM.md` §3)
// Strictly uses `chess-core` (L1) and `chess-engine` alone (L2) — NEVER chess-opponent!
// =============================================================================

export const LEVEL2_MARGIN_CP = 30;
export const LEVEL2_MAX_DEPTH = 3;
export const LEVEL2_MAX_NODES = 12_000;

export interface OpponentCaptureItem {
  mv: Move;
  san: string;
  targetSquare: number;
  targetAlgebraic: string;
}

export interface Level1GradeResult {
  exactMatch: boolean;
  expectedSquares: number[];
  missedSquares: number[];
  extraSquares: number[];
  allCaptures: OpponentCaptureItem[];
}

export function getLevel1OpponentCaptures(posAfterPlayerMove: Position): OpponentCaptureItem[] {
  return legalMoves(posAfterPlayerMove)
    .filter((m) => m.isCapture)
    .map((mv) => ({
      mv,
      san: moveToSan(posAfterPlayerMove, mv),
      targetSquare: mv.to,
      targetAlgebraic: toAlgebraic(mv.to),
    }));
}

export function gradeLevel1Captures(
  posAfterPlayerMove: Position,
  guessedSquares: number[]
): Level1GradeResult {
  const allCaptures = getLevel1OpponentCaptures(posAfterPlayerMove);
  const expectedSet = Array.from(new Set(allCaptures.map((c) => c.targetSquare))).sort(
    (a, b) => a - b
  );
  const guessedSet = Array.from(new Set(guessedSquares)).sort((a, b) => a - b);

  const missedSquares = expectedSet.filter((sq) => !guessedSet.includes(sq));
  const extraSquares = guessedSet.filter((sq) => !expectedSet.includes(sq));

  return {
    exactMatch: missedSquares.length === 0 && extraSquares.length === 0,
    expectedSquares: expectedSet,
    missedSquares,
    extraSquares,
    allCaptures,
  };
}

export interface AcceptableReply {
  mv: Move;
  san: string;
  scoreCp: number;
  deltaFromBestCp: number;
}

export interface Level2Challenge {
  bestScoreCp: number;
  marginCp: number;
  acceptableReplies: AcceptableReply[];
  seed: number;
}

export interface Level2GradeResult {
  accepted: boolean;
  guessedSan: string;
  replyToPlay: AcceptableReply;
  acceptableReplies: AcceptableReply[];
}

export function computeLevel2Challenge(
  posAfterPlayerMove: Position,
  seed: number
): Level2Challenge | null {
  const res = search(
    posAfterPlayerMove,
    {
      maxDepth: LEVEL2_MAX_DEPTH,
      maxNodes: LEVEL2_MAX_NODES,
      ttEntries: 16_384,
      rootWindowMargin: LEVEL2_MARGIN_CP + 20,
    },
    seed
  );
  const best = res.candidates[0];
  if (!best) return null;

  const acceptableReplies: AcceptableReply[] = res.candidates
    .filter((c) => best.scoreCp - c.scoreCp <= LEVEL2_MARGIN_CP)
    .map((c) => ({
      mv: c.mv,
      san: c.san,
      scoreCp: c.scoreCp,
      deltaFromBestCp: Math.max(0, best.scoreCp - c.scoreCp),
    }));

  return {
    bestScoreCp: best.scoreCp,
    marginCp: LEVEL2_MARGIN_CP,
    acceptableReplies,
    seed,
  };
}

export function gradeLevel2Guess(
  challenge: Level2Challenge,
  guessedMove: Move,
  guessedSan: string
): Level2GradeResult {
  const matched = challenge.acceptableReplies.find((r) => movesEqual(r.mv, guessedMove));
  if (matched) {
    return {
      accepted: true,
      guessedSan,
      replyToPlay: matched,
      acceptableReplies: challenge.acceptableReplies,
    };
  }
  return {
    accepted: false,
    guessedSan,
    replyToPlay: challenge.acceptableReplies[0],
    acceptableReplies: challenge.acceptableReplies,
  };
}

// =============================================================================
// Phase 4 Lesson Auditor (mirrors `chess-cli check-lessons`)
// =============================================================================

export interface UnlistedCloseMoveWarning {
  movePath: string[];
  correctSan: string;
  correctScoreCp: number;
  unlistedSan: string;
  unlistedScoreCp: number;
  deltaCp: number;
  /** Outclasses the correct move by >margin while correct is not already
   * winning: lesson defect. Otherwise an also-good alternative. */
  defect: boolean;
}

export interface LessonAuditReport {
  lessonId: string;
  stage: LessonStage;
  legalOk: boolean;
  errors: string[];
  unlistedCloseMoves: UnlistedCloseMoveWarning[];
}

export function auditLesson(lesson: Lesson, marginCp = 50, seed = 42): LessonAuditReport {
  const errors: string[] = [];
  const unlistedCloseMoves: UnlistedCloseMoveWarning[] = [];

  const exParsed = parseFen(lesson.exampleFen);
  if (!exParsed.ok) errors.push(`Invalid exampleFen: ${exParsed.error}`);
  const playOutParsed = parseFen(lesson.playOutFen);
  if (!playOutParsed.ok) errors.push(`Invalid playOutFen: ${playOutParsed.error}`);

  const rootParsed = parseFen(lesson.fen);
  if (!rootParsed.ok) {
    errors.push(`Invalid fen: ${rootParsed.error}`);
    return {
      lessonId: lesson.id,
      stage: lesson.stage,
      legalOk: false,
      errors,
      unlistedCloseMoves,
    };
  }

  const walk = (pos: Position, nodes: BranchNode[], path: string[]) => {
    const listedPlayer: string[] = [];
    const correctPlayer: string[] = [];

    for (const node of nodes) {
      const parsedMove = parseSan(pos, node.move);
      if (!parsedMove) {
        errors.push(`Illegal ${node.role} move '${node.move}' at [${path.join(' ')}]`);
        continue;
      }
      if (node.role === 'player') {
        const clean = stripSanSuffix(node.move);
        listedPlayer.push(clean);
        if (node.correct) correctPlayer.push(clean);
      }
      const next = makeMove(pos, parsedMove);
      walk(next, node.children, [...path, node.move]);
    }

    if (correctPlayer.length > 0) {
      // Depth 5: depth 3 cannot see through sacrificial lessons and flags
      // every quiet move (mirrors AUDIT_MAX_DEPTH in chess-tutor).
      const res = search(pos, { maxDepth: 5, maxNodes: 250_000, ttEntries: 65_536 }, seed);
      const bestCorrect = res.candidates.find((c) =>
        correctPlayer.includes(stripSanSuffix(c.san))
      );
      if (bestCorrect) {
        for (const cand of res.candidates) {
          const clean = stripSanSuffix(cand.san);
          if (!listedPlayer.includes(clean)) {
            const delta = bestCorrect.scoreCp - cand.scoreCp;
            if (delta <= marginCp) {
              unlistedCloseMoves.push({
                movePath: path,
                correctSan: bestCorrect.san,
                correctScoreCp: bestCorrect.scoreCp,
                unlistedSan: cand.san,
                unlistedScoreCp: cand.scoreCp,
                deltaCp: delta,
                defect: delta < -marginCp && bestCorrect.scoreCp < 75,
              });
            }
          }
        }
      }
    }
  };

  walk(rootParsed.position, lesson.root, []);

  return {
    lessonId: lesson.id,
    stage: lesson.stage,
    legalOk: errors.length === 0,
    errors,
    unlistedCloseMoves,
  };
}
