import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Lightbulb,
  RotateCcw,
  Upload,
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
import { playChessSound } from '../engine/sound';
import {
  BranchNode,
  computeLevel2Challenge,
  CORE_CURRICULUM,
  evaluateLessonMove,
  getLevel1OpponentCaptures,
  gradeLevel1Captures,
  gradeLevel2Guess,
  Lesson,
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
  exportTutorProfileJson,
  importTutorProfileJson,
  loadTutorProfile,
  recordLessonReview,
  REVIEW_INTERVALS_DAYS,
  summarizeCalibration,
  TutorProfile,
} from '../engine/tutorStore';
import type { WorkerRequest, WorkerResponse } from '../engine/engine.worker';
import { ChessBoard } from './ChessBoard';

type LessonStep = 'idea' | 'example' | 'guess' | 'lookahead' | 'playout';
type LookAheadMode = 'level1' | 'level2';

const STEP_LABELS: { id: LessonStep; label: string }[] = [
  { id: 'idea', label: '1. Idea' },
  { id: 'example', label: '2. Example' },
  { id: 'guess', label: '3. Guess the Move' },
  { id: 'lookahead', label: '4. Look-Ahead' },
  { id: 'playout', label: '5. Play It Out' },
];

const CONFIDENCE_OPTIONS: { value: ConfidenceLevel; label: string }[] = [
  { value: 'low', label: 'Not sure' },
  { value: 'medium', label: 'Fairly sure' },
  { value: 'high', label: 'Certain' },
];

function parseLessonPos(fen: string): Position {
  const parsed = parseFen(fen);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.position;
}

