import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Flame,
  Lightbulb,
  PlayCircle,
  RotateCcw,
  Settings,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import {
  Color,
  gameStatus,
  inCheck,
  legalMoves,
  makeMove,
  Move,
  moveToSan,
  parseFen,
  parseSan,
  Position,
  toAlgebraic,
  toFen,
} from '../engine/core';
import { useAppSettings } from '../engine/settings';
import { playChessSound } from '../engine/sound';
import {
  BranchNode,
  CORE_CURRICULUM,
  evaluateLessonMove,
  getLevel1OpponentCaptures,
  gradeLevel1Captures,
  gradeLevel2Guess,
  Lesson,
  LessonStage,
  LEVEL2_MARGIN_CP,
  Level1GradeResult,
  Level2Challenge,
  Level2GradeResult,
  STAGE_META,
} from '../engine/tutor';
import {
  appendConfidenceRecord,
  appendUnlistedMoveLog,
  ConfidenceLevel,
  loadTutorProfile,
  recordLessonReview,
  REVIEW_INTERVALS_DAYS,
  summarizeCalibration,
  TutorProfile,
} from '../engine/tutorStore';
import { engineWorkerClient } from '../engine/workerClient';
import { BoardArrow, ChessBoard } from './ChessBoard';

type LessonStep = 'idea' | 'example' | 'guess' | 'lookahead' | 'playout';
type LookAheadMode = 'level1' | 'level2';

const STEP_LABELS: { id: LessonStep; short: string; label: string }[] = [
  { id: 'idea', short: 'Idea', label: '1. Idea' },
  { id: 'example', short: 'Example', label: '2. Example' },
  { id: 'guess', short: 'Guess', label: '3. Guess Move' },
  { id: 'lookahead', short: 'Look-Ahead', label: '4. Look-Ahead' },
  { id: 'playout', short: 'Play Out', label: '5. Play Out' },
];

const CONFIDENCE_OPTIONS: { value: ConfidenceLevel; short: string; label: string }[] = [
  { value: 'low', short: 'Low', label: 'Not sure' },
  { value: 'medium', short: 'Med', label: 'Fairly sure' },
  { value: 'high', short: 'High', label: 'Certain' },
];

function parseLessonPos(fen: string): Position {
  const parsed = parseFen(fen);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.position;
}

interface TutorViewProps {
  onOpenSettings?: () => void;
  profileVersion?: number;
}

