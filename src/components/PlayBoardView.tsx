import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  Copy,
  Download,
  Flag,
  Lightbulb,
  RotateCcw,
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
import { ChessBoard } from './ChessBoard';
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

  // Offline saved games
  const [savedGames, setSavedGames] = useState<SavedGameRecord[]>(() => loadSavedGames());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sidebarTab, setSidebarTab] = useState<'moves' | 'review' | 'saved'>('moves');

  // Sync saved games list whenever cleared from Settings drawer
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

  const topSideColor: Color = flipped ? 'w' : 'b';
  const bottomSideColor: Color = flipped ? 'b' : 'w';
  const renderPlayerStrip = (side: Color) => {
    const isBot = side !== playerColor;
    const label = isBot
      ? `KingCraft · ${activeLevel.name} (~${activeLevel.estimatedElo})`
      : `You (${side === 'w' ? 'White' : 'Black'})`;
    const isTurn = phase === 'PLAYING' && livePosition.sideToMove === side && isViewingLive;
    const caps = side === 'w' ? captured.capturedByWhite : captured.capturedByBlack;
    const matDiff = side === 'w' ? captured.whiteAdvantagePawns : -captured.whiteAdvantagePawns;

    return (
      <div className="flex items-center justify-between gap-4 py-2 px-1">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-3.5 h-3.5 rounded-xs border shrink-0 ${
              side === 'w' ? 'bg-white border-slate-400' : 'bg-slate-900 border-slate-900'
            }`}
            aria-hidden="true"
          />
          <span className="text-sm font-semibold text-slate-900 truncate">{label}</span>
          {isTurn && (
            <span className="text-xs font-medium text-[#14532D] whitespace-nowrap">
              {isBot && botThinking ? 'Thinking...' : 'To move'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-sm text-slate-600 font-mono tabular-nums shrink-0">
          <span className="tracking-tighter leading-none">
            {caps.map((k, idx) => (
              <span key={idx}>{CAPTURE_GLYPHS[k]}</span>
            ))}
          </span>
          {matDiff > 0 && (
            <span className="text-xs font-semibold text-slate-700 ml-1">+{matDiff}</span>
          )}
        </div>
      </div>
    );
  };

  const sidebarTabsNode = (
    <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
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
          className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            sidebarTab === id
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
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
        <p className="text-xs text-slate-500 leading-relaxed">
          Finished games stay offline on your device alongside their plan confession logs. Manage
          backups or clear storage in Settings.
        </p>

        {savedGames.length === 0 ? (
          <div className="p-6 border border-dashed border-slate-200 rounded-md text-center text-xs text-slate-500">
            No finished games saved yet. Complete or resign a game to archive it locally.
          </div>
        ) : (
          <div className="space-y-2">
            {savedGames.map((g) => (
              <div
                key={g.id}
                className="p-3 border border-slate-200 rounded-md flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    vs. {g.levelName} · {g.result}
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                    {g.termination} · {g.plies} plies · Seed {g.seed}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {g.sanMoves && g.sanMoves.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleLoadSavedGameForReview(g)}
                      className="px-2.5 py-1.5 text-[11px] font-medium text-[#14532D] border border-slate-200 rounded hover:bg-emerald-50/50 whitespace-nowrap cursor-pointer"
                    >
                      Review
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => copyPgn(g.id, g.pgn)}
                    className="p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                    aria-label="Copy PGN"
                  >
                    {copiedId === g.id ? (
                      <Check className="w-3.5 h-3.5 text-[#14532D]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadPgn(g.pgn, `kingcraft-${g.levelId}-${g.seed}.pgn`)}
                    className="p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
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
    <div className="flex flex-col lg:flex-row gap-6 items-start">
      {/* Main column: Focal Tournament Board */}
      <div className="flex-1 min-w-0 w-full space-y-4">
        {outcome && (
          <div className="bg-white border border-slate-300 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs text-slate-500 tabular-nums">
                Game complete · {outcome.result} · {history.length} plies · Seed {activeSeed}
              </div>
              <h2 className="font-display text-lg font-bold text-slate-900 mt-0.5">
                {outcome.headline}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSidebarTab('review');
                }}
                className="px-3 py-2 text-xs font-medium text-slate-800 border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                Open Plan Review
              </button>
              <button
                type="button"
                onClick={() => startNewGame(Math.floor(Math.random() * 900_000) + 100_000)}
                className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] whitespace-nowrap cursor-pointer"
              >
                Play Again
              </button>
            </div>
          </div>
        )}

        <section className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="max-w-[560px] mx-auto">
            {renderPlayerStrip(topSideColor)}

            <div className="relative my-1">
              <ChessBoard
                position={displayedPosition}
                legalMoves={isViewingLive && isPlayerTurn ? liveLegalMoves : []}
                selectedSquare={isViewingLive ? selectedSquare : null}
                lastMove={displayedLastMove}
                highlightMove={isViewingLive ? activeHint?.mv ?? null : null}
                flipped={flipped}
                onSquareClick={handleSquareClick}
                interactive={isViewingLive && isPlayerTurn && !botThinking}
                maxWidthClass="max-w-[560px]"
              />

              {pendingPromo && (
                <div className="absolute inset-0 bg-slate-900/45 flex items-center justify-center p-4 rounded-md">
                  <div className="bg-white border border-slate-200 rounded-lg p-4 w-full max-w-[280px] space-y-3">
                    <div className="text-sm font-semibold text-slate-900 text-center">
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
                          className="flex flex-col items-center justify-center py-2.5 border border-slate-200 rounded-md hover:bg-slate-50 hover:border-[#14532D] transition-colors cursor-pointer"
                        >
                          <span className="text-2xl leading-none">{glyph}</span>
                          <span className="text-[11px] text-slate-600 mt-1">{title}</span>
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingPromo(null)}
                      className="w-full py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>

            {renderPlayerStrip(bottomSideColor)}

            {/* Clean action toolbar (settings moved to Settings drawer) */}
            <div className="mt-3 pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleTakeBack}
                  disabled={history.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  Take Back
                </button>
                <button
                  type="button"
                  onClick={handleRequestHint}
                  disabled={!isPlayerTurn || botThinking || hintLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
                >
                  <Lightbulb className="w-3.5 h-3.5" />
                  {hintLoading ? 'Checking...' : 'Hint'}
                </button>
                <button
                  type="button"
                  onClick={() => setFlipped((f) => !f)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                  Flip
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                {phase === 'PLAYING' && (
                  <button
                    type="button"
                    onClick={handleResign}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700 border border-slate-200 rounded-md hover:bg-red-50/40 whitespace-nowrap cursor-pointer"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    Resign
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => startNewGame()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  New Game
                </button>
              </div>
            </div>

            {/* Optional live-game move confidence tagger (toggled via Settings) */}
            {phase === 'PLAYING' && settings.showLiveConfidencePrompt && (
              <div className="mt-3 pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600">
                  Rate confidence on next move:
                </span>
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                  {(
                    [
                      [null, 'Off'],
                      ['low', 'Low'],
                      ['medium', 'Medium'],
                      ['high', 'High'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setMoveConfidenceTag(val)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap cursor-pointer ${
                        moveConfidenceTag === val
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {lastMoveEvalNote && phase === 'PLAYING' && (
              <div className="mt-2 text-xs text-slate-600 flex items-baseline justify-between gap-2">
                <span>{lastMoveEvalNote}</span>
                <button
                  type="button"
                  onClick={() => setLastMoveEvalNote(null)}
                  className="text-slate-400 hover:text-slate-700 shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {activeHint && isViewingLive && (
              <div className="mt-3 pt-3 border-t border-slate-200 flex flex-wrap items-baseline justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold text-[#14532D]">Suggested move: </span>
                  <span className="font-mono font-semibold text-slate-900">{activeHint.san}</span>
                  <span className="text-slate-600 ml-2">{activeHint.primaryReason}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveHint(null)}
                  className="text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Fixed right-hand Move History Sidebar on Desktop / Sliding Drawer on Mobile */}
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
            <div className="font-medium text-slate-800">
              Playing against {activeLevel.name} (~{activeLevel.estimatedElo})
            </div>
            <p>
              {playerColor === 'w'
                ? 'Click any White piece to begin. Your moves will appear here so you can step through them anytime.'
                : 'KingCraft is making the opening move as White.'}
            </p>
          </div>
        }
        footerSlot={
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="tabular-nums">
              Depth {activeLevel.maxDepth} · {activeLevel.maxNodes.toLocaleString()} nodes
            </span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 text-slate-700 font-medium hover:text-[#14532D] whitespace-nowrap cursor-pointer"
            >
              <SlidersHorizontal className="w-3 h-3" />
              Game settings
            </button>
          </div>
        }
      />
    </div>
  );
};
