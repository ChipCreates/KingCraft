import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  Copy,
  Download,
  Flag,
  Lightbulb,
  List,
  Monitor,
  Play,
  SlidersHorizontal,
  Undo2,
} from 'lucide-react';
import {
  Color,
  gameStatus,
  inCheck,
  legalMoves,
  makeMove,
  Move,
  movesEqual,
  moveToSan,
  oppositeColor,
  parseSan,
  PieceKind,
  Position,
  startPosition,
  toFen,
} from '../engine/core';
import { PIECE_VALUES } from '../engine/eval';
import {
  computeHint,
  getLevelConfig,
  HintDecision,
  LevelId,
  LevelMoveDecision,
} from '../engine/opponent';
import {
  choosePlannedMove,
  emptyPlanState,
  PlanKind,
  PlanLogEntry,
  PlannedMoveDecision,
  PlanState,
  summarizePlanLog,
} from '../engine/plans';
import { search } from '../engine/search';
import { useAppSettings } from '../engine/settings';
import { playChessSound } from '../engine/sound';
import {
  formatCompanionPlanJson,
  formatGamePgn,
  loadSavedGames,
  SavedGameRecord,
  saveGameRecord,
  updateSavedGamePlanGuess,
} from '../engine/storage';
import {
  appendConfidenceRecord,
  ConfidenceLevel,
  loadTutorProfile,
  PlanGuessRecord,
  recordPlanGuess,
  summarizeCalibration,
  summarizePlanRecognition,
  TutorProfile,
} from '../engine/tutorStore';
import type { WorkerRequest, WorkerResponse } from '../engine/engine.worker';
import { BoardArrow, ChessBoard } from './ChessBoard';
import { MoveHistoryEntry, MoveHistorySidebar } from './MoveHistorySidebar';
import { PlanReviewPanel } from './PlanReviewPanel';

interface PlayBoardViewProps {
  mobileHistoryOpen: boolean;
  onCloseMobileHistory: () => void;
  onOpenSettings: () => void;
  archiveVersion: number;
}

type GamePhase = 'PLAYING' | 'GAME_OVER';

interface HistoryPly {
  move: Move;
  san: string;
  positionAfter: Position;
  botDecision?: LevelMoveDecision;
  planLogEntry?: PlanLogEntry;
  planStateAfter?: PlanState;
}

interface GameOutcome {
  result: '1-0' | '0-1' | '1/2-1/2';
  headline: string;
  termination: string;
}

const CAPTURE_GLYPHS: Record<PieceKind, string> = {
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
  k: '♚',
};

const START_COUNTS: Record<PieceKind, number> = {
  p: 8,
  n: 2,
  b: 2,
  r: 2,
  q: 1,
  k: 1,
};

function computeCapturedAndMaterial(pos: Position) {
  const counts: Record<Color, Record<PieceKind, number>> = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
  };
  let wMat = 0;
  let bMat = 0;

  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p) continue;
    counts[p.color][p.kind]++;
    if (p.color === 'w') wMat += PIECE_VALUES[p.kind];
    else bMat += PIECE_VALUES[p.kind];
  }

  const order: PieceKind[] = ['q', 'r', 'b', 'n', 'p'];
  const capturedByWhite: PieceKind[] = [];
  const capturedByBlack: PieceKind[] = [];

  for (const kind of order) {
    const missingBlack = Math.max(0, START_COUNTS[kind] - counts.b[kind]);
    for (let i = 0; i < missingBlack; i++) capturedByWhite.push(kind);
    const missingWhite = Math.max(0, START_COUNTS[kind] - counts.w[kind]);
    for (let i = 0; i < missingWhite; i++) capturedByBlack.push(kind);
  }

  return {
    capturedByWhite,
    capturedByBlack,
    whiteAdvantagePawns: Math.round((wMat - bMat) / 100),
  };
}

function resolveColorChoice(choice: 'w' | 'b' | 'random', seed: number): Color {
  return choice === 'random' ? (seed % 2 === 0 ? 'w' : 'b') : choice;
}