export const TutorView: React.FC<TutorViewProps> = ({
  onOpenSettings,
  profileVersion = 0,
}) => {
  const { settings } = useAppSettings();
  const soundEnabledRef = useRef(settings.soundEnabled);
  soundEnabledRef.current = settings.soundEnabled;

  const lessons = CORE_CURRICULUM.lessons;
  const [selectedLessonId, setSelectedLessonId] = useState<string>(lessons[0].id);
  const [selectedStage, setSelectedStage] = useState<LessonStage>(lessons[0].stage);
  const [mobileCurriculumOpen, setMobileCurriculumOpen] = useState<boolean>(false);
  const [reviewStageFilter, setReviewStageFilter] = useState<LessonStage | 'all'>('all');
  const [step, setStep] = useState<LessonStep>('idea');
  const [showReviewPanel, setShowReviewPanel] = useState<boolean>(false);

  const [profile, setProfile] = useState<TutorProfile>(() => loadTutorProfile());

  useEffect(() => {
    setProfile(loadTutorProfile());
  }, [profileVersion]);

  const lesson: Lesson = useMemo(
    () => lessons.find((l) => l.id === selectedLessonId) ?? lessons[0],
    [lessons, selectedLessonId]
  );

  const lessonPlayerColor: Color = useMemo(
    () => parseLessonPos(lesson.fen).sideToMove,
    [lesson.fen]
  );

  // Step 2 (Example) state
  const [examplePly, setExamplePly] = useState<number>(0);

  // Step 3 (Guess the move) state
  const [guessPos, setGuessPos] = useState<Position>(() => parseLessonPos(lesson.fen));
  const [activeNodes, setActiveNodes] = useState<BranchNode[]>(lesson.root);
  const [movePath, setMovePath] = useState<string[]>([]);
  const [guessSelectedSq, setGuessSelectedSq] = useState<number | null>(null);
  const [guessLastMove, setGuessLastMove] = useState<Move | null>(null);
  const [hintsRevealed, setHintsRevealed] = useState<number>(0);
  const [solutionArrow, setSolutionArrow] = useState<BoardArrow | null>(null);
  const [attemptsAtNode, setAttemptsAtNode] = useState<number>(0);
  const [confidence, setConfidence] = useState<ConfidenceLevel>('medium');
  const [guessComplete, setGuessComplete] = useState<boolean>(false);
  const [guessFeedback, setGuessFeedback] = useState<{
    tone: 'neutral' | 'success' | 'refutation' | 'unlisted';
    title: string;
    body: string;
  } | null>(null);

  // Step 4 (Look-Ahead Levels 1 & 2) state
  const [lookAheadMode, setLookAheadMode] = useState<LookAheadMode>('level1');
  const [laPos, setLaPos] = useState<Position>(() => parseLessonPos(lesson.playOutFen));
  const [laConfidence, setLaConfidence] = useState<ConfidenceLevel>('medium');
  const [laFirstAttempt, setLaFirstAttempt] = useState<boolean>(true);
  const [l1SelectedSquares, setL1SelectedSquares] = useState<number[]>([]);
  const [l1Grade, setL1Grade] = useState<Level1GradeResult | null>(null);
  const [l2Challenge, setL2Challenge] = useState<Level2Challenge | null>(null);
  const [l2Loading, setL2Loading] = useState<boolean>(false);
  const [l2SelectedSq, setL2SelectedSq] = useState<number | null>(null);
  const [l2Grade, setL2Grade] = useState<Level2GradeResult | null>(null);
  const [l2PosAfterReply, setL2PosAfterReply] = useState<Position | null>(null);

  // Step 5 (Play It Out vs chess-engine) state
  const [playOutPos, setPlayOutPos] = useState<Position>(() => parseLessonPos(lesson.playOutFen));
  const [playOutSelectedSq, setPlayOutSelectedSq] = useState<number | null>(null);
  const [playOutLastMove, setPlayOutLastMove] = useState<Move | null>(null);
  const [playOutThinking, setPlayOutThinking] = useState<boolean>(false);
  const [playOutMoves, setPlayOutMoves] = useState<string[]>([]);

  const playOutTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (playOutTimerRef.current !== null) window.clearTimeout(playOutTimerRef.current);
    };
  }, []);

  const resetLessonStates = (target: Lesson, initialStep: LessonStep = 'idea') => {
    setSelectedLessonId(target.id);
    setSelectedStage(target.stage);
    setMobileCurriculumOpen(false);
    setStep(initialStep);
    setShowReviewPanel(false);
    setExamplePly(0);

    setGuessPos(parseLessonPos(target.fen));
    setActiveNodes(target.root);
    setMovePath([]);
    setGuessSelectedSq(null);
    setGuessLastMove(null);
    setHintsRevealed(0);
    setSolutionArrow(null);
    setAttemptsAtNode(0);
    setConfidence('medium');
    setGuessComplete(false);
    setGuessFeedback(null);

    const laBase = parseLessonPos(target.playOutFen);
    setLaPos(laBase);
    setLookAheadMode('level1');
    setLaConfidence('medium');
    setLaFirstAttempt(true);
    setL1SelectedSquares([]);
    setL1Grade(null);
    setL2Challenge(null);
    setL2SelectedSq(null);
    setL2Grade(null);
    setL2PosAfterReply(null);

    setPlayOutPos(parseLessonPos(target.playOutFen));
    setPlayOutSelectedSq(null);
    setPlayOutLastMove(null);
    setPlayOutThinking(false);
    setPlayOutMoves([]);
  };

  const exampleTrail = useMemo(() => {
    const start = parseLessonPos(lesson.exampleFen);
    const list: { pos: Position; lastMove: Move | null; san: string | null }[] = [
      { pos: start, lastMove: null, san: null },
    ];
    let cur = start;
    for (const san of lesson.exampleMoves) {
      const mv = parseSan(cur, san);
      if (!mv) break;
      cur = makeMove(cur, mv);
      list.push({ pos: cur, lastMove: mv, san });
    }
    return list;
  }, [lesson]);

  const guessLegalMoves = useMemo(() => legalMoves(guessPos), [guessPos]);

  const handleGuessSquareClick = (sq: number) => {
    if (guessComplete) return;
    if (guessSelectedSq !== null) {
      const candidates = guessLegalMoves.filter((m) => m.from === guessSelectedSq && m.to === sq);
      if (candidates.length > 0) {
        const chosen = candidates.find((m) => m.promotion === 'q') ?? candidates[0];
        submitGuessMove(chosen);
        return;
      }
    }
    const piece = guessPos.board[sq];
    if (piece && piece.color === guessPos.sideToMove) {
      setGuessSelectedSq(sq === guessSelectedSq ? null : sq);
    } else {
      setGuessSelectedSq(null);
    }
  };

  const handleGuessDrop = (from: number, to: number) => {
    if (guessComplete) return;
    const candidates = guessLegalMoves.filter((m) => m.from === from && m.to === to);
    if (candidates.length === 0) return;
    const chosen = candidates.find((m) => m.promotion === 'q') ?? candidates[0];
    submitGuessMove(chosen);
  };

  const handleShowSolution = () => {
    const mainNode = activeNodes.find((n) => n.role === 'player' && n.correct);
    if (!mainNode) return;
    const mv = parseSan(guessPos, mainNode.move);
    if (!mv) return;
    setHintsRevealed(lesson.hints.length);
    setSolutionArrow({ from: mv.from, to: mv.to, kind: 'gold' });
    setGuessFeedback({
      tone: 'neutral',
      title: `Solution: ${mainNode.move}`,
      body: mainNode.feedback,
    });
  };

  const submitGuessMove = (mv: Move) => {
    const isFirst = attemptsAtNode === 0;
    const outcome = evaluateLessonMove({
      lesson,
      position: guessPos,
      activeNodes,
      movePath,
      hintsUsed: hintsRevealed,
      mv,
    });
    setGuessSelectedSq(null);
    setSolutionArrow(null);

    if (outcome.kind === 'lesson-complete') {
      const updatedProfile = appendConfidenceRecord(profile, {
        lessonId: lesson.id,
        lessonVersion: lesson.version,
        exerciseKind: 'lesson-move',
        movePath,
        hintsUsed: hintsRevealed,
        firstAttempt: isFirst,
        rating: confidence,
        correct: true,
      });
      const passedCleanly = isFirst && hintsRevealed === 0;
      setProfile(recordLessonReview(updatedProfile, lesson.id, lesson.version, passedCleanly));

      setGuessPos(outcome.nextPosition);
      setMovePath(outcome.nextMovePath);
      setGuessLastMove(mv);
      setGuessComplete(true);
      setGuessFeedback({
        tone: 'success',
        title: `Correct — ${outcome.playerSan}`,
        body: outcome.feedback,
      });
      playChessSound('game-end', soundEnabledRef.current);
    } else if (outcome.kind === 'correct-advance') {
      setProfile(
        appendConfidenceRecord(profile, {
          lessonId: lesson.id,
          lessonVersion: lesson.version,
          exerciseKind: 'lesson-move',
          movePath,
          hintsUsed: hintsRevealed,
          firstAttempt: isFirst,
          rating: confidence,
          correct: true,
        })
      );

      setGuessPos(outcome.nextPosition);
      setMovePath(outcome.nextMovePath);
      setActiveNodes(outcome.nextNodes);
      setAttemptsAtNode(0);
      setGuessLastMove(outcome.opponentReplyMove ?? mv);
      setGuessFeedback({
        tone: 'success',
        title: outcome.opponentReplySan
          ? `${outcome.playerSan} · Reply ${outcome.opponentReplySan}`
          : `Correct — ${outcome.playerSan}`,
        body: outcome.opponentFeedback
          ? `${outcome.feedback} ${outcome.opponentFeedback}`
          : outcome.feedback,
      });
      playChessSound(inCheck(outcome.nextPosition) ? 'check' : 'move', soundEnabledRef.current);
    } else if (outcome.kind === 'scripted-refutation') {
      const p1 = appendConfidenceRecord(profile, {
        lessonId: lesson.id,
        lessonVersion: lesson.version,
        exerciseKind: 'lesson-move',
        movePath,
        hintsUsed: hintsRevealed,
        firstAttempt: isFirst,
        rating: confidence,
        correct: false,
      });
      setProfile(recordLessonReview(p1, lesson.id, lesson.version, false));
      setAttemptsAtNode((a) => a + 1);
      setGuessFeedback({
        tone: 'refutation',
        title: `Not quite — ${outcome.playerSan}`,
        body: outcome.feedback,
      });
      playChessSound('capture', soundEnabledRef.current);
    } else {
      const p1 = appendUnlistedMoveLog(profile, lesson.id, movePath, outcome.playerSan);
      const p2 = appendConfidenceRecord(p1, {
        lessonId: lesson.id,
        lessonVersion: lesson.version,
        exerciseKind: 'lesson-move',
        movePath,
        hintsUsed: hintsRevealed,
        firstAttempt: isFirst,
        rating: confidence,
        correct: false,
      });
      setProfile(p2);
      setAttemptsAtNode((a) => a + 1);
      setGuessFeedback({
        tone: 'unlisted',
        title: `Unlisted move (${outcome.playerSan})`,
        body: outcome.suggestedHint
          ? `That move is legal, but outside this lesson's key idea. Hint: ${outcome.suggestedHint}`
          : 'That move is legal, but outside this lesson’s main idea. Try another move or open a hint.',
      });
    }
  };

  useEffect(() => {
    if (step !== 'lookahead' || lookAheadMode !== 'level2') return;
    if (l2Challenge) return;

    const controller = new AbortController();
    setL2Loading(true);
    const fen = toFen(laPos);
    const seed = 42;

    void engineWorkerClient
      .requestLevel2Challenge({ fen, seed }, controller.signal)
      .then((challenge) => {
        if (controller.signal.aborted) return;
        setL2Challenge(challenge);
        setL2Loading(false);
      });

    return () => controller.abort();
  }, [step, lookAheadMode, laPos, l2Challenge]);

  const handleL1SquareClick = (sq: number) => {
    if (l1Grade) return;
    setL1SelectedSquares((prev) =>
      prev.includes(sq) ? prev.filter((x) => x !== sq) : [...prev, sq]
    );
  };

  const submitLevel1 = () => {
    const grade = gradeLevel1Captures(laPos, l1SelectedSquares);
    setL1Grade(grade);
    setProfile(
      appendConfidenceRecord(profile, {
        lessonId: lesson.id,
        lessonVersion: lesson.version,
        exerciseKind: 'lookahead-level1',
        movePath: ['lookahead-l1'],
        hintsUsed: 0,
        firstAttempt: laFirstAttempt,
        rating: laConfidence,
        correct: grade.exactMatch,
        capturedTargets: l1SelectedSquares.map(toAlgebraic),
      })
    );
    setLaFirstAttempt(false);
    playChessSound(grade.exactMatch ? 'game-end' : 'move', soundEnabledRef.current);
  };

  const laLegalMoves = useMemo(() => legalMoves(laPos), [laPos]);

  const handleL2SquareClick = (sq: number) => {
    if (l2Grade || !l2Challenge) return;
    if (l2SelectedSq !== null) {
      const matching = laLegalMoves.filter((m) => m.from === l2SelectedSq && m.to === sq);
      if (matching.length > 0) {
        const chosen = matching.find((m) => m.promotion === 'q') ?? matching[0];
        const san = moveToSan(laPos, chosen);
        const grade = gradeLevel2Guess(l2Challenge, chosen, san);
        setL2Grade(grade);
        setL2SelectedSq(null);
        setL2PosAfterReply(makeMove(laPos, grade.replyToPlay.mv));
        setProfile(
          appendConfidenceRecord(profile, {
            lessonId: lesson.id,
            lessonVersion: lesson.version,
            exerciseKind: 'lookahead-level2',
            movePath: ['lookahead-l2'],
            hintsUsed: 0,
            firstAttempt: laFirstAttempt,
            rating: laConfidence,
            correct: grade.accepted,
            predictedReplySan: san,
          })
        );
        setLaFirstAttempt(false);
        playChessSound(grade.accepted ? 'game-end' : 'move', soundEnabledRef.current);
        return;
      }
    }
    const piece = laPos.board[sq];
    if (piece && piece.color === laPos.sideToMove) {
      setL2SelectedSq(sq === l2SelectedSq ? null : sq);
    } else {
      setL2SelectedSq(null);
    }
  };

  const handleL2Drop = (from: number, to: number) => {
    if (l2Grade || !l2Challenge) return;
    const matching = laLegalMoves.filter((m) => m.from === from && m.to === to);
    if (matching.length === 0) return;
    const chosen = matching.find((m) => m.promotion === 'q') ?? matching[0];
    const san = moveToSan(laPos, chosen);
    const grade = gradeLevel2Guess(l2Challenge, chosen, san);
    setL2Grade(grade);
    setL2SelectedSq(null);
    setL2PosAfterReply(makeMove(laPos, grade.replyToPlay.mv));
    setProfile(
      appendConfidenceRecord(profile, {
        lessonId: lesson.id,
        lessonVersion: lesson.version,
        exerciseKind: 'lookahead-level2',
        movePath: ['lookahead-l2'],
        hintsUsed: 0,
        firstAttempt: laFirstAttempt,
        rating: laConfidence,
        correct: grade.accepted,
        predictedReplySan: san,
      })
    );
    setLaFirstAttempt(false);
    playChessSound(grade.accepted ? 'game-end' : 'move', soundEnabledRef.current);
  };

  const l1MarkedSquares = useMemo(() => {
    const map: Record<number, 'selected' | 'correct' | 'missed' | 'extra'> = {};
    if (!l1Grade) {
      for (const sq of l1SelectedSquares) map[sq] = 'selected';
    } else {
      for (const sq of l1Grade.expectedSquares) {
        map[sq] = l1Grade.missedSquares.includes(sq) ? 'missed' : 'correct';
      }
      for (const sq of l1Grade.extraSquares) map[sq] = 'extra';
    }
    return map;
  }, [l1SelectedSquares, l1Grade]);

  const playOutStatus = useMemo(() => gameStatus(playOutPos), [playOutPos]);
  const playOutLegalMoves = useMemo(() => legalMoves(playOutPos), [playOutPos]);

  useEffect(() => {
    if (step !== 'playout') return;
    if (playOutStatus.kind !== 'Ongoing') return;
    if (playOutPos.sideToMove === lessonPlayerColor) return;

    const controller = new AbortController();
    setPlayOutThinking(true);
    const fen = toFen(playOutPos);

    void engineWorkerClient
      .requestEngineMove(
        {
          fen,
          maxDepth: 3,
          maxNodes: 10_000,
          seed: 100 + playOutMoves.length,
        },
        controller.signal
      )
      .then((result) => {
        if (controller.signal.aborted) return;
        const bestMove = result?.bestMove ?? null;
        if (!bestMove) {
          setPlayOutThinking(false);
          return;
        }
        playOutTimerRef.current = window.setTimeout(() => {
          if (controller.signal.aborted) return;
          const san = moveToSan(playOutPos, bestMove);
          const next = makeMove(playOutPos, bestMove);
          setPlayOutPos(next);
          setPlayOutLastMove(bestMove);
          setPlayOutMoves((m) => [...m, san]);
          setPlayOutThinking(false);
          playChessSound(
            inCheck(next) ? 'check' : bestMove.isCapture ? 'capture' : 'move',
            soundEnabledRef.current
          );
        }, 360);
      });

    return () => {
      controller.abort();
      if (playOutTimerRef.current !== null) window.clearTimeout(playOutTimerRef.current);
    };
  }, [step, playOutPos, playOutStatus, lessonPlayerColor, playOutMoves.length]);

  const handlePlayOutClick = (sq: number) => {
    if (playOutThinking || playOutStatus.kind !== 'Ongoing') return;
    if (playOutPos.sideToMove !== lessonPlayerColor) return;

    if (playOutSelectedSq !== null) {
      const matching = playOutLegalMoves.filter((m) => m.from === playOutSelectedSq && m.to === sq);
      if (matching.length > 0) {
        const chosen = matching.find((m) => m.promotion === 'q') ?? matching[0];
        const san = moveToSan(playOutPos, chosen);
        const next = makeMove(playOutPos, chosen);
        setPlayOutPos(next);
        setPlayOutLastMove(chosen);
        setPlayOutMoves((m) => [...m, san]);
        setPlayOutSelectedSq(null);
        playChessSound(
          inCheck(next) ? 'check' : chosen.isCapture ? 'capture' : 'move',
          soundEnabledRef.current
        );
        return;
      }
    }
    const piece = playOutPos.board[sq];
    if (piece && piece.color === lessonPlayerColor) {
      setPlayOutSelectedSq(sq === playOutSelectedSq ? null : sq);
    } else {
      setPlayOutSelectedSq(null);
    }
  };

  const handlePlayOutDrop = (from: number, to: number) => {
    if (playOutThinking || playOutStatus.kind !== 'Ongoing') return;
    if (playOutPos.sideToMove !== lessonPlayerColor) return;
    const matching = playOutLegalMoves.filter((m) => m.from === from && m.to === to);
    if (matching.length === 0) return;
    const chosen = matching.find((m) => m.promotion === 'q') ?? matching[0];
    const san = moveToSan(playOutPos, chosen);
    const next = makeMove(playOutPos, chosen);
    setPlayOutPos(next);
    setPlayOutLastMove(chosen);
    setPlayOutMoves((m) => [...m, san]);
    setPlayOutSelectedSq(null);
    playChessSound(
      inCheck(next) ? 'check' : chosen.isCapture ? 'capture' : 'move',
      soundEnabledRef.current
    );
  };

  const calibration = useMemo(
    () => summarizeCalibration(profile.confidenceLog),
    [profile.confidenceLog]
  );

  const overallAccuracyPct = useMemo(() => {
    const total =
      calibration.low.totalFirstAttempts +
      calibration.medium.totalFirstAttempts +
      calibration.high.totalFirstAttempts;
    if (total === 0) return null;
    const correct =
      calibration.low.correctFirstAttempts +
      calibration.medium.correctFirstAttempts +
      calibration.high.correctFirstAttempts;
    return Math.round((correct / total) * 100);
  }, [calibration]);

  const intervalBuckets = useMemo(() => {
    const counts = REVIEW_INTERVALS_DAYS.map(() => 0);
    for (const item of lessons) {
      const rec = profile.reviews.find((r) => r.lessonId === item.id);
      const idx = rec ? Math.min(rec.stageIndex, counts.length - 1) : 0;
      counts[idx] += 1;
    }
    return counts;
  }, [lessons, profile.reviews]);

  const activeLessonReview = profile.reviews.find((r) => r.lessonId === lesson.id);
  const currentLessonIndex = lessons.findIndex((l) => l.id === lesson.id);
  const currentStepIndex = STEP_LABELS.findIndex((s) => s.id === step);
  const flipped = lessonPlayerColor === 'b';
  const l1AllCaptures = useMemo(() => getLevel1OpponentCaptures(laPos), [laPos]);

  const stageOrder: { id: LessonStage; short: string }[] = [
    { id: 'basics', short: 'Basics' },
    { id: 'openings', short: 'Openings' },
    { id: 'middlegame', short: 'Middle' },
    { id: 'endgames', short: 'Endgames' },
  ];

  const lessonsInSelectedStage = useMemo(
    () => lessons.filter((l) => l.stage === selectedStage),
    [lessons, selectedStage]
  );

  const stageCompletion = useMemo(() => {
    const out: Record<LessonStage, { done: number; total: number }> = {
      basics: { done: 0, total: 0 },
      openings: { done: 0, total: 0 },
      middlegame: { done: 0, total: 0 },
      endgames: { done: 0, total: 0 },
    };
    for (const item of lessons) {
      out[item.stage].total += 1;
      const rec = profile.reviews.find((r) => r.lessonId === item.id);
      if (rec && rec.streak > 0) out[item.stage].done += 1;
    }
    return out;
  }, [lessons, profile.reviews]);

  const totalCompletedLessons =
    stageCompletion.basics.done +
    stageCompletion.openings.done +
    stageCompletion.middlegame.done +
    stageCompletion.endgames.done;

  const activeConfidence = step === 'lookahead' ? laConfidence : confidence;
  const setActiveConfidence = (val: ConfidenceLevel) => {
    setConfidence(val);
    setLaConfidence(val);
  };

  const activeBoardArrows = useMemo<BoardArrow[]>(() => {
    if (step === 'example') {
      const mv = exampleTrail[examplePly]?.lastMove;
      return mv ? [{ from: mv.from, to: mv.to, kind: 'gold' }] : [];
    }
    if (step === 'guess' && solutionArrow) {
      return [solutionArrow];
    }
    return [];
  }, [step, exampleTrail, examplePly, solutionArrow]);

  return (
    <div className="space-y-4">
      {/* REVIEW & CALIBRATION FULL WORKSPACE */}
      {showReviewPanel ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 bg-[#111B2E] border border-[#2B3B59] rounded-xl px-4 py-3">
            <div>
              <h1 className="text-base font-semibold text-[#F2F5FA]">
                Spaced Review &amp; Confidence Calibration
              </h1>
              <p className="text-xs text-[#B4C0D4]">
                Strictly offline in local storage · Passing advances 1 → 3 → 7 → 21 days
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowReviewPanel(false)}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#E5B84B]/90 whitespace-nowrap cursor-pointer"
            >
              Back to Lesson
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            <section className="bg-[#111B2E] border border-[#2B3B59] rounded-xl p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-[#F2F5FA]">
                  Spaced Review Schedule (1, 3, 7, 21 days)
                </h2>
                <p className="text-xs text-[#B4C0D4] mt-0.5">
                  Clean passes advance the interval; misses reset strictly back to Day 1.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1 p-1 bg-[#080D18] border border-[#2B3B59] rounded-lg">
                {(
                  [
                    ['all', `All (${lessons.length})`],
                    ['basics', 'Basics'],
                    ['openings', 'Openings'],
                    ['middlegame', 'Middlegame'],
                    ['endgames', 'Endgames'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setReviewStageFilter(id)}
                    className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
                      reviewStageFilter === id
                        ? 'bg-[#E5B84B] text-[#1E1404]'
                        : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="divide-y divide-[#2B3B59] border border-[#2B3B59] rounded-lg overflow-hidden bg-[#080D18] max-h-[460px] overflow-y-auto">
                {lessons
                  .filter((item) => reviewStageFilter === 'all' || item.stage === reviewStageFilter)
                  .map((item) => {
                    const rec = profile.reviews.find((r) => r.lessonId === item.id);
                    const now = Date.now();
                    const due = !rec || new Date(rec.nextDueIso).getTime() <= now;
                    const interval = rec ? REVIEW_INTERVALS_DAYS[rec.stageIndex] : null;
                    return (
                      <div
                        key={item.id}
                        className="p-3.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[#F2F5FA]">{item.title}</div>
                          <div className="text-[#B4C0D4] mt-0.5 tabular-nums">
                            {STAGE_META[item.stage].label}
                            {rec
                              ? ` · Interval: ${interval}d · Streak ${rec.streak} · ${
                                  due ? 'Due now' : `Next ${rec.nextDueIso.slice(0, 10)}`
                                }`
                              : ' · Not started yet'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => resetLessonStates(item, 'guess')}
                          className="px-3 py-1.5 text-xs font-semibold text-[#1E1404] bg-[#E5B84B] border border-[#9C6D16] rounded-lg hover:bg-[#E5B84B]/90 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {rec ? 'Review' : 'Start'}
                        </button>
                      </div>
                    );
                  })}
              </div>
            </section>

            <section className="bg-[#111B2E] border border-[#2B3B59] rounded-xl p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-[#F2F5FA]">
                  Confidence Calibration (First Attempts Only)
                </h2>
                <p className="text-xs text-[#B4C0D4] mt-0.5 tabular-nums">
                  Counts strictly <code className="font-mono text-[#E5B84B]">firstAttempt</code>{' '}
                  ratings ({calibration.ignoredRetryCount} retries excluded) ·{' '}
                  {profile.unlistedMovesLog.length} unlisted moves logged.
                </p>
              </div>

              <div className="space-y-3">
                {(
                  [
                    ['Not sure', calibration.low],
                    ['Fairly sure', calibration.medium],
                    ['Certain', calibration.high],
                  ] as const
                ).map(([label, bucket]) => (
                  <div key={label} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="font-medium text-[#F2F5FA]">{label}</span>
                      <span className="font-mono text-[#E5B84B]">
                        {bucket.accuracyPct !== null
                          ? `${bucket.accuracyPct}% (${bucket.correctFirstAttempts}/${bucket.totalFirstAttempts})`
                          : 'No first attempts yet'}
                      </span>
                    </div>
                    <div className="h-2 bg-[#080D18] border border-[#2B3B59] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#8BC38A]"
                        style={{ width: `${bucket.accuracyPct ?? 0}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-4 border-t border-[#2B3B59] flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-[#B4C0D4] leading-relaxed">
                  Progress stays offline in browser storage. Export or import JSON backups in
                  Settings.
                </div>
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded-lg hover:bg-[#1E2E4D] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5 text-[#E5B84B]" />
                    Manage Backups
                  </button>
                )}
              </div>
            </section>
          </div>
        </div>
      ) : (
        /* MAIN 3-COLUMN ROYAL NAVY TUTOR WORKSPACE */
        <div className="grid grid-cols-1 lg:grid-cols-[272px_minmax(0,1fr)_310px] gap-4 items-start">
          {/* MOBILE TOP HEADER: Current Lesson + Fly-Out Curriculum Trigger */}
          <div className="lg:hidden space-y-2">
            <div className="flex items-center justify-between gap-2 bg-[#111B2E] border border-[#2B3B59] rounded-xl px-3 py-2.5">
              <div className="min-w-0">
                <span className="text-xs font-semibold text-[#E5B84B]">
                  {STAGE_META[lesson.stage].label} · {currentLessonIndex + 1}/{lessons.length}
                </span>
                <h1 className="text-sm font-semibold text-[#F2F5FA] truncate">{lesson.title}</h1>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setMobileCurriculumOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  Lessons
                </button>
                <button
                  type="button"
                  onClick={() => setShowReviewPanel(true)}
                  aria-label="Open spaced review"
                  className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[#17243D] border border-[#2B3B59] shrink-0 cursor-pointer"
                >
                  <Flame className="w-3.5 h-3.5 text-[#E5B84B]" />
                  <span className="font-mono text-xs tabular-nums text-[#F2F5FA]">
                    {activeLessonReview
                      ? `${REVIEW_INTERVALS_DAYS[activeLessonReview.stageIndex]}d`
                      : '1d'}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* MOBILE FLY-OUT CURRICULUM DRAWER */}
          {mobileCurriculumOpen && (
            <div className="lg:hidden fixed inset-0 z-50 flex">
              <div
                className="fixed inset-0 bg-[#050912]/75 backdrop-blur-xs"
                onClick={() => setMobileCurriculumOpen(false)}
                aria-hidden="true"
              />
              <aside
                aria-label="Core curriculum drawer"
                className="relative z-10 w-[88vw] max-w-[340px] h-full bg-[#111B2E] border-r border-[#2B3B59] p-4 flex flex-col gap-3 shadow-2xl"
              >
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#2B3B59]">
                  <div>
                    <h2 className="text-sm font-semibold text-[#F2F5FA]">Core Curriculum</h2>
                    <p className="font-mono text-[11px] tabular-nums text-[#B4C0D4]">
                      {totalCompletedLessons} / {lessons.length} mastered
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMobileCurriculumOpen(false)}
                    aria-label="Close lessons drawer"
                    className="w-8 h-8 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#B4C0D4] hover:text-[#F2F5FA] flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1 p-1 bg-[#080D18] border border-[#2B3B59] rounded-lg">
                  {stageOrder.map((st) => {
                    const active = selectedStage === st.id;
                    const stat = stageCompletion[st.id];
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setSelectedStage(st.id)}
                        className={`px-2 py-1.5 rounded text-xs font-semibold flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#E5B84B] text-[#1E1404]'
                            : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                        }`}
                      >
                        <span className="truncate">{st.short}</span>
                        <span className="font-mono text-[10px] tabular-nums opacity-80">
                          {stat.done}/{stat.total}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex-1 overflow-y-auto space-y-1.5 pr-0.5">
                  {lessonsInSelectedStage.map((item, idx) => {
                    const active = item.id === lesson.id;
                    const review = profile.reviews.find((r) => r.lessonId === item.id);
                    const completed = Boolean(review && review.streak > 0);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => resetLessonStates(item, 'idea')}
                        className={`w-full text-left p-2.5 rounded-lg border flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#17243D] border-[#E5B84B]'
                            : 'bg-[#080D18] border-[#2B3B59] hover:bg-[#17243D]'
                        }`}
                      >
                        <div className="min-w-0">
                          <p
                            className={`text-xs font-semibold truncate ${
                              active ? 'text-[#E5B84B]' : 'text-[#F2F5FA]'
                            }`}
                          >
                            {idx + 1}. {item.title}
                          </p>
                          <p className="font-mono text-[11px] tabular-nums text-[#B4C0D4] mt-0.5 truncate">
                            {completed && review
                              ? `Reviewed · ${REVIEW_INTERVALS_DAYS[review.stageIndex]}d`
                              : active
                                ? `Step ${currentStepIndex + 1} of 5`
                                : 'Ready to practice'}
                          </p>
                        </div>
                        {active ? (
                          <PlayCircle className="w-4 h-4 text-[#E5B84B] shrink-0" />
                        ) : completed ? (
                          <CheckCircle2 className="w-4 h-4 text-[#8BC38A] shrink-0" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-[#B4C0D4] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </aside>
            </div>
          )}

          {/* DESKTOP LEFT COLUMN: Four-Stage Core Curriculum (32 Lessons) */}
          <aside
            aria-label="Core curriculum"
            className="hidden lg:flex bg-[#111B2E] border border-[#2B3B59] rounded-xl p-4 flex-col gap-2.5"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#2B3B59]">
              <h1 className="text-base font-semibold text-[#F2F5FA]">Core Curriculum</h1>
              <span className="font-mono text-xs tabular-nums text-[#E5B84B]">
                {totalCompletedLessons}/{lessons.length}
              </span>
            </div>

            {/* 4-Stage Filter Tabs */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#080D18] border border-[#2B3B59] rounded-lg">
              {stageOrder.map((st) => {
                const active = selectedStage === st.id;
                const stat = stageCompletion[st.id];
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setSelectedStage(st.id)}
                    className={`px-2 py-1.5 rounded text-[11px] font-semibold flex items-center justify-between gap-1 transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#E5B84B] text-[#1E1404]'
                        : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                    }`}
                  >
                    <span>{st.short}</span>
                    <span className="font-mono text-[10px] tabular-nums opacity-85">
                      {stat.done}/{stat.total}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="text-[11px] text-[#B4C0D4] leading-snug">
              {STAGE_META[selectedStage].subtitle}
            </div>

            <div className="flex flex-col gap-1.5 max-h-[430px] overflow-y-auto pr-0.5">
              {lessonsInSelectedStage.map((item, idx) => {
                const active = item.id === lesson.id;
                const review = profile.reviews.find((r) => r.lessonId === item.id);
                const completed = Boolean(review && review.streak > 0);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => resetLessonStates(item, 'idea')}
                    className={`w-full text-left p-2.5 rounded-lg border flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#17243D] border-[#E5B84B]'
                        : 'bg-[#080D18] border-[#2B3B59] hover:bg-[#17243D]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p
                        className={`text-xs font-semibold truncate ${
                          active ? 'text-[#E5B84B]' : 'text-[#F2F5FA]'
                        }`}
                      >
                        {idx + 1}. {item.title}
                      </p>
                      <p
                        className={`font-mono text-[11px] tabular-nums mt-0.5 truncate ${
                          completed
                            ? 'text-[#8BC38A]'
                            : active
                              ? 'text-[#B4C0D4]'
                              : 'text-[#B4C0D4]/80'
                        }`}
                      >
                        {active
                          ? `Step ${currentStepIndex + 1} of 5 · ${STEP_LABELS[currentStepIndex].short}`
                          : completed && review
                            ? `Reviewed · ${REVIEW_INTERVALS_DAYS[review.stageIndex]}d`
                            : 'Ready to practice'}
                      </p>
                    </div>
                    {active ? (
                      <PlayCircle className="w-4 h-4 text-[#E5B84B] shrink-0" />
                    ) : completed ? (
                      <CheckCircle2 className="w-4 h-4 text-[#8BC38A] shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-[#B4C0D4] shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setShowReviewPanel(true)}
              className="mt-1 w-full py-2 px-3 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] hover:bg-[#1E2E4D] hover:border-[#647696] transition-colors cursor-pointer"
            >
              Review &amp; Calibration
            </button>
          </aside>

          {/* CENTER COLUMN: Walnut Interactive Lesson Board + 5-Step Progress Strip */}
          <section
            aria-label="Interactive lesson board"
            className="flex flex-col items-center gap-3 min-w-0"
          >
            <div className="w-full max-w-[520px]">
              {step === 'idea' && (
                <ChessBoard
                  position={parseLessonPos(lesson.fen)}
                  legalMoves={[]}
                  selectedSquare={null}
                  flipped={flipped}
                  interactive={false}
                  maxWidthClass="max-w-[520px]"
                />
              )}

              {step === 'example' && (
                <ChessBoard
                  position={exampleTrail[examplePly]?.pos ?? exampleTrail[0].pos}
                  legalMoves={[]}
                  selectedSquare={null}
                  lastMove={exampleTrail[examplePly]?.lastMove ?? null}
                  arrows={activeBoardArrows}
                  flipped={flipped}
                  interactive={false}
                  maxWidthClass="max-w-[520px]"
                />
              )}

              {step === 'guess' && (
                <ChessBoard
                  position={guessPos}
                  legalMoves={guessComplete ? [] : guessLegalMoves}
                  selectedSquare={guessSelectedSq}
                  lastMove={guessLastMove}
                  arrows={activeBoardArrows}
                  flipped={flipped}
                  onSquareClick={handleGuessSquareClick}
                  onPieceDrop={handleGuessDrop}
                  interactive={!guessComplete}
                  maxWidthClass="max-w-[520px]"
                />
              )}

              {step === 'lookahead' && lookAheadMode === 'level1' && (
                <ChessBoard
                  position={laPos}
                  legalMoves={[]}
                  selectedSquare={null}
                  markedSquares={l1MarkedSquares}
                  flipped={flipped}
                  onSquareClick={handleL1SquareClick}
                  interactive={!l1Grade}
                  maxWidthClass="max-w-[520px]"
                />
              )}

              {step === 'lookahead' && lookAheadMode === 'level2' && (
                <ChessBoard
                  position={l2PosAfterReply ?? laPos}
                  legalMoves={l2Grade ? [] : laLegalMoves}
                  selectedSquare={l2SelectedSq}
                  lastMove={l2Grade?.replyToPlay.mv ?? null}
                  flipped={flipped}
                  onSquareClick={handleL2SquareClick}
                  onPieceDrop={handleL2Drop}
                  interactive={!l2Grade && !l2Loading}
                  maxWidthClass="max-w-[520px]"
                />
              )}

              {step === 'playout' && (
                <ChessBoard
                  position={playOutPos}
                  legalMoves={
                    playOutStatus.kind === 'Ongoing' && playOutPos.sideToMove === lessonPlayerColor
                      ? playOutLegalMoves
                      : []
                  }
                  selectedSquare={playOutSelectedSq}
                  lastMove={playOutLastMove}
                  flipped={flipped}
                  onSquareClick={handlePlayOutClick}
                  onPieceDrop={handlePlayOutDrop}
                  interactive={
                    !playOutThinking &&
                    playOutStatus.kind === 'Ongoing' &&
                    playOutPos.sideToMove === lessonPlayerColor
                  }
                  maxWidthClass="max-w-[520px]"
                />
              )}
            </div>

            {/* 5-Step Interactive Progress Strip */}
            <div className="w-full max-w-[520px] bg-[#111B2E] border border-[#2B3B59] rounded-xl px-3.5 py-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F2F5FA]">Lesson Progress</span>
                <div className="flex items-center gap-1.5 flex-1 max-w-[230px]">
                  {STEP_LABELS.map((s, idx) => {
                    const isCurrent = s.id === step;
                    const isDone = idx < currentStepIndex;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setStep(s.id)}
                        title={s.label}
                        aria-label={s.label}
                        className={`flex-1 h-2 rounded-full transition-colors cursor-pointer ${
                          isCurrent
                            ? 'bg-[#E5B84B]'
                            : isDone
                              ? 'bg-[#8BC38A]'
                              : 'bg-[#25385C] hover:bg-[#647696]'
                        }`}
                      />
                    );
                  })}
                </div>
                <span className="font-mono text-xs tabular-nums text-[#E5B84B] shrink-0">
                  {currentStepIndex + 1} / 5
                </span>
              </div>

              <div className="grid grid-cols-5 gap-1">
                {STEP_LABELS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStep(s.id)}
                    className={`py-1 px-1 rounded text-[11px] font-medium text-center truncate transition-colors cursor-pointer ${
                      step === s.id
                        ? 'bg-[#17243D] text-[#E5B84B] border border-[#E5B84B]/60'
                        : 'text-[#B4C0D4] hover:text-[#F2F5FA] hover:bg-[#17243D]/60 border border-transparent'
                    }`}
                  >
                    {s.short}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* RIGHT COLUMN: Coach Prompt, Confidence Calibration & Spaced Review */}
          <aside aria-label="Lesson prompt and review" className="flex flex-col gap-3 min-w-0">
            {/* Active Step Prompt & Controls Card */}
            <div className="bg-[#111B2E] border border-[#2B3B59] rounded-xl p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#2B3B59]">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E5B84B] truncate">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  {lesson.title}
                </span>
                <span className="font-mono text-[11px] text-[#B4C0D4] shrink-0">
                  {lessonPlayerColor === 'w' ? 'White to move' : 'Black to move'}
                </span>
              </div>

              {/* STEP 1: IDEA */}
              {step === 'idea' && (
                <>
                  <p className="text-xs text-[#F2F5FA] leading-relaxed">{lesson.idea}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setExamplePly(0);
                      setStep('example');
                    }}
                    className="w-full py-2 px-3 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#E5B84B]/90 text-xs font-semibold cursor-pointer"
                  >
                    See Worked Example
                  </button>
                </>
              )}

              {/* STEP 2: EXAMPLE */}
              {step === 'example' && (
                <>
                  <p className="text-xs text-[#F2F5FA] leading-relaxed">{lesson.exampleNote}</p>
                  <div className="flex items-center justify-between gap-2 p-2.5 bg-[#080D18] border border-[#2B3B59] rounded-lg">
                    <span className="font-mono text-xs text-[#E5B84B] tabular-nums">
                      {examplePly}/{exampleTrail.length - 1}
                      {exampleTrail[examplePly]?.san
                        ? ` · ${exampleTrail[examplePly].san}`
                        : ' · Start'}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={examplePly === 0}
                        onClick={() => setExamplePly((p) => Math.max(0, p - 1))}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded hover:bg-[#1E2E4D] disabled:opacity-35 cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={examplePly >= exampleTrail.length - 1}
                        onClick={() =>
                          setExamplePly((p) => Math.min(exampleTrail.length - 1, p + 1))
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded hover:bg-[#1E2E4D] disabled:opacity-35 cursor-pointer"
                      >
                        Next
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStep('guess')}
                    className="w-full py-2 px-3 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#E5B84B]/90 text-xs font-semibold cursor-pointer"
                  >
                    Guess the Move
                  </button>
                </>
              )}

              {/* STEP 3: GUESS THE MOVE */}
              {step === 'guess' && (
                <>
                  <p className="text-xs text-[#F2F5FA] leading-relaxed">
                    {guessComplete
                      ? 'Lesson solved and review interval updated. Continue to Look-Ahead practice.'
                      : 'Rate your confidence below, then play the strongest move on the board.'}
                  </p>

                  {guessFeedback && (
                    <div
                      className={`p-3 rounded-lg border text-xs space-y-1 ${
                        guessFeedback.tone === 'success'
                          ? 'bg-[#214728]/50 border-[#8BC38A]/60 text-[#F2F5FA]'
                          : guessFeedback.tone === 'refutation'
                            ? 'bg-[#93000A]/35 border-[#FFB4AB]/50 text-[#F2F5FA]'
                            : 'bg-[#080D18] border-[#E5B84B]/50 text-[#F2F5FA]'
                      }`}
                    >
                      <div className="font-semibold flex items-center gap-1.5">
                        {guessFeedback.tone === 'success' ? (
                          <CheckCircle2 className="w-4 h-4 text-[#8BC38A] shrink-0" />
                        ) : guessFeedback.tone === 'refutation' ? (
                          <XCircle className="w-4 h-4 text-[#FFB4AB] shrink-0" />
                        ) : (
                          <Lightbulb className="w-4 h-4 text-[#E5B84B] shrink-0" />
                        )}
                        {guessFeedback.title}
                      </div>
                      <p className="text-[#B4C0D4] leading-relaxed">{guessFeedback.body}</p>
                    </div>
                  )}

                  {hintsRevealed > 0 && (
                    <div className="space-y-1.5">
                      {lesson.hints.slice(0, hintsRevealed).map((h, i) => (
                        <div
                          key={i}
                          className="p-2.5 bg-[#080D18] border border-[#2B3B59] rounded-lg text-xs text-[#B4C0D4]"
                        >
                          <span className="font-semibold text-[#E5B84B]">Hint {i + 1}: </span>
                          {h}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {!guessComplete ? (
                      <>
                        <button
                          type="button"
                          disabled={hintsRevealed >= lesson.hints.length}
                          onClick={() =>
                            setHintsRevealed((h) => Math.min(lesson.hints.length, h + 1))
                          }
                          className="py-2 px-2.5 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] hover:bg-[#1E2E4D] disabled:opacity-40 flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Lightbulb className="w-3.5 h-3.5 text-[#E5B84B]" />
                          Hint ({hintsRevealed}/{lesson.hints.length})
                        </button>
                        <button
                          type="button"
                          onClick={handleShowSolution}
                          className="py-2 px-2.5 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#E5B84B]/90 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Solution
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => resetLessonStates(lesson, 'guess')}
                          className="py-2 px-2.5 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] hover:bg-[#1E2E4D] flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Retry
                        </button>
                        <button
                          type="button"
                          onClick={() => setStep('lookahead')}
                          className="py-2 px-2.5 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#E5B84B]/90 text-xs font-semibold cursor-pointer"
                        >
                          Look-Ahead →
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}

              {/* STEP 4: LOOK-AHEAD LEVELS 1 & 2 */}
              {step === 'lookahead' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 p-1 bg-[#080D18] border border-[#2B3B59] rounded-lg gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setLookAheadMode('level1');
                        setL1SelectedSquares([]);
                        setL1Grade(null);
                        setLaFirstAttempt(true);
                      }}
                      className={`py-1.5 px-2 text-xs font-semibold rounded transition-colors cursor-pointer ${
                        lookAheadMode === 'level1'
                          ? 'bg-[#E5B84B] text-[#1E1404]'
                          : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                      }`}
                    >
                      L1: Captures
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLookAheadMode('level2');
                        setL2Grade(null);
                        setL2PosAfterReply(null);
                        setL2SelectedSq(null);
                        setLaFirstAttempt(true);
                      }}
                      className={`py-1.5 px-2 text-xs font-semibold rounded transition-colors cursor-pointer ${
                        lookAheadMode === 'level2'
                          ? 'bg-[#E5B84B] text-[#1E1404]'
                          : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                      }`}
                    >
                      L2: Best Reply
                    </button>
                  </div>

                  {lookAheadMode === 'level1' ? (
                    <div className="space-y-2.5">
                      <p className="text-xs text-[#F2F5FA] leading-relaxed flex items-start gap-1.5">
                        <Eye className="w-4 h-4 text-[#E5B84B] shrink-0 mt-0.5" />
                        <span>
                          Tap every square {laPos.sideToMove === 'w' ? 'White' : 'Black'} can
                          legally capture on (or submit none).
                        </span>
                      </p>
                      <div className="text-xs font-mono text-[#B4C0D4] bg-[#080D18] border border-[#2B3B59] rounded-lg px-2.5 py-2">
                        Selected:{' '}
                        <span className="text-[#E5B84B]">
                          {l1SelectedSquares.length > 0
                            ? l1SelectedSquares.map(toAlgebraic).join(', ')
                            : 'None'}
                        </span>
                      </div>

                      {!l1Grade ? (
                        <button
                          type="button"
                          onClick={submitLevel1}
                          className="w-full py-2 px-3 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#E5B84B]/90 text-xs font-semibold cursor-pointer"
                        >
                          Check Captures
                        </button>
                      ) : (
                        <div className="p-3 rounded-lg bg-[#080D18] border border-[#2B3B59] text-xs space-y-2">
                          <div className="font-semibold flex items-center gap-1.5 text-[#F2F5FA]">
                            {l1Grade.exactMatch ? (
                              <>
                                <CheckCircle2 className="w-4 h-4 text-[#8BC38A]" />
                                Exact match!
                              </>
                            ) : (
                              <>
                                <XCircle className="w-4 h-4 text-[#FFB4AB]" />
                                Missed {l1Grade.missedSquares.length}, extra{' '}
                                {l1Grade.extraSquares.length}
                              </>
                            )}
                          </div>
                          <div className="font-mono text-[#B4C0D4]">
                            Captures:{' '}
                            {l1AllCaptures.length > 0
                              ? l1AllCaptures.map((c) => c.san).join(', ')
                              : 'None'}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setLookAheadMode('level2');
                              setL2Grade(null);
                              setL2PosAfterReply(null);
                              setLaFirstAttempt(true);
                            }}
                            className="w-full py-1.5 px-3 rounded-lg bg-[#E5B84B] text-[#1E1404] text-xs font-semibold cursor-pointer"
                          >
                            Continue to Level 2
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <p className="text-xs text-[#F2F5FA] leading-relaxed">
                        Move a {laPos.sideToMove === 'w' ? 'White' : 'Black'} piece to predict the
                        strongest reply (accepted within{' '}
                        <span className="font-mono text-[#E5B84B]">{LEVEL2_MARGIN_CP} cp</span>).
                      </p>

                      {l2Loading ? (
                        <div className="text-xs text-[#B4C0D4]">
                          Evaluating reply set locally...
                        </div>
                      ) : l2Grade ? (
                        <div className="p-3 rounded-lg bg-[#080D18] border border-[#2B3B59] text-xs space-y-2">
                          <div className="font-semibold text-[#F2F5FA] flex items-center gap-1.5">
                            {l2Grade.accepted ? (
                              <>
                                <CheckCircle2 className="w-4 h-4 text-[#8BC38A]" />
                                Accepted — {l2Grade.guessedSan}
                              </>
                            ) : (
                              <>
                                <XCircle className="w-4 h-4 text-[#FFB4AB]" />
                                Engine plays {l2Grade.replyToPlay.san}
                              </>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-[#B4C0D4]">
                            Top:{' '}
                            {l2Grade.acceptableReplies
                              .map(
                                (r) =>
                                  `${r.san} (${r.deltaFromBestCp === 0 ? 'best' : `-${r.deltaFromBestCp}cp`})`
                              )
                              .join(', ')}
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setL2Grade(null);
                                setL2PosAfterReply(null);
                              }}
                              className="py-1.5 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] text-xs font-semibold cursor-pointer"
                            >
                              Try Again
                            </button>
                            <button
                              type="button"
                              onClick={() => setStep('playout')}
                              className="py-1.5 rounded-lg bg-[#E5B84B] text-[#1E1404] text-xs font-semibold cursor-pointer"
                            >
                              Play Out →
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              )}

              {/* STEP 5: PLAY IT OUT */}
              {step === 'playout' && (
                <div className="space-y-3">
                  <p className="text-xs text-[#F2F5FA] leading-relaxed">
                    Convert this lesson position against KingCraft’s local search engine.
                  </p>
                  <div className="p-2.5 bg-[#080D18] border border-[#2B3B59] rounded-lg text-xs space-y-1">
                    <div className="font-semibold text-[#E5B84B]">
                      {playOutStatus.kind === 'Ongoing'
                        ? playOutThinking
                          ? 'Engine replying...'
                          : playOutPos.sideToMove === lessonPlayerColor
                            ? 'Your move'
                            : 'Engine to move'
                        : playOutStatus.kind === 'Checkmate'
                          ? `Checkmate — ${
                              playOutStatus.winner === lessonPlayerColor ? 'You won!' : 'Engine won'
                            }`
                          : `Draw (${playOutStatus.reason})`}
                    </div>
                    <div className="font-mono text-[#B4C0D4] break-words">
                      {playOutMoves.length > 0 ? playOutMoves.join(' ') : 'No moves played yet.'}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPlayOutPos(parseLessonPos(lesson.playOutFen));
                        setPlayOutSelectedSq(null);
                        setPlayOutLastMove(null);
                        setPlayOutMoves([]);
                        setPlayOutThinking(false);
                      }}
                      className="py-2 px-2.5 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] hover:bg-[#1E2E4D] flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset
                    </button>
                    {(() => {
                      const nextLesson = lessons[(currentLessonIndex + 1) % lessons.length];
                      return (
                        <button
                          type="button"
                          onClick={() => resetLessonStates(nextLesson, 'idea')}
                          className="py-2 px-2.5 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#E5B84B]/90 text-xs font-semibold truncate cursor-pointer"
                        >
                          Next Lesson →
                        </button>
                      );
                    })()}
                  </div>
                </div>
              )}
            </div>

            {/* Confidence Calibration Card */}
            <div className="bg-[#111B2E] border border-[#2B3B59] rounded-xl p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[#F2F5FA]">Confidence Calibration</span>
                <span className="font-mono text-[11px] text-[#B4C0D4]">
                  {attemptsAtNode === 0 ? '1st try' : 'Retry'}
                </span>
              </div>
              <p className="text-xs text-[#B4C0D4]">Rate certainty before committing your move:</p>
              <div className="grid grid-cols-3 p-1 rounded-lg bg-[#080D18] border border-[#2B3B59] gap-1">
                {CONFIDENCE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setActiveConfidence(opt.value)}
                    className={`py-1.5 rounded text-xs font-semibold transition-colors cursor-pointer ${
                      activeConfidence === opt.value
                        ? 'bg-[#E5B84B] text-[#1E1404]'
                        : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                    }`}
                  >
                    {opt.short}
                  </button>
                ))}
              </div>
            </div>

            {/* Spaced Review Schedule Card */}
            <div className="bg-[#111B2E] border border-[#2B3B59] rounded-xl p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[#F2F5FA]">Spaced Review</span>
                <button
                  type="button"
                  onClick={() => setShowReviewPanel(true)}
                  className="font-mono text-xs text-[#8BC38A] hover:underline cursor-pointer"
                >
                  {overallAccuracyPct !== null ? `${overallAccuracyPct}% recall` : 'View stats'}
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1.5 text-center font-mono text-xs tabular-nums">
                {REVIEW_INTERVALS_DAYS.map((days, idx) => {
                  const isCurrentBucket = (activeLessonReview?.stageIndex ?? 0) === idx;
                  return (
                    <button
                      key={days}
                      type="button"
                      onClick={() => setShowReviewPanel(true)}
                      className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                        isCurrentBucket
                          ? 'bg-[#17243D] border-[#E5B84B] text-[#E5B84B]'
                          : 'bg-[#080D18] border-[#2B3B59] text-[#B4C0D4] hover:text-[#F2F5FA]'
                      }`}
                    >
                      <div>{days}d</div>
                      <div className="text-[11px]">{intervalBuckets[idx]}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