export const TutorView: React.FC = () => {
  const lessons = CORE_CURRICULUM.lessons;
  const [selectedLessonId, setSelectedLessonId] = useState<string>(lessons[0].id);
  const [step, setStep] = useState<LessonStep>('idea');
  const [showReviewPanel, setShowReviewPanel] = useState<boolean>(false);

  const [profile, setProfile] = useState<TutorProfile>(() => loadTutorProfile());
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);

  const lesson: Lesson = useMemo(
    () => lessons.find((l) => l.id === selectedLessonId) ?? lessons[0],
    [lessons, selectedLessonId]
  );

  // Player side is determined by the starting FEN of the lesson
  const lessonPlayerColor: Color = useMemo(
    () => parseLessonPos(lesson.fen).sideToMove,
    [lesson.fen]
  );

  // Step 2 (Example) state
  const [examplePly, setExamplePly] = useState<number>(0);

  // Step 3 (Guess the move — Lesson Schema v1) state
  const [guessPos, setGuessPos] = useState<Position>(() => parseLessonPos(lesson.fen));
  const [activeNodes, setActiveNodes] = useState<BranchNode[]>(lesson.root);
  const [movePath, setMovePath] = useState<string[]>([]);
  const [guessSelectedSq, setGuessSelectedSq] = useState<number | null>(null);
  const [guessLastMove, setGuessLastMove] = useState<Move | null>(null);
  const [hintsRevealed, setHintsRevealed] = useState<number>(0);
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
  // Level 1 capture target squares selected by user
  const [l1SelectedSquares, setL1SelectedSquares] = useState<number[]>([]);
  const [l1Grade, setL1Grade] = useState<Level1GradeResult | null>(null);
  // Level 2 reply prediction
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

  // Web Worker for Level 2 (chess-engine alone) and Play-It-Out (chess-engine alone)
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef<number>(0);

  useEffect(() => {
    try {
      workerRef.current = new Worker(new URL('../engine/engine.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      workerRef.current = null;
    }
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  // Reset per-lesson states whenever the selected lesson changes
  const resetLessonStates = (target: Lesson, initialStep: LessonStep = 'idea') => {
    setSelectedLessonId(target.id);
    setStep(initialStep);
    setShowReviewPanel(false);
    setExamplePly(0);

    setGuessPos(parseLessonPos(target.fen));
    setActiveNodes(target.root);
    setMovePath([]);
    setGuessSelectedSq(null);
    setGuessLastMove(null);
    setHintsRevealed(0);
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

  // Compute Example positions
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

  // Step 3: Guess the move handler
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
      playChessSound('game-end', true);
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
          ? `${outcome.playerSan} · Opponent replies ${outcome.opponentReplySan}`
          : `Correct — ${outcome.playerSan}`,
        body: outcome.opponentFeedback
          ? `${outcome.feedback} ${outcome.opponentFeedback}`
          : outcome.feedback,
      });
      playChessSound(inCheck(outcome.nextPosition) ? 'check' : 'move', true);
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
      // A miss resets spaced review interval to day 1 (`INTEGRATION_ADDENDUM.md` §4)
      setProfile(recordLessonReview(p1, lesson.id, lesson.version, false));
      setAttemptsAtNode((a) => a + 1);
      setGuessFeedback({
        tone: 'refutation',
        title: `Not quite — ${outcome.playerSan}`,
        body: outcome.feedback,
      });
      playChessSound('capture', true);
    } else {
      // Unlisted legal move: board stays at current position, does NOT advance, logged separately!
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
        title: `Unlisted legal move (${outcome.playerSan})`,
        body: outcome.suggestedHint
          ? `That move is legal, but it is outside this lesson's key idea. Try again — hint: ${outcome.suggestedHint}`
          : 'That move is legal, but it is outside this lesson’s main idea. Try another move or open a hint.',
      });
    }
  };

  // Step 4: Load Look-Ahead Level 2 acceptable reply set from `chess-engine` alone via Web Worker
  useEffect(() => {
    if (step !== 'lookahead' || lookAheadMode !== 'level2') return;
    if (l2Challenge) return;

    const reqId = ++reqIdRef.current;
    setL2Loading(true);
    const fen = toFen(laPos);
    const seed = 42;

    const worker = workerRef.current;
    if (worker) {
      const onMsg = (ev: MessageEvent<WorkerResponse>) => {
        if (ev.data.id !== reqId || ev.data.type !== 'lookahead-l2') return;
        worker.removeEventListener('message', onMsg);
        setL2Challenge(ev.data.challenge);
        setL2Loading(false);
      };
      worker.addEventListener('message', onMsg);
      worker.postMessage({ id: reqId, type: 'lookahead-l2', fen, seed } satisfies WorkerRequest);
      return () => worker.removeEventListener('message', onMsg);
    } else {
      setL2Challenge(computeLevel2Challenge(laPos, seed));
      setL2Loading(false);
    }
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
    playChessSound(grade.exactMatch ? 'game-end' : 'move', true);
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
        playChessSound(grade.accepted ? 'game-end' : 'move', true);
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

  // Level 1 marked squares overlay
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

  // Step 5: Play It Out vs chess-engine (always in Web Worker)
  const playOutStatus = useMemo(() => gameStatus(playOutPos), [playOutPos]);
  const playOutLegalMoves = useMemo(() => legalMoves(playOutPos), [playOutPos]);

  useEffect(() => {
    if (step !== 'playout') return;
    if (playOutStatus.kind !== 'Ongoing') return;
    if (playOutPos.sideToMove === lessonPlayerColor) return;

    const reqId = ++reqIdRef.current;
    setPlayOutThinking(true);
    const fen = toFen(playOutPos);
    const worker = workerRef.current;

    const applyEngineReply = (bestMove: Move | null) => {
      if (!bestMove) {
        setPlayOutThinking(false);
        return;
      }
      window.setTimeout(() => {
        if (reqIdRef.current !== reqId) return;
        const san = moveToSan(playOutPos, bestMove);
        const next = makeMove(playOutPos, bestMove);
        setPlayOutPos(next);
        setPlayOutLastMove(bestMove);
        setPlayOutMoves((m) => [...m, san]);
        setPlayOutThinking(false);
        playChessSound(inCheck(next) ? 'check' : bestMove.isCapture ? 'capture' : 'move', true);
      }, 360);
    };

    if (worker) {
      const onMsg = (ev: MessageEvent<WorkerResponse>) => {
        if (ev.data.id !== reqId || ev.data.type !== 'engine-move') return;
        worker.removeEventListener('message', onMsg);
        applyEngineReply(ev.data.result?.bestMove ?? null);
      };
      worker.addEventListener('message', onMsg);
      worker.postMessage({
        id: reqId,
        type: 'engine-move',
        fen,
        maxDepth: 3,
        maxNodes: 10_000,
        seed: 100 + playOutMoves.length,
      } satisfies WorkerRequest);
      return () => worker.removeEventListener('message', onMsg);
    }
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
        playChessSound(inCheck(next) ? 'check' : chosen.isCapture ? 'capture' : 'move', true);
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

  const calibration = useMemo(
    () => summarizeCalibration(profile.confidenceLog),
    [profile.confidenceLog]
  );

  const handleExportProfile = () => {
    const json = exportTutorProfileJson(profile);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'kingcraft-tutor-profile.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportProfile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const res = importTutorProfileJson(text);
      if (!res.ok) {
        setImportError(res.error);
        setImportSuccess(null);
      } else {
        setProfile(res.profile);
        setImportError(null);
        setImportSuccess('Imported local tutor profile.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const flipped = lessonPlayerColor === 'b';
  const l1AllCaptures = useMemo(() => getLevel1OpponentCaptures(laPos), [laPos]);

  return (
    <div className="space-y-6">
      {/* Stage curriculum selector bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {lessons.map((item) => {
            const active = !showReviewPanel && item.id === lesson.id;
            const review = profile.reviews.find((r) => r.lessonId === item.id);
            const meta = STAGE_META[item.stage];
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => resetLessonStates(item, 'idea')}
                className={`px-3.5 py-2 rounded-md border text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#14532D] text-white border-[#14532D]'
                    : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className={`text-[11px] ${active ? 'text-emerald-100' : 'text-slate-500'}`}>
                  {meta.label}
                  {review ? ` · Day ${REVIEW_INTERVALS_DAYS[review.stageIndex]}` : ''}
                </div>
                <div className="text-xs font-semibold whitespace-nowrap">{item.title}</div>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setShowReviewPanel((v) => !v)}
          className={`px-3.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            showReviewPanel
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
          }`}
        >
          {showReviewPanel ? 'Back to Lesson' : 'Review & Calibration'}
        </button>
      </div>

      {/* SPACED REVIEW & CONFIDENCE CALIBRATION VIEW */}
      {showReviewPanel ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Spaced Review Schedule (1, 3, 7, 21 days)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Passing a lesson advances its interval; missing resets strictly back to Day 1.
              </p>
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
              {lessons.map((item) => {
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
                      <div className="font-semibold text-slate-900">{item.title}</div>
                      <div className="text-slate-500 mt-0.5 tabular-nums">
                        {STAGE_META[item.stage].label}
                        {rec
                          ? ` · Interval: ${interval}d · Streak ${rec.streak} · ${due ? 'Due now' : `Next due ${rec.nextDueIso.slice(0, 10)}`}`
                          : ' · Not started yet'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => resetLessonStates(item, 'guess')}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {rec ? 'Review' : 'Start'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Confidence Calibration (First Attempts Only)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                Counts strictly <code className="font-mono">firstAttempt: true</code> ratings (
                {calibration.ignoredRetryCount} retries excluded) ·{' '}
                {profile.unlistedMovesLog.length} unlisted legal moves logged separately.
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
                <div key={label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span className="font-medium text-slate-800">{label}</span>
                    <span className="font-mono text-slate-600">
                      {bucket.accuracyPct !== null
                        ? `${bucket.accuracyPct}% (${bucket.correctFirstAttempts}/${bucket.totalFirstAttempts})`
                        : 'No first attempts yet'}
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-sm overflow-hidden">
                    <div
                      className="h-full bg-[#14532D]"
                      style={{ width: `${bucket.accuracyPct ?? 0}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-2.5">
              <div className="text-xs text-slate-500 leading-relaxed">
                Your progress stays offline in browser storage. Clearing browser data erases it—export a JSON backup anytime.
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportProfile}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Progress JSON
                </button>
                <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Import JSON
                  <input
                    type="file"
                    accept="application/json"
                    onChange={handleImportProfile}
                    className="sr-only"
                  />
                </label>
              </div>
              {importError && <p className="text-xs text-red-700">{importError}</p>}
              {importSuccess && <p className="text-xs text-[#14532D]">{importSuccess}</p>}
            </div>
          </section>
        </div>
      ) : (
        /* ACTIVE LESSON TWO-ZONE SANDBOX */
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,540px)_1fr] gap-6 items-start">
          {/* Left Interactive Board Stage */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <div className="text-xs text-slate-500">
                  {STAGE_META[lesson.stage].label} · v{lesson.version} · {lesson.license}
                </div>
                <h2 className="font-display text-lg font-bold text-slate-900">{lesson.title}</h2>
              </div>
              <span className="text-xs font-medium text-slate-600 whitespace-nowrap">
                You play {lessonPlayerColor === 'w' ? 'White' : 'Black'}
              </span>
            </div>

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
                flipped={flipped}
                onSquareClick={handleGuessSquareClick}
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
                interactive={
                  !playOutThinking &&
                  playOutStatus.kind === 'Ongoing' &&
                  playOutPos.sideToMove === lessonPlayerColor
                }
                maxWidthClass="max-w-[520px]"
              />
            )}

            <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
              <span>Source: {lesson.source}</span>
              <span className="font-mono">id: {lesson.id}</span>
            </div>
          </section>

          {/* Right Concept & Interactive Step Deck */}
          <aside className="bg-white border border-slate-200 rounded-lg overflow-hidden min-w-0">
            {/* 5-step lesson progression bar */}
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center gap-1 bg-slate-50">
              {STEP_LABELS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStep(s.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    step === s.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="p-5 space-y-5">
              {/* STEP 1: IDEA */}
              {step === 'idea' && (
                <>
                  <div className="space-y-2">
                    <h3 className="text-base font-semibold text-slate-900">The Core Idea</h3>
                    <p className="text-sm text-slate-700 leading-relaxed">{lesson.idea}</p>
                  </div>
                  <div className="pt-3 border-t border-slate-200 flex items-center justify-between">
                    <span className="text-xs text-slate-500">
                      Next: walk through the pattern move by move.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setExamplePly(0);
                        setStep('example');
                      }}
                      className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] whitespace-nowrap cursor-pointer"
                    >
                      See Example
                    </button>
                  </div>
                </>
              )}

              {/* STEP 2: EXAMPLE */}
              {step === 'example' && (
                <>
                  <div className="space-y-2">
                    <h3 className="text-base font-semibold text-slate-900">Worked Example</h3>
                    <p className="text-sm text-slate-700 leading-relaxed">{lesson.exampleNote}</p>
                  </div>

                  <div className="flex items-center justify-between gap-3 p-3 bg-slate-50 border border-slate-200 rounded-md">
                    <div className="text-xs font-mono text-slate-700 tabular-nums">
                      Step {examplePly} of {exampleTrail.length - 1}
                      {exampleTrail[examplePly]?.san
                        ? ` · Played ${exampleTrail[examplePly].san}`
                        : ' · Starting position'}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={examplePly === 0}
                        onClick={() => setExamplePly((p) => Math.max(0, p - 1))}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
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
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      >
                        Next
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-200 flex items-center justify-between">
                    <span className="text-xs text-slate-500">
                      Ready to find the move on your own?
                    </span>
                    <button
                      type="button"
                      onClick={() => setStep('guess')}
                      className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] whitespace-nowrap cursor-pointer"
                    >
                      Guess the Move
                    </button>
                  </div>
                </>
              )}

              {/* STEP 3: GUESS THE MOVE */}
              {step === 'guess' && (
                <>
                  <div className="space-y-2">
                    <h3 className="text-base font-semibold text-slate-900">
                      {guessComplete ? 'Lesson Solved' : 'Your Turn — Find the Best Move'}
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {guessComplete
                        ? 'Your spaced review interval has been updated. Continue to Look-Ahead practice or play out the position.'
                        : 'Rate your confidence first, then click a piece and its destination square on the board.'}
                    </p>
                  </div>

                  {!guessComplete && (
                    <div className="space-y-2">
                      <div className="text-xs font-medium text-slate-700">
                        Confidence before moving{' '}
                        <span className="text-slate-400 font-normal">
                          ({attemptsAtNode === 0 ? 'counts for calibration' : 'retry — excluded from calibration'})
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {CONFIDENCE_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setConfidence(opt.value)}
                            className={`py-2 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                              confidence === opt.value
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {guessFeedback && (
                    <div
                      className={`p-3.5 rounded-md border text-xs space-y-1 ${
                        guessFeedback.tone === 'success'
                          ? 'bg-emerald-50/70 border-emerald-200 text-slate-900'
                          : guessFeedback.tone === 'refutation'
                            ? 'bg-amber-50/70 border-amber-200 text-slate-900'
                            : 'bg-slate-50 border-slate-200 text-slate-900'
                      }`}
                    >
                      <div className="font-semibold flex items-center gap-1.5">
                        {guessFeedback.tone === 'success' ? (
                          <CheckCircle2 className="w-4 h-4 text-[#14532D] shrink-0" />
                        ) : (
                          <XCircle className="w-4 h-4 text-amber-700 shrink-0" />
                        )}
                        {guessFeedback.title}
                      </div>
                      <p className="text-slate-700 leading-relaxed">{guessFeedback.body}</p>
                    </div>
                  )}

                  {hintsRevealed > 0 && (
                    <div className="space-y-2">
                      {lesson.hints.slice(0, hintsRevealed).map((h, i) => (
                        <div
                          key={i}
                          className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700"
                        >
                          <span className="font-semibold text-slate-900">Hint {i + 1}: </span>
                          {h}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {!guessComplete && (
                        <button
                          type="button"
                          disabled={hintsRevealed >= lesson.hints.length}
                          onClick={() => setHintsRevealed((h) => Math.min(lesson.hints.length, h + 1))}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                        >
                          <Lightbulb className="w-3.5 h-3.5" />
                          Hint ({hintsRevealed}/{lesson.hints.length})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => resetLessonStates(lesson, 'guess')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Retry
                      </button>
                    </div>

                    {guessComplete && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setStep('lookahead')}
                          className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] whitespace-nowrap cursor-pointer"
                        >
                          Practice Look-Ahead
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* STEP 4: LOOK-AHEAD LEVELS 1 & 2 */}
              {step === 'lookahead' && (
                <>
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
                    <button
                      type="button"
                      onClick={() => {
                        setLookAheadMode('level1');
                        setL1SelectedSquares([]);
                        setL1Grade(null);
                        setLaFirstAttempt(true);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                        lookAheadMode === 'level1'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Level 1: Opponent Captures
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
                      className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                        lookAheadMode === 'level2'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Level 2: Predict Reply
                    </button>
                  </div>

                  {/* Confidence selector for Look-Ahead */}
                  {((lookAheadMode === 'level1' && !l1Grade) ||
                    (lookAheadMode === 'level2' && !l2Grade)) && (
                    <div className="grid grid-cols-3 gap-1.5">
                      {CONFIDENCE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setLaConfidence(opt.value)}
                          className={`py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                            laConfidence === opt.value
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {lookAheadMode === 'level1' ? (
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                          <Eye className="w-4 h-4 text-[#14532D]" />
                          Name every square {laPos.sideToMove === 'w' ? 'White' : 'Black'} can capture on
                        </h3>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          Generated directly from <code className="font-mono">chess-core</code>. Click every target square the side to move can legally capture, or submit with zero squares selected if no legal capture exists.
                        </p>
                      </div>

                      <div className="text-xs font-mono text-slate-700">
                        Selected target squares:{' '}
                        <strong>
                          {l1SelectedSquares.length > 0
                            ? l1SelectedSquares.map(toAlgebraic).join(', ')
                            : 'None (no legal captures)'}
                        </strong>
                      </div>

                      {!l1Grade ? (
                        <button
                          type="button"
                          onClick={submitLevel1}
                          className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] cursor-pointer"
                        >
                          Check Captures
                        </button>
                      ) : (
                        <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50 text-xs space-y-2">
                          <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                            {l1Grade.exactMatch ? (
                              <>
                                <CheckCircle2 className="w-4 h-4 text-[#14532D]" />
                                Exact match!
                              </>
                            ) : (
                              <>
                                <XCircle className="w-4 h-4 text-amber-700" />
                                Missed {l1Grade.missedSquares.length}, extra {l1Grade.extraSquares.length}
                              </>
                            )}
                          </div>
                          <div className="text-slate-700 font-mono">
                            Legal captures:{' '}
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
                            className="px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] cursor-pointer"
                          >
                            Continue to Level 2
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <h3 className="text-sm font-semibold text-slate-900">
                          Predict {laPos.sideToMove === 'w' ? 'White' : 'Black'}&rsquo;s best reply
                        </h3>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          Evaluated by <code className="font-mono">chess-engine</code> alone (fixed node budget &amp; seed). Any reply within{' '}
                          <span className="font-mono">{LEVEL2_MARGIN_CP} cp</span> of the engine&rsquo;s best move is accepted and played on the board.
                        </p>
                      </div>

                      {l2Loading ? (
                        <div className="text-xs text-slate-500">
                          Calculating acceptable reply set in Web Worker...
                        </div>
                      ) : l2Grade ? (
                        <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50 text-xs space-y-2">
                          <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                            {l2Grade.accepted ? (
                              <>
                                <CheckCircle2 className="w-4 h-4 text-[#14532D]" />
                                Accepted — {l2Grade.guessedSan} is within {LEVEL2_MARGIN_CP} cp of best
                              </>
                            ) : (
                              <>
                                <XCircle className="w-4 h-4 text-amber-700" />
                                You predicted {l2Grade.guessedSan}; engine plays {l2Grade.replyToPlay.san}
                              </>
                            )}
                          </div>
                          <div className="text-slate-700 font-mono">
                            Acceptable set (≤ {LEVEL2_MARGIN_CP} cp):{' '}
                            {l2Grade.acceptableReplies
                              .map((r) => `${r.san} (${r.deltaFromBestCp === 0 ? 'best' : `-${r.deltaFromBestCp}cp`})`)
                              .join(', ')}
                          </div>
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setL2Grade(null);
                                setL2PosAfterReply(null);
                              }}
                              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                            >
                              Try Again
                            </button>
                            <button
                              type="button"
                              onClick={() => setStep('playout')}
                              className="px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] cursor-pointer"
                            >
                              Play It Out
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs text-slate-500">
                          Click a {laPos.sideToMove === 'w' ? 'White' : 'Black'} piece on the board and move it to predict the reply.
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {/* STEP 5: PLAY IT OUT */}
              {step === 'playout' && (
                <>
                  <div className="space-y-1.5">
                    <h3 className="text-base font-semibold text-slate-900">
                      Play It Out Against the Engine
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Finish this position from the lesson against <code className="font-mono">chess-engine</code> to practice converting the pattern into a full result.
                    </p>
                  </div>

                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs space-y-1.5">
                    <div className="font-medium text-slate-900">
                      {playOutStatus.kind === 'Ongoing'
                        ? playOutThinking
                          ? 'Engine is replying...'
                          : playOutPos.sideToMove === lessonPlayerColor
                            ? 'Your move'
                            : 'Engine to move'
                        : playOutStatus.kind === 'Checkmate'
                          ? `Checkmate — ${playOutStatus.winner === lessonPlayerColor ? 'You won!' : 'Engine won'}`
                          : `Draw (${playOutStatus.reason})`}
                    </div>
                    <div className="font-mono text-slate-600 break-words">
                      {playOutMoves.length > 0 ? playOutMoves.join(' ') : 'No moves played yet.'}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPlayOutPos(parseLessonPos(lesson.playOutFen));
                        setPlayOutSelectedSq(null);
                        setPlayOutLastMove(null);
                        setPlayOutMoves([]);
                        setPlayOutThinking(false);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Position
                    </button>

                    {(() => {
                      const idx = lessons.findIndex((l) => l.id === lesson.id);
                      const nextLesson = lessons[(idx + 1) % lessons.length];
                      return (
                        <button
                          type="button"
                          onClick={() => resetLessonStates(nextLesson, 'idea')}
                          className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] whitespace-nowrap cursor-pointer"
                        >
                          Next Lesson: {STAGE_META[nextLesson.stage].label}
                        </button>
                      );
                    })()}
                  </div>
                </>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