export const PlayBoardView: React.FC<PlayBoardViewProps> = ({
  mobileHistoryOpen,
  onCloseMobileHistory,
  onOpenSettings,
  archiveVersion,
}) => {
  const { settings } = useAppSettings();
  const soundEnabledRef = useRef<boolean>(settings.soundEnabled);
  soundEnabledRef.current = settings.soundEnabled;

  // Active game state initialized from centralized Settings
  const [phase, setPhase] = useState<GamePhase>('PLAYING');
  const [playerColor, setPlayerColor] = useState<Color>(() =>
    resolveColorChoice(settings.defaultColor, settings.gameSeed)
  );
  const [activeLevelId, setActiveLevelId] = useState<LevelId>(() => settings.defaultLevelId);
  const [activeSeed, setActiveSeed] = useState<number>(() => settings.gameSeed);
  const [flipped, setFlipped] = useState<boolean>(
    () => resolveColorChoice(settings.defaultColor, settings.gameSeed) === 'b'
  );

  const [initialPosition] = useState<Position>(() => startPosition());
  const [history, setHistory] = useState<HistoryPly[]>([]);
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<number | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: number; to: number } | null>(null);

  const [botThinking, setBotThinking] = useState<boolean>(false);
  const [hintLoading, setHintLoading] = useState<boolean>(false);
  const [activeHint, setActiveHint] = useState<HintDecision | null>(null);
  const [outcome, setOutcome] = useState<GameOutcome | null>(null);

  const [activeGameId, setActiveGameId] = useState<string>(() => `${Date.now()}-${settings.gameSeed}`);
  const [planState, setPlanState] = useState<PlanState>(() => emptyPlanState());
  const [currentGameGuess, setCurrentGameGuess] = useState<PlanGuessRecord | null>(null);
  const [moveConfidenceTag, setMoveConfidenceTag] = useState<ConfidenceLevel | null>(null);
  const [lastMoveEvalNote, setLastMoveEvalNote] = useState<string | null>(null);
  const [tutorProfile, setTutorProfile] = useState<TutorProfile>(() => loadTutorProfile());

  // Offline saved games & UI state
  const [savedGames, setSavedGames] = useState<SavedGameRecord[]>(() => loadSavedGames());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sidebarTab, setSidebarTab] = useState<'moves' | 'review' | 'saved'>('moves');
  const [showBoardArrows, setShowBoardArrows] = useState<boolean>(true);
  const [whiteClockSec, setWhiteClockSec] = useState<number>(900);
  const [blackClockSec, setBlackClockSec] = useState<number>(900);

  // Sync saved games list whenever cleared from Settings
  useEffect(() => {
    setSavedGames(loadSavedGames());
  }, [archiveVersion]);

  // Web Worker refs
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef<number>(0);
  const activeGameTokenRef = useRef<number>(1);
  const pendingBotTimerRef = useRef<number | null>(null);

  const livePosition = useMemo(
    () => (history.length > 0 ? history[history.length - 1].positionAfter : initialPosition),
    [history, initialPosition]
  );

  const currentPly = viewPly === null ? history.length : viewPly;

  const displayedPosition = useMemo(() => {
    if (viewPly === null) return livePosition;
    if (viewPly === 0) return initialPosition;
    return history[viewPly - 1]?.positionAfter ?? livePosition;
  }, [viewPly, livePosition, initialPosition, history]);

  const displayedLastMove = useMemo(() => {
    if (viewPly === null) return history.length > 0 ? history[history.length - 1].move : null;
    if (viewPly === 0) return null;
    return history[viewPly - 1]?.move ?? null;
  }, [viewPly, history]);

  const isViewingLive = viewPly === null;
  const activeLevel = useMemo(() => getLevelConfig(activeLevelId), [activeLevelId]);
  const liveLegalMoves = useMemo(() => legalMoves(livePosition), [livePosition]);
  const isPlayerTurn = phase === 'PLAYING' && livePosition.sideToMove === playerColor;
  const captured = useMemo(() => computeCapturedAndMaterial(displayedPosition), [displayedPosition]);

  // Soft 15-minute clock ticking during active play once at least one move is made
  useEffect(() => {
    if (phase !== 'PLAYING' || history.length === 0) return;
    const activeSide = livePosition.sideToMove;
    const timer = window.setInterval(() => {
      if (activeSide === 'w') {
        setWhiteClockSec((s) => Math.max(0, s - 1));
      } else {
        setBlackClockSec((s) => Math.max(0, s - 1));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase, history.length, livePosition.sideToMove]);

  const planLog = useMemo(
    () =>
      history
        .map((h) => h.planLogEntry)
        .filter((e): e is PlanLogEntry => Boolean(e)),
    [history]
  );

  const historyEntries = useMemo<MoveHistoryEntry[]>(
    () =>
      history.map((h, idx) => ({
        ply: idx + 1,
        san: h.san,
        isPlanChanged: h.planLogEntry?.planChangedChoice,
      })),
    [history]
  );

  const recognitionStats = useMemo(
    () => summarizePlanRecognition(tutorProfile.planGuesses),
    [tutorProfile.planGuesses]
  );

  const liveCalibration = useMemo(
    () =>
      summarizeCalibration(
        tutorProfile.confidenceLog.filter(
          (r) => r.exerciseKind === 'live-game-plan' || r.exerciseKind === 'live-game-move'
        )
      ),
    [tutorProfile.confidenceLog]
  );

  // Initialize Web Worker once
  useEffect(() => {
    try {
      const worker = new Worker(new URL('../engine/engine.worker.ts', import.meta.url), {
        type: 'module',
      });
      workerRef.current = worker;
    } catch {
      workerRef.current = null;
    }
    return () => {
      if (pendingBotTimerRef.current !== null) {
        window.clearTimeout(pendingBotTimerRef.current);
      }
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  const recordFinishedGame = useCallback(
    (
      gameId: string,
      finalOutcome: GameOutcome,
      finalHistory: HistoryPly[],
      pColor: Color,
      lvlId: LevelId,
      seed: number
    ) => {
      const lvl = getLevelConfig(lvlId);
      const sanMoves = finalHistory.map((h) => h.san);
      const recordedPlanLog = finalHistory
        .map((h) => h.planLogEntry)
        .filter((e): e is PlanLogEntry => Boolean(e));
      const pgn = formatGamePgn({
        playerColor: pColor,
        levelName: lvl.name,
        seed,
        result: finalOutcome.result,
        termination: finalOutcome.termination,
        sanMoves,
      });
      const rec: SavedGameRecord = {
        id: gameId,
        playedAt: new Date().toISOString(),
        playerColor: pColor,
        levelId: lvlId,
        levelName: lvl.name,
        seed,
        result: finalOutcome.result,
        termination: finalOutcome.termination,
        plies: sanMoves.length,
        pgn,
        sanMoves,
        planLog: recordedPlanLog,
      };
      setSavedGames(saveGameRecord(rec));
    },
    []
  );

  const checkAndHandleTermination = useCallback(
    (nextPos: Position, nextHistory: HistoryPly[], pColor: Color, lvlId: LevelId, seed: number): boolean => {
      const st = gameStatus(nextPos);
      if (st.kind === 'Ongoing') return false;

      let finalOutcome: GameOutcome;
      if (st.kind === 'Checkmate') {
        const playerWon = st.winner === pColor;
        finalOutcome = {
          result: st.winner === 'w' ? '1-0' : '0-1',
          headline: playerWon ? 'Checkmate — You won' : 'Checkmate — KingCraft won',
          termination: 'Checkmate',
        };
      } else {
        const labels: Record<string, string> = {
          Stalemate: 'Stalemate',
          FiftyMoveRule: '50-move rule',
          ThreefoldRepetition: 'Threefold repetition',
          InsufficientMaterial: 'Insufficient material',
        };
        const label = labels[st.reason] ?? st.reason;
        finalOutcome = {
          result: '1/2-1/2',
          headline: `Draw by ${label.toLowerCase()}`,
          termination: label,
        };
      }

      setPhase('GAME_OVER');
      setOutcome(finalOutcome);
      setBotThinking(false);
      setActiveHint(null);
      setSidebarTab('review');
      playChessSound('game-end', soundEnabledRef.current);
      recordFinishedGame(activeGameId, finalOutcome, nextHistory, pColor, lvlId, seed);
      return true;
    },
    [activeGameId, recordFinishedGame]
  );

  const playMoveSound = useCallback((mv: Move, posAfter: Position) => {
    if (inCheck(posAfter)) {
      playChessSound('check', soundEnabledRef.current);
    } else if (mv.isCastle) {
      playChessSound('castle', soundEnabledRef.current);
    } else if (mv.isCapture) {
      playChessSound('capture', soundEnabledRef.current);
    } else {
      playChessSound('move', soundEnabledRef.current);
    }
  }, []);

  // Bot turn inside Web Worker using Phase 5 dual-run planned selection
  useEffect(() => {
    if (phase !== 'PLAYING') return;
    if (livePosition.sideToMove === playerColor) return;

    const gameToken = activeGameTokenRef.current;
    const plyIndex = history.length;
    const plyNumber = plyIndex + 1;
    const moveSeed = (activeSeed + plyIndex * 31) >>> 0;
    const fen = toFen(livePosition);
    const reqId = ++reqIdRef.current;
    const startedAt = performance.now();

    setBotThinking(true);
    setActiveHint(null);

    const deliverPlanned = (planned: PlannedMoveDecision | null) => {
      if (activeGameTokenRef.current !== gameToken || reqIdRef.current !== reqId) return;
      if (!planned) {
        setBotThinking(false);
        return;
      }

      const elapsed = performance.now() - startedAt;
      const waitMs = Math.max(0, 450 - elapsed);

      pendingBotTimerRef.current = window.setTimeout(() => {
        if (activeGameTokenRef.current !== gameToken) return;
        const nextPos = makeMove(livePosition, planned.decision.mv);
        const nextEntry: HistoryPly = {
          move: planned.decision.mv,
          san: planned.decision.san,
          positionAfter: nextPos,
          botDecision: planned.decision,
          planLogEntry: planned.logEntry,
          planStateAfter: planned.planState,
        };
        const nextHist = [...history, nextEntry];
        setHistory(nextHist);
        setPlanState(planned.planState);
        setBotThinking(false);
        setSelectedSquare(null);
        const ended = checkAndHandleTermination(
          nextPos,
          nextHist,
          playerColor,
          activeLevelId,
          activeSeed
        );
        if (!ended) {
          playMoveSound(planned.decision.mv, nextPos);
        }
      }, waitMs);
    };

    const worker = workerRef.current;
    if (worker) {
      const onMsg = (ev: MessageEvent<WorkerResponse>) => {
        if (ev.data.id !== reqId || ev.data.type !== 'bot-move-planned') return;
        worker.removeEventListener('message', onMsg);
        deliverPlanned(ev.data.planned);
      };
      worker.addEventListener('message', onMsg);
      const req: WorkerRequest = {
        id: reqId,
        type: 'bot-move-planned',
        fen,
        levelId: activeLevelId,
        planState,
        ply: plyNumber,
        seed: moveSeed,
      };
      worker.postMessage(req);
      return () => {
        worker.removeEventListener('message', onMsg);
        if (pendingBotTimerRef.current !== null) {
          window.clearTimeout(pendingBotTimerRef.current);
        }
      };
    } else {
      const planned = choosePlannedMove(
        livePosition,
        getLevelConfig(activeLevelId),
        planState,
        plyNumber,
        moveSeed
      );
      deliverPlanned(planned);
    }
  }, [
    phase,
    livePosition,
    playerColor,
    activeLevelId,
    activeSeed,
    history,
    planState,
    checkAndHandleTermination,
    playMoveSound,
  ]);

  const startNewGame = (overrideSeed?: number) => {
    if (pendingBotTimerRef.current !== null) {
      window.clearTimeout(pendingBotTimerRef.current);
      pendingBotTimerRef.current = null;
    }
    activeGameTokenRef.current += 1;
    reqIdRef.current += 1;

    const nextSeed = overrideSeed ?? settings.gameSeed;
    const resolvedColor = resolveColorChoice(settings.defaultColor, nextSeed);

    setActiveGameId(`${Date.now()}-${nextSeed}`);
    setActiveLevelId(settings.defaultLevelId);
    setPlayerColor(resolvedColor);
    setActiveSeed(nextSeed);
    setFlipped(resolvedColor === 'b');
    setHistory([]);
    setPlanState(emptyPlanState());
    setCurrentGameGuess(null);
    setLastMoveEvalNote(null);
    setViewPly(null);
    setSelectedSquare(null);
    setPendingPromo(null);
    setBotThinking(false);
    setHintLoading(false);
    setActiveHint(null);
    setOutcome(null);
    setPhase('PLAYING');
    setSidebarTab('moves');
    setWhiteClockSec(900);
    setBlackClockSec(900);
  };

  const commitPlayerMove = (mv: Move) => {
    const san = moveToSan(livePosition, mv);

    if (moveConfidenceTag) {
      const check = search(
        livePosition,
        { maxDepth: 2, maxNodes: 4_500, ttEntries: 8_192 },
        activeSeed + history.length + 99
      );
      const best = check.candidates[0];
      const played = check.candidates.find((c) => movesEqual(c.mv, mv));
      if (best && played) {
        const dropCp = Math.max(0, best.scoreCp - played.scoreCp);
        const solid = dropCp <= 50;
        const nextProf = appendConfidenceRecord(tutorProfile, {
          lessonId: `game:${activeGameId}`,
          lessonVersion: 1,
          exerciseKind: 'live-game-move',
          movePath: [...history.map((h) => h.san), san].slice(-20),
          hintsUsed: activeHint ? 1 : 0,
          firstAttempt: true,
          rating: moveConfidenceTag,
          correct: solid,
        });
        setTutorProfile(nextProf);
        setLastMoveEvalNote(
          solid
            ? `${san} (${moveConfidenceTag} confidence): solid choice (within ${dropCp} cp of ${best.san}).`
            : `${san} (${moveConfidenceTag} confidence): gave up ${dropCp} cp vs. ${best.san}.`
        );
      }
      setMoveConfidenceTag(null);
    }

    const nextPos = makeMove(livePosition, mv);
    const nextHist: HistoryPly[] = [...history, { move: mv, san, positionAfter: nextPos }];
    setHistory(nextHist);
    setViewPly(null);
    setSelectedSquare(null);
    setPendingPromo(null);
    setActiveHint(null);

    const ended = checkAndHandleTermination(
      nextPos,
      nextHist,
      playerColor,
      activeLevelId,
      activeSeed
    );
    if (!ended) {
      playMoveSound(mv, nextPos);
    }
  };

  const handleSquareClick = (sq: number) => {
    if (!isViewingLive || !isPlayerTurn || botThinking || pendingPromo) return;

    if (selectedSquare !== null) {
      const matching = liveLegalMoves.filter((m) => m.from === selectedSquare && m.to === sq);
      if (matching.length > 0) {
        if (matching.some((m) => m.promotion)) {
          setPendingPromo({ from: selectedSquare, to: sq });
        } else {
          commitPlayerMove(matching[0]);
        }
        return;
      }
    }

    const piece = livePosition.board[sq];
    if (piece && piece.color === playerColor) {
      setSelectedSquare(sq === selectedSquare ? null : sq);
    } else {
      setSelectedSquare(null);
    }
  };

  const handleChoosePromotion = (promo: 'q' | 'r' | 'b' | 'n') => {
    if (!pendingPromo) return;
    const mv = liveLegalMoves.find(
      (m) => m.from === pendingPromo.from && m.to === pendingPromo.to && m.promotion === promo
    );
    if (mv) commitPlayerMove(mv);
  };

  const handleTakeBack = () => {
    if (history.length === 0) return;
    if (pendingBotTimerRef.current !== null) {
      window.clearTimeout(pendingBotTimerRef.current);
      pendingBotTimerRef.current = null;
    }
    activeGameTokenRef.current += 1;
    reqIdRef.current += 1;

    let nextLen = history.length - 1;
    while (nextLen > 0) {
      const posAt = history[nextLen - 1].positionAfter;
      if (posAt.sideToMove === playerColor) break;
      nextLen--;
    }
    if (nextLen === 0 && playerColor === 'b' && history.length <= 1) return;

    const trimmed = history.slice(0, nextLen);
    const lastBot = [...trimmed].reverse().find((h) => h.planStateAfter);
    setHistory(trimmed);
    setPlanState(lastBot?.planStateAfter ?? emptyPlanState());
    setViewPly(null);
    setSelectedSquare(null);
    setPendingPromo(null);
    setBotThinking(false);
    setActiveHint(null);
    setOutcome(null);
    setPhase('PLAYING');
  };

  const handleRequestHint = () => {
    if (!isPlayerTurn || botThinking || hintLoading) return;
    setViewPly(null);
    setHintLoading(true);
    const reqId = ++reqIdRef.current;
    const gameToken = activeGameTokenRef.current;
    const fen = toFen(livePosition);

    const worker = workerRef.current;
    if (worker) {
      const onMsg = (ev: MessageEvent<WorkerResponse>) => {
        if (ev.data.id !== reqId || ev.data.type !== 'hint') return;
        worker.removeEventListener('message', onMsg);
        if (activeGameTokenRef.current !== gameToken) return;
        setActiveHint(ev.data.hint);
        setHintLoading(false);
      };
      worker.addEventListener('message', onMsg);
      const req: WorkerRequest = {
        id: reqId,
        type: 'hint',
        fen,
        seed: activeSeed + history.length + 777,
      };
      worker.postMessage(req);
    } else {
      const hint = computeHint(livePosition, activeSeed + history.length + 777);
      setActiveHint(hint);
      setHintLoading(false);
    }
  };

  const handleResign = () => {
    if (phase !== 'PLAYING') return;
    if (pendingBotTimerRef.current !== null) {
      window.clearTimeout(pendingBotTimerRef.current);
    }
    activeGameTokenRef.current += 1;
    const botColor = oppositeColor(playerColor);
    const finalOutcome: GameOutcome = {
      result: botColor === 'w' ? '1-0' : '0-1',
      headline: 'You resigned',
      termination: 'Resignation',
    };
    setPhase('GAME_OVER');
    setOutcome(finalOutcome);
    setBotThinking(false);
    setActiveHint(null);
    setSidebarTab('review');
    playChessSound('game-end', soundEnabledRef.current);
    recordFinishedGame(activeGameId, finalOutcome, history, playerColor, activeLevelId, activeSeed);
  };

  const handleSubmitPlanGuess = (guessedPlan: PlanKind, confidence: ConfidenceLevel) => {
    const summary = summarizePlanLog(planLog);
    if (!summary.dominantPlan) return;
    const { profile: nextProf, guess } = recordPlanGuess(tutorProfile, {
      gameId: activeGameId,
      guessedPlan,
      actualDominantPlan: summary.dominantPlan,
      confidence,
      movePath: history.map((h) => h.san),
    });
    setTutorProfile(nextProf);
    setCurrentGameGuess(guess);
    setSavedGames(updateSavedGamePlanGuess(activeGameId, guess));
  };

  const handleLoadSavedGameForReview = (rec: SavedGameRecord) => {
    if (!rec.sanMoves || rec.sanMoves.length === 0) return;
    if (pendingBotTimerRef.current !== null) {
      window.clearTimeout(pendingBotTimerRef.current);
    }
    activeGameTokenRef.current += 1;

    let pos = startPosition();
    const rebuilt: HistoryPly[] = [];
    const logByPly = new Map<number, PlanLogEntry>();
    for (const entry of rec.planLog ?? []) {
      logByPly.set(entry.ply, entry);
    }

    for (let i = 0; i < rec.sanMoves.length; i++) {
      const san = rec.sanMoves[i];
      const mv = parseSan(pos, san);
      if (!mv) break;
      pos = makeMove(pos, mv);
      rebuilt.push({
        move: mv,
        san,
        positionAfter: pos,
        planLogEntry: logByPly.get(i + 1),
      });
    }

    setActiveGameId(rec.id);
    setActiveLevelId(rec.levelId);
    setPlayerColor(rec.playerColor);
    setActiveSeed(rec.seed);
    setFlipped(rec.playerColor === 'b');
    setHistory(rebuilt);
    setPlanState(emptyPlanState());
    setCurrentGameGuess(rec.planGuess ?? null);
    setViewPly(null);
    setSelectedSquare(null);
    setPendingPromo(null);
    setBotThinking(false);
    setActiveHint(null);
    setLastMoveEvalNote(null);
    setPhase('GAME_OVER');
    setOutcome({
      result: rec.result,
      headline: `Archived game · ${rec.result} (${rec.termination})`,
      termination: rec.termination,
    });
    setSidebarTab('review');
  };

  const currentPgn = useMemo(
    () =>
      formatGamePgn({
        playerColor,
        levelName: activeLevel.name,
        seed: activeSeed,
        result: outcome?.result ?? '*',
        termination: outcome?.termination ?? 'In progress',
        sanMoves: history.map((h) => h.san),
      }),
    [playerColor, activeLevel.name, activeSeed, outcome, history]
  );

  const companionPlanJson = useMemo(
    () =>
      formatCompanionPlanJson({
        gameId: activeGameId,
        levelId: activeLevelId,
        levelName: activeLevel.name,
        seed: activeSeed,
        result: outcome?.result ?? '*',
        planLog,
        planGuess: currentGameGuess ?? undefined,
      }),
    [activeGameId, activeLevelId, activeLevel.name, activeSeed, outcome, planLog, currentGameGuess]
  );

  const copyPgn = async (id: string, pgnText: string) => {
    await navigator.clipboard.writeText(pgnText);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1500);
  };

  const downloadPgn = (pgnText: string, filename: string) => {
    const blob = new Blob([pgnText], { type: 'application/x-chess-pgn;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const formatClock = (sec: number): string => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const boardArrows = useMemo<BoardArrow[]>(() => {
    if (!showBoardArrows) return [];
    const list: BoardArrow[] = [];
    if (displayedLastMove) {
      list.push({
        from: displayedLastMove.from,
        to: displayedLastMove.to,
        kind: displayedPosition.sideToMove === playerColor ? 'threat' : 'gold',
      });
    }
    if (isViewingLive && activeHint) {
      list.push({
        from: activeHint.mv.from,
        to: activeHint.mv.to,
        kind: 'gold',
      });
    }
    return list;
  }, [showBoardArrows, displayedLastMove, displayedPosition.sideToMove, playerColor, isViewingLive, activeHint]);

  const whiteClockPct = Math.round((whiteClockSec / 900) * 100);
  const blackClockPct = Math.round((blackClockSec / 900) * 100);
  const userClockSec = playerColor === 'w' ? whiteClockSec : blackClockSec;
  const botClockSec = playerColor === 'w' ? blackClockSec : whiteClockSec;
  const userClockPct = playerColor === 'w' ? whiteClockPct : blackClockPct;
  const botClockPct = playerColor === 'w' ? blackClockPct : whiteClockPct;
  const userCaps = playerColor === 'w' ? captured.capturedByWhite : captured.capturedByBlack;
  const botCaps = playerColor === 'w' ? captured.capturedByBlack : captured.capturedByWhite;
  const userMatDiff =
    playerColor === 'w' ? captured.whiteAdvantagePawns : -captured.whiteAdvantagePawns;
  const botMatDiff = -userMatDiff;

  const recentMovePairs = useMemo(() => {
    const pairs: { num: number; white: string; black?: string }[] = [];
    for (let i = 0; i < history.length; i += 2) {
      pairs.push({
        num: i / 2 + 1,
        white: history[i].san,
        black: history[i + 1]?.san,
      });
    }
    return pairs.slice(-2);
  }, [history]);

  const latestMoveEntry = history.length > 0 ? history[history.length - 1] : null;

  const sidebarTabsNode = (
    <div className="flex items-center gap-1 p-1 bg-[#080D18] border border-[#2B3B59] rounded-md">
      {(
        [
          ['moves', 'Moves'],
          ['review', 'Plan Review'],
          ['saved', `Saved (${savedGames.length})`],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          onClick={() => setSidebarTab(id)}
          className={`flex-1 px-2 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            sidebarTab === id
              ? 'bg-[#E5B84B] text-[#1E1404]'
              : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );

  const alternateSidebarBody =
    sidebarTab === 'review' ? (
      <PlanReviewPanel
        gameOver={phase === 'GAME_OVER'}
        planLog={planLog}
        activeViewPly={viewPly}
        totalPlies={history.length}
        existingGuess={currentGameGuess}
        recognitionStats={recognitionStats}
        liveCalibration={liveCalibration}
        companionPlanJson={companionPlanJson}
        downloadFilename={`kingcraft-${activeLevelId}-${activeSeed}.plan.json`}
        onSelectPly={(ply) => setViewPly(ply === history.length ? null : ply)}
        onSubmitPlanGuess={handleSubmitPlanGuess}
      />
    ) : sidebarTab === 'saved' ? (
      <div className="p-4 space-y-3">
        <p className="text-xs text-[#B4C0D4] leading-relaxed">
          Finished games stay offline on your device alongside their plan confession logs. Manage
          backups or clear storage in Settings.
        </p>

        {savedGames.length === 0 ? (
          <div className="p-5 border border-dashed border-[#2B3B59] rounded-md text-center text-xs text-[#B4C0D4]">
            No finished games saved yet. Complete or resign a game to archive it locally.
          </div>
        ) : (
          <div className="space-y-2">
            {savedGames.map((g) => (
              <div
                key={g.id}
                className="p-3 bg-[#080D18] border border-[#2B3B59] rounded-md flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#F2F5FA] truncate">
                    vs. {g.levelName} · {g.result}
                  </div>
                  <div className="text-[11px] text-[#B4C0D4] font-mono tabular-nums mt-0.5">
                    {g.termination} · {g.plies} plies · Seed {g.seed}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {g.sanMoves && g.sanMoves.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleLoadSavedGameForReview(g)}
                      className="px-2 py-1 text-[11px] font-semibold text-[#E5B84B] bg-[#17243D] border border-[#2B3B59] rounded hover:border-[#E5B84B] whitespace-nowrap cursor-pointer"
                    >
                      Review
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => copyPgn(g.id, g.pgn)}
                    className="p-1.5 text-[#B4C0D4] hover:text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded cursor-pointer"
                    aria-label="Copy PGN"
                  >
                    {copiedId === g.id ? (
                      <Check className="w-3.5 h-3.5 text-[#8BC38A]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadPgn(g.pgn, `kingcraft-${g.levelId}-${g.seed}.pgn`)}
                    className="p-1.5 text-[#B4C0D4] hover:text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded cursor-pointer"
                    aria-label="Download PGN"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    ) : undefined;

  return (
    <div className="flex flex-col lg:flex-row gap-4 xl:gap-5 items-start">
      {/* Desktop Left Sidebar: Clocks & Game Controls (matches Stitch Royal Navy Play Desktop) */}
      <aside
        aria-label="Clocks and game controls"
        className="hidden lg:flex flex-col gap-3 w-[224px] xl:w-[238px] shrink-0"
      >
        {/* Player Clock Card */}
        <div
          className={`bg-[#111B2E] border rounded-xl p-3.5 flex flex-col gap-2 transition-colors ${
            phase === 'PLAYING' && livePosition.sideToMove === playerColor
              ? 'border-[#E5B84B]'
              : 'border-[#2B3B59]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-3.5 h-3.5 rounded-full border shrink-0 ${
                  playerColor === 'w'
                    ? 'bg-[#F2F5FA] border-[#647696]'
                    : 'bg-[#080D18] border-[#647696]'
                }`}
                aria-hidden="true"
              />
              <span className="text-sm font-semibold text-[#F2F5FA] truncate">
                You ({playerColor === 'w' ? 'White' : 'Black'})
              </span>
            </div>
            {userMatDiff > 0 && (
              <span className="text-xs font-mono font-semibold text-[#E5B84B] tabular-nums">
                +{userMatDiff}
              </span>
            )}
          </div>
          <div className="text-center py-0.5">
            <span className="font-mono text-2xl font-medium tabular-nums text-[#F2F5FA]">
              {formatClock(userClockSec)}
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-[#25385C] overflow-hidden">
            <div
              className="h-full bg-[#E5B84B] rounded-full transition-all duration-300"
              style={{ width: `${userClockPct}%` }}
            />
          </div>
          {userCaps.length > 0 && (
            <div className="text-xs text-[#B4C0D4] tracking-tighter leading-none truncate">
              {userCaps.map((k, idx) => (
                <span key={idx}>{CAPTURE_GLYPHS[k]}</span>
              ))}
            </div>
          )}
        </div>

        {/* Opponent Clock Card */}
        <div
          className={`bg-[#111B2E] border rounded-xl p-3.5 flex flex-col gap-2 transition-colors ${
            phase === 'PLAYING' && livePosition.sideToMove !== playerColor
              ? 'border-[#E5B84B]'
              : 'border-[#2B3B59]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-3.5 h-3.5 rounded-full border shrink-0 ${
                  playerColor === 'w'
                    ? 'bg-[#080D18] border-[#647696]'
                    : 'bg-[#F2F5FA] border-[#647696]'
                }`}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#F2F5FA] leading-tight truncate">
                  Computer
                </div>
                <div className="text-[11px] font-mono text-[#B4C0D4] tabular-nums truncate">
                  {activeLevel.name} (~{activeLevel.estimatedElo})
                </div>
              </div>
            </div>
            {botMatDiff > 0 && (
              <span className="text-xs font-mono font-semibold text-[#E5B84B] tabular-nums">
                +{botMatDiff}
              </span>
            )}
          </div>
          <div className="text-center py-0.5">
            <span className="font-mono text-2xl font-medium tabular-nums text-[#B4C0D4]">
              {botThinking ? '···' : formatClock(botClockSec)}
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-[#25385C] overflow-hidden">
            <div
              className="h-full bg-[#9BB4D8] rounded-full transition-all duration-300"
              style={{ width: `${botClockPct}%` }}
            />
          </div>
          {botCaps.length > 0 && (
            <div className="text-xs text-[#B4C0D4] tracking-tighter leading-none truncate">
              {botCaps.map((k, idx) => (
                <span key={idx}>{CAPTURE_GLYPHS[k]}</span>
              ))}
            </div>
          )}
        </div>

        {/* Game Controls Card */}
        <div className="bg-[#111B2E] border border-[#2B3B59] rounded-xl p-3.5 flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-[#F2F5FA] pb-1.5 border-b border-[#2B3B59]">
            Game Controls
          </h2>

          <button
            type="button"
            onClick={() => startNewGame()}
            className="w-full px-3 py-2.5 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#EFC663] flex items-center gap-2.5 text-sm font-semibold whitespace-nowrap cursor-pointer transition-colors"
          >
            <Play className="w-4 h-4 fill-current shrink-0" />
            New Game
          </button>

          <button
            type="button"
            onClick={handleTakeBack}
            disabled={history.length === 0}
            className="w-full px-3 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
          >
            <Undo2 className="w-4 h-4 text-[#B4C0D4] shrink-0" />
            Take Back
          </button>

          <button
            type="button"
            onClick={handleRequestHint}
            disabled={!isPlayerTurn || botThinking || hintLoading}
            className="w-full px-3 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
          >
            <Lightbulb className="w-4 h-4 text-[#E5B84B] shrink-0" />
            {hintLoading ? 'Checking...' : 'Hint'}
          </button>

          <button
            type="button"
            onClick={handleResign}
            disabled={phase !== 'PLAYING'}
            className="w-full px-3 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] hover:text-[#FFB4AB] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
          >
            <Flag className="w-4 h-4 text-[#B4C0D4] shrink-0" />
            Resign
          </button>

          <button
            type="button"
            onClick={() => setFlipped((f) => !f)}
            className="w-full px-3 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] flex items-center gap-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
          >
            <ArrowUpDown className="w-4 h-4 text-[#B4C0D4] shrink-0" />
            Flip Board
          </button>
        </div>

        {/* Quiet Editorial Motto */}
        <div className="pt-2 px-2 flex flex-col items-center text-center gap-2">
          <span className="w-10 h-px bg-[#E5B84B]/50" aria-hidden="true" />
          <p className="text-xs text-[#B4C0D4] italic">
            Good moves build a greater game.
          </p>
        </div>
      </aside>

      {/* Center Column: Dominant Walnut-Framed Board + Mobile Strip & Rail */}
      <div className="flex-1 min-w-0 w-full flex flex-col items-center gap-3">
        {/* Game Over Banner */}
        {outcome && (
          <div className="w-full max-w-[600px] bg-[#111B2E] border border-[#E5B84B] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-mono text-[#E5B84B] tabular-nums">
                Game complete · {outcome.result} · {history.length} plies · Seed {activeSeed}
              </div>
              <h2 className="font-display text-lg text-[#F2F5FA] mt-0.5">{outcome.headline}</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSidebarTab('review')}
                className="px-3 py-2 text-xs font-semibold text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded-lg hover:bg-[#1E2E4D] whitespace-nowrap cursor-pointer"
              >
                Plan Review
              </button>
              <button
                type="button"
                onClick={() => startNewGame(Math.floor(Math.random() * 900_000) + 100_000)}
                className="px-4 py-2 text-xs font-semibold text-[#1E1404] bg-[#E5B84B] border border-[#9C6D16] rounded-lg hover:bg-[#EFC663] whitespace-nowrap cursor-pointer"
              >
                Play Again
              </button>
            </div>
          </div>
        )}

        {/* Mobile-Only Dual Players & Clocks Strip (matches Stitch Royal Navy Mobile) */}
        <section
          aria-label="Players and clocks"
          className="lg:hidden w-full grid grid-cols-[1fr_auto_auto_1fr] items-center gap-1.5 bg-[#111B2E] border border-[#2B3B59] rounded-xl px-2.5 py-2"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-5 h-5 rounded-full border shrink-0 flex items-center justify-center text-[10px] ${
                playerColor === 'w'
                  ? 'bg-[#F2F5FA] text-[#191C19] border-[#647696]'
                  : 'bg-[#080D18] text-[#F2F5FA] border-[#647696]'
              }`}
              aria-hidden="true"
            >
              ♟
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#F2F5FA] leading-tight truncate">
                You ({playerColor === 'w' ? 'White' : 'Black'})
              </p>
              <p className="font-mono text-[11px] tabular-nums text-[#B4C0D4] truncate">
                {userMatDiff > 0 ? `+${userMatDiff}` : `Seed ${activeSeed}`}
              </p>
            </div>
          </div>

          <div
            className={`px-2 py-1 rounded text-center border ${
              phase === 'PLAYING' && livePosition.sideToMove === playerColor
                ? 'bg-[#17243D] border-[#E5B84B] text-[#F2F5FA]'
                : 'bg-[#080D18] border-[#2B3B59] text-[#B4C0D4]'
            }`}
          >
            <span className="font-mono text-xs font-semibold tabular-nums leading-none">
              {formatClock(userClockSec)}
            </span>
          </div>

          <div
            className={`px-2 py-1 rounded text-center border ${
              phase === 'PLAYING' && livePosition.sideToMove !== playerColor
                ? 'bg-[#17243D] border-[#E5B84B] text-[#F2F5FA]'
                : 'bg-[#080D18] border-[#2B3B59] text-[#B4C0D4]'
            }`}
          >
            <span className="font-mono text-xs font-semibold tabular-nums leading-none">
              {botThinking ? '···' : formatClock(botClockSec)}
            </span>
          </div>

          <div className="flex items-center justify-end gap-1.5 min-w-0">
            <div className="min-w-0 text-right">
              <p className="text-xs font-semibold text-[#F2F5FA] leading-tight truncate">
                Computer
              </p>
              <p className="font-mono text-[11px] tabular-nums text-[#B4C0D4] truncate">
                ~{activeLevel.estimatedElo}
              </p>
            </div>
            <div className="w-6 h-6 rounded bg-[#1E2E4D] border border-[#2B3B59] flex items-center justify-center shrink-0">
              <Monitor className="w-3.5 h-3.5 text-[#B4C0D4]" />
            </div>
          </div>
        </section>

        {/* Board Row: On Mobile (< lg), Board + 64px Vertical Action Rail; On Desktop (lg+), Centered Board */}
        <div className="w-full max-w-[600px] grid grid-cols-[1fr_62px] lg:grid-cols-1 gap-2 items-stretch">
          <div className="relative flex justify-center">
            <ChessBoard
              position={displayedPosition}
              legalMoves={isViewingLive && isPlayerTurn ? liveLegalMoves : []}
              selectedSquare={isViewingLive ? selectedSquare : null}
              lastMove={displayedLastMove}
              highlightMove={isViewingLive ? activeHint?.mv ?? null : null}
              arrows={boardArrows}
              flipped={flipped}
              onSquareClick={handleSquareClick}
              interactive={isViewingLive && isPlayerTurn && !botThinking}
              maxWidthClass="max-w-[560px]"
            />

            {pendingPromo && (
              <div className="absolute inset-0 bg-[#080D18]/75 flex items-center justify-center p-4 rounded-xl z-10">
                <div className="bg-[#111B2E] border border-[#E5B84B] rounded-xl p-4 w-full max-w-[280px] space-y-3">
                  <div className="text-sm font-semibold text-[#F2F5FA] text-center">
                    Choose promotion piece
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {(
                      [
                        ['q', 'Queen', playerColor === 'w' ? '♕' : '♛'],
                        ['r', 'Rook', playerColor === 'w' ? '♖' : '♜'],
                        ['b', 'Bishop', playerColor === 'w' ? '♗' : '♝'],
                        ['n', 'Knight', playerColor === 'w' ? '♘' : '♞'],
                      ] as const
                    ).map(([kind, title, glyph]) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => handleChoosePromotion(kind)}
                        className="flex flex-col items-center justify-center py-2.5 bg-[#17243D] border border-[#2B3B59] rounded-lg hover:border-[#E5B84B] transition-colors cursor-pointer"
                      >
                        <span className="text-2xl leading-none text-[#F2F5FA]">{glyph}</span>
                        <span className="text-[11px] text-[#B4C0D4] mt-1">{title}</span>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingPromo(null)}
                    className="w-full py-1.5 text-xs text-[#B4C0D4] hover:text-[#F2F5FA] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Mobile Vertical Action Rail (5 buttons matching Stitch Royal Navy Mobile) */}
          <div className="lg:hidden grid grid-rows-5 gap-1.5">
            <button
              type="button"
              onClick={() => startNewGame()}
              className="flex flex-col items-center justify-center gap-0.5 px-1 rounded-xl bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              <span className="text-[10px] font-semibold leading-tight text-center">New</span>
            </button>
            <button
              type="button"
              onClick={handleTakeBack}
              disabled={history.length === 0}
              className="flex flex-col items-center justify-center gap-0.5 px-1 rounded-xl bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] disabled:opacity-40 cursor-pointer"
            >
              <Undo2 className="w-4 h-4 text-[#B4C0D4]" />
              <span className="text-[10px] font-medium leading-tight text-center">Undo</span>
            </button>
            <button
              type="button"
              onClick={handleRequestHint}
              disabled={!isPlayerTurn || botThinking || hintLoading}
              className="flex flex-col items-center justify-center gap-0.5 px-1 rounded-xl bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] disabled:opacity-40 cursor-pointer"
            >
              <Lightbulb className="w-4 h-4 text-[#E5B84B]" />
              <span className="text-[10px] font-medium leading-tight text-center">Hint</span>
            </button>
            <button
              type="button"
              onClick={handleResign}
              disabled={phase !== 'PLAYING'}
              className="flex flex-col items-center justify-center gap-0.5 px-1 rounded-xl bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] disabled:opacity-40 cursor-pointer"
            >
              <Flag className="w-4 h-4 text-[#B4C0D4]" />
              <span className="text-[10px] font-medium leading-tight text-center">Resign</span>
            </button>
            <button
              type="button"
              onClick={() => setFlipped((f) => !f)}
              className="flex flex-col items-center justify-center gap-0.5 px-1 rounded-xl bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] cursor-pointer"
            >
              <ArrowUpDown className="w-4 h-4 text-[#B4C0D4]" />
              <span className="text-[10px] font-medium leading-tight text-center">Flip</span>
            </button>
          </div>
        </div>

        {/* Bottom Board Strip: Compact Move Preview + Show Arrows Switch + Confidence Bar */}
        <div className="w-full max-w-[560px] bg-[#111B2E] border border-[#2B3B59] rounded-xl p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <List className="w-4 h-4 text-[#B4C0D4] shrink-0" />
              {recentMovePairs.length === 0 ? (
                <span className="text-xs text-[#B4C0D4]">
                  {isPlayerTurn ? 'Your move — tap a piece to play.' : 'KingCraft is thinking...'}
                </span>
              ) : (
                <div className="flex items-center gap-2 overflow-x-auto font-mono text-xs tabular-nums">
                  {recentMovePairs.map((pair, idx) => {
                    const isLatestPair = idx === recentMovePairs.length - 1;
                    return (
                      <span
                        key={pair.num}
                        className={
                          isLatestPair
                            ? 'px-2 py-0.5 rounded bg-[#17243D] border border-[#E5B84B] text-[#E5B84B] whitespace-nowrap'
                            : 'text-[#B4C0D4] whitespace-nowrap'
                        }
                      >
                        {pair.num}. {pair.white}
                        {pair.black ? ` ${pair.black}` : ''}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-medium text-[#B4C0D4]">Arrows</span>
              <button
                type="button"
                role="switch"
                aria-checked={showBoardArrows}
                aria-label="Toggle board analysis arrows"
                onClick={() => setShowBoardArrows((v) => !v)}
                className={`w-10 h-5 rounded-full p-0.5 flex items-center transition-colors cursor-pointer ${
                  showBoardArrows
                    ? 'bg-[#E5B84B] justify-end'
                    : 'bg-[#25385C] border border-[#2B3B59] justify-start'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full block ${
                    showBoardArrows ? 'bg-[#1E1404]' : 'bg-[#B4C0D4]'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Optional live-game move confidence tagger (toggled via Settings) */}
          {phase === 'PLAYING' && settings.showLiveConfidencePrompt && (
            <div className="pt-2.5 border-t border-[#2B3B59] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#B4C0D4]">Confidence on next move:</span>
              <div className="flex items-center gap-1 p-0.5 bg-[#080D18] border border-[#2B3B59] rounded">
                {(
                  [
                    [null, 'Off'],
                    ['low', 'Low'],
                    ['medium', 'Med'],
                    ['high', 'High'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setMoveConfidenceTag(val)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-sm whitespace-nowrap cursor-pointer transition-colors ${
                      moveConfidenceTag === val
                        ? 'bg-[#E5B84B] text-[#1E1404]'
                        : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Inline Hint / Coach Note */}
          {activeHint && isViewingLive && (
            <div className="pt-2.5 border-t border-[#2B3B59] flex items-start justify-between gap-2 text-xs">
              <div className="flex items-start gap-2">
                <Lightbulb className="w-4 h-4 text-[#E5B84B] shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold text-[#E5B84B]">Suggested: </span>
                  <span className="font-mono font-semibold text-[#F2F5FA]">{activeHint.san}</span>
                  <span className="text-[#B4C0D4] ml-2">{activeHint.primaryReason}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveHint(null)}
                className="text-[#B4C0D4] hover:text-[#F2F5FA] shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {lastMoveEvalNote && phase === 'PLAYING' && !activeHint && (
            <div className="pt-2.5 border-t border-[#2B3B59] flex items-baseline justify-between gap-2 text-xs">
              <span className="text-[#B4C0D4]">{lastMoveEvalNote}</span>
              <button
                type="button"
                onClick={() => setLastMoveEvalNote(null)}
                className="text-[#647696] hover:text-[#F2F5FA] shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {!activeHint && !lastMoveEvalNote && latestMoveEntry && (
            <div className="lg:hidden pt-2 border-t border-[#2B3B59] flex items-center gap-2 text-xs text-[#B4C0D4]">
              <Lightbulb className="w-3.5 h-3.5 text-[#E5B84B] shrink-0" />
              <span>
                Last move <span className="font-mono text-[#E5B84B]">{latestMoveEntry.san}</span>. Tap the history icon in the header to step through the game.
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Fixed Right-Hand Move History Sidebar on Desktop / Sliding Drawer on Mobile */}
      <MoveHistorySidebar
        title="Move History"
        subtitle={`${activeLevel.name} (~${activeLevel.estimatedElo}) · Seed ${activeSeed}`}
        entries={historyEntries}
        currentPly={currentPly}
        onSelectPly={(ply) => setViewPly(ply === history.length ? null : ply)}
        pgnText={currentPgn}
        pgnFilename={`kingcraft-${activeLevelId}-${activeSeed}.pgn`}
        mobileOpen={mobileHistoryOpen}
        onMobileClose={onCloseMobileHistory}
        topTabsSlot={sidebarTabsNode}
        alternateBodySlot={alternateSidebarBody}
        emptyState={
          <div className="space-y-1.5">
            <div className="font-semibold text-[#F2F5FA]">
              Playing against {activeLevel.name} (~{activeLevel.estimatedElo})
            </div>
            <p className="text-[#B4C0D4]">
              {playerColor === 'w'
                ? 'Click any White piece to begin. Your moves will appear here so you can step through them anytime.'
                : 'KingCraft is making the opening move as White.'}
            </p>
          </div>
        }
        footerSlot={
          <div className="flex items-center justify-between gap-2 text-xs text-[#B4C0D4]">
            <span className="font-mono tabular-nums">
              Depth {activeLevel.maxDepth} · {activeLevel.maxNodes.toLocaleString()} nodes
            </span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 text-[#E5B84B] font-semibold hover:underline whitespace-nowrap cursor-pointer"
            >
              <SlidersHorizontal className="w-3 h-3" />
              Settings
            </button>
          </div>
        }
      />
    </div>
  );
};

