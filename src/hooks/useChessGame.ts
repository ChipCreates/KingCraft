import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  canPossiblyCheckmate,
  claimableDraw,
  claimDrawWithMove,
  Color,
  DrawReason,
  gameStatus,
  inCheck,
  legalMoves,
  makeMove,
  Move,
  moveToSan,
  moveUci,
  oppositeColor,
  parseFen,
  parseSan,
  parseUciMove,
  PieceKind,
  Position,
  START_FEN,
  startPosition,
  toFen,
} from '../engine/core';
import { PIECE_VALUES } from '../engine/types';
import type { GameReviewReport } from '../engine/gameReview';
import { getLevelConfig, HintDecision, LevelId, LevelMoveDecision } from '../engine/types';
import type { ImportedPositionResult } from '../engine/pgnImport';
import {
  emptyPlanState,
  PlanKind,
  PlanLogEntry,
  PlanState,
  summarizePlanLog,
} from '../engine/types';
import { TIME_CONTROLS, TimeControlId, useAppSettings } from '../engine/settings';
import { playChessSound } from '../engine/sound';
import {
  clearActiveGameSnapshot,
  formatCompanionPlanJson,
  formatGamePgn,
  loadActiveGameSnapshot,
  loadSavedGames,
  loadSavedGamesAsync,
  saveActiveGameSnapshot,
  SavedGameRecord,
  saveGameRecordAsync,
  updateSavedGamePlanGuessAsync,
} from '../engine/storage';
import { idbGetAnalysisCache, idbPutAnalysisCache } from '../engine/storageDb';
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
import { engineWorkerClient } from '../engine/workerClient';
import type { MoveHistoryEntry } from '../components/MoveHistorySidebar';
import type { BoardArrow } from '../components/ChessBoard';
import type { PromotionChoice } from '../components/play/PromotionModal';

export type GamePhase = 'PLAYING' | 'GAME_OVER';
export type PlayMode = 'bot' | 'otb';
export type PlaySidebarTab = 'moves' | 'review' | 'plans' | 'saved';

export interface HistoryPly {
  move: Move;
  san: string;
  positionAfter: Position;
  botDecision?: LevelMoveDecision;
  planLogEntry?: PlanLogEntry;
  planStateAfter?: PlanState;
}

export interface VariationPly {
  move: Move;
  san: string;
  positionAfter: Position;
}

export interface VariationBranch {
  basePly: number;
  plies: VariationPly[];
}

export interface GameOutcome {
  result: '1-0' | '0-1' | '1/2-1/2';
  headline: string;
  termination: string;
}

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

export function formatChessClock(ms: number, isTimed: boolean): string {
  if (!isTimed) return '∞';
  const clamped = Math.max(0, ms);
  if (clamped < 10_000) {
    const sec = Math.floor(clamped / 1000);
    const tenths = Math.floor((clamped % 1000) / 100);
    return `0:0${sec}.${tenths}`;
  }
  const totalSec = Math.ceil(clamped / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface RestoredActiveGame {
  gameId: string;
  gameMode: PlayMode;
  startFen: string;
  initialPosition: Position;
  history: HistoryPly[];
  playerColor: Color;
  levelId: LevelId;
  seed: number;
  timeControlId: TimeControlId;
  whiteClockMs: number;
  blackClockMs: number;
  flipped: boolean;
  planState: PlanState;
}

function tryRestoreActiveGame(): RestoredActiveGame | null {
  const snap = loadActiveGameSnapshot();
  if (!snap) return null;
  const fenRes = parseFen(snap.startFen);
  if (!fenRes.ok) {
    clearActiveGameSnapshot();
    return null;
  }
  let pos = fenRes.position;
  const rebuilt: HistoryPly[] = [];
  for (let i = 0; i < snap.uciMoves.length; i++) {
    const mv = parseUciMove(pos, snap.uciMoves[i]);
    if (!mv) {
      clearActiveGameSnapshot();
      return null;
    }
    const san = moveToSan(pos, mv);
    pos = makeMove(pos, mv);
    const planLogEntry = snap.planLogByPly?.[i + 1];
    rebuilt.push({ move: mv, san, positionAfter: pos, planLogEntry });
  }
  if (gameStatus(pos).kind !== 'Ongoing') {
    clearActiveGameSnapshot();
    return null;
  }
  if (rebuilt.length === 0 && snap.startFen === START_FEN) {
    return null;
  }
  const timeControlId: TimeControlId =
    snap.timeControlId in TIME_CONTROLS ? snap.timeControlId : 'unlimited';
  const tc = TIME_CONTROLS[timeControlId];
  const whiteClockMs = tc.initialMs > 0 ? Math.max(0, snap.whiteClockMs) : 0;
  const blackClockMs = tc.initialMs > 0 ? Math.max(0, snap.blackClockMs) : 0;

  return {
    gameId: snap.gameId,
    gameMode: snap.gameMode === 'otb' ? 'otb' : 'bot',
    startFen: snap.startFen,
    initialPosition: fenRes.position,
    history: rebuilt,
    playerColor: snap.playerColor,
    levelId: getLevelConfig(snap.levelId).id,
    seed: snap.seed,
    timeControlId,
    whiteClockMs,
    blackClockMs,
    flipped: snap.flipped,
    planState: snap.planState ?? emptyPlanState(),
  };
}

export function useChessGame(archiveVersion: number) {
  const { settings } = useAppSettings();
  const soundEnabledRef = useRef<boolean>(settings.soundEnabled);
  soundEnabledRef.current = settings.soundEnabled;

  // Synchronously restore any in-progress game once on mount so reload never loses moves.
  const restoredRef = useRef<RestoredActiveGame | null | undefined>(undefined);
  if (restoredRef.current === undefined) {
    restoredRef.current = tryRestoreActiveGame();
  }
  const restored = restoredRef.current;

  const [phase, setPhase] = useState<GamePhase>('PLAYING');
  const [gameMode, setGameMode] = useState<PlayMode>(() => restored?.gameMode ?? 'bot');
  const [clockPaused, setClockPaused] = useState<boolean>(false);
  const [playerColor, setPlayerColor] = useState<Color>(
    () => restored?.playerColor ?? resolveColorChoice(settings.defaultColor, settings.gameSeed)
  );
  const [activeLevelId, setActiveLevelId] = useState<LevelId>(
    () => restored?.levelId ?? settings.defaultLevelId
  );
  const [activeSeed, setActiveSeed] = useState<number>(() => restored?.seed ?? settings.gameSeed);
  const [activeTimeControlId, setActiveTimeControlId] = useState<TimeControlId>(
    () => restored?.timeControlId ?? settings.timeControlId
  );
  const [flipped, setFlipped] = useState<boolean>(
    () => restored?.flipped ?? resolveColorChoice(settings.defaultColor, settings.gameSeed) === 'b'
  );

  const [startFen, setStartFen] = useState<string>(() => restored?.startFen ?? START_FEN);
  const [initialPosition, setInitialPosition] = useState<Position>(
    () => restored?.initialPosition ?? startPosition()
  );
  const [history, setHistory] = useState<HistoryPly[]>(() => restored?.history ?? []);
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [variation, setVariation] = useState<VariationBranch | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<number | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: number; to: number } | null>(null);

  const [botThinking, setBotThinking] = useState<boolean>(false);
  const [premove, setPremove] = useState<{ from: number; to: number } | null>(null);
  const [hintLoading, setHintLoading] = useState<boolean>(false);
  const [activeHint, setActiveHint] = useState<HintDecision | null>(null);
  const [outcome, setOutcome] = useState<GameOutcome | null>(null);

  const [activeGameId, setActiveGameId] = useState<string>(
    () => restored?.gameId ?? `${Date.now()}-${settings.gameSeed}`
  );
  const [planState, setPlanState] = useState<PlanState>(
    () => restored?.planState ?? emptyPlanState()
  );
  const [currentGameGuess, setCurrentGameGuess] = useState<PlanGuessRecord | null>(null);
  const [moveConfidenceTag, setMoveConfidenceTag] = useState<ConfidenceLevel | null>(null);
  const [lastMoveEvalNote, setLastMoveEvalNote] = useState<string | null>(null);
  const [tutorProfile, setTutorProfile] = useState<TutorProfile>(() => loadTutorProfile());

  const [savedGames, setSavedGames] = useState<SavedGameRecord[]>(() => loadSavedGames());
  const [sidebarTab, setSidebarTab] = useState<PlaySidebarTab>('moves');
  const [showBoardArrows, setShowBoardArrows] = useState<boolean>(true);
  const [showMiniEval, setShowMiniEval] = useState<boolean>(false);
  const [whiteClockMs, setWhiteClockMs] = useState<number>(
    () => restored?.whiteClockMs ?? TIME_CONTROLS[settings.timeControlId].initialMs
  );
  const [blackClockMs, setBlackClockMs] = useState<number>(
    () => restored?.blackClockMs ?? TIME_CONTROLS[settings.timeControlId].initialMs
  );
  const [drawNotice, setDrawNotice] = useState<string | null>(null);
  const [gameReview, setGameReview] = useState<GameReviewReport | null>(null);
  const [reviewLoading, setReviewLoading] = useState<boolean>(false);

  const activeGameTokenRef = useRef<number>(1);
  const pendingBotTimerRef = useRef<number | null>(null);
  const hintAbortRef = useRef<AbortController | null>(null);
  const reviewAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let mounted = true;
    void loadSavedGamesAsync().then((games) => {
      if (mounted) setSavedGames(games);
    });
    return () => {
      mounted = false;
    };
  }, [archiveVersion]);

  useEffect(() => {
    return () => {
      if (pendingBotTimerRef.current !== null) {
        window.clearTimeout(pendingBotTimerRef.current);
      }
      hintAbortRef.current?.abort();
      reviewAbortRef.current?.abort();
    };
  }, []);

  const activeTimeControl = TIME_CONTROLS[activeTimeControlId];
  const isTimedGame = activeTimeControl.initialMs > 0;

  const livePosition = useMemo(
    () => (history.length > 0 ? history[history.length - 1].positionAfter : initialPosition),
    [history, initialPosition]
  );

  const currentPly = viewPly === null ? history.length : viewPly;
  const isViewingLive = viewPly === null && variation === null;
  const isExploringVariation = variation !== null;
  const canExploreVariationFromHere =
    variation !== null || viewPly !== null || phase === 'GAME_OVER';

  const displayedPosition = useMemo(() => {
    if (variation && variation.plies.length > 0) {
      return variation.plies[variation.plies.length - 1].positionAfter;
    }
    if (viewPly === null) return livePosition;
    if (viewPly === 0) return initialPosition;
    return history[viewPly - 1]?.positionAfter ?? livePosition;
  }, [variation, viewPly, livePosition, initialPosition, history]);

  const displayedLastMove = useMemo(() => {
    if (variation && variation.plies.length > 0) {
      return variation.plies[variation.plies.length - 1].move;
    }
    if (viewPly === null) return history.length > 0 ? history[history.length - 1].move : null;
    if (viewPly === 0) return null;
    return history[viewPly - 1]?.move ?? null;
  }, [variation, viewPly, history]);

  const activeLevel = useMemo(() => getLevelConfig(activeLevelId), [activeLevelId]);
  const liveLegalMoves = useMemo(() => legalMoves(livePosition), [livePosition]);
  const displayedLegalMoves = useMemo(() => legalMoves(displayedPosition), [displayedPosition]);
  const isPlayerTurn =
    phase === 'PLAYING' && (gameMode === 'otb' || livePosition.sideToMove === playerColor);
  const boardInteractive = isViewingLive
    ? isPlayerTurn && !botThinking
    : canExploreVariationFromHere && gameStatus(displayedPosition).kind === 'Ongoing';
  const interactiveLegalMoves = isViewingLive
    ? isPlayerTurn
      ? liveLegalMoves
      : []
    : boardInteractive
      ? displayedLegalMoves
      : [];

  const captured = useMemo(() => computeCapturedAndMaterial(displayedPosition), [displayedPosition]);

  const [displayedEvalWhiteCp, setDisplayedEvalWhiteCp] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void engineWorkerClient
      .requestEvaluate({ fen: toFen(displayedPosition) })
      .then((ev) => {
        if (!cancelled && ev) setDisplayedEvalWhiteCp(ev.whiteCp);
      });
    return () => {
      cancelled = true;
    };
  }, [displayedPosition]);

  const persistFinishedGame = useCallback(
    (
      gameId: string,
      finalOutcome: GameOutcome,
      finalHistory: HistoryPly[],
      pColor: Color,
      lvlId: LevelId,
      seed: number,
      timeControlTag: string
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
        timeControl: timeControlTag,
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
      void saveGameRecordAsync(rec).then((all) => setSavedGames(all));
    },
    []
  );

  const liveGameRef = useRef({
    phase,
    gameMode,
    livePosition,
    startFen,
    history,
    playerColor,
    activeLevelId,
    activeSeed,
    activeGameId,
    activeTimeControl,
    activeTimeControlId,
    whiteClockMs,
    blackClockMs,
    flipped,
    planState,
  });
  liveGameRef.current = {
    phase,
    gameMode,
    livePosition,
    startFen,
    history,
    playerColor,
    activeLevelId,
    activeSeed,
    activeGameId,
    activeTimeControl,
    activeTimeControlId,
    whiteClockMs,
    blackClockMs,
    flipped,
    planState,
  };

  // Persist active game synchronously after every move/state change so reload resumes it.
  const flushActiveGameSnapshot = useCallback(() => {
    const snap = liveGameRef.current;
    if (snap.phase !== 'PLAYING' || (snap.history.length === 0 && snap.startFen === START_FEN)) {
      clearActiveGameSnapshot();
      return;
    }
    const planLogByPly: Record<number, PlanLogEntry> = {};
    for (let i = 0; i < snap.history.length; i++) {
      const entry = snap.history[i].planLogEntry;
      if (entry) planLogByPly[i + 1] = entry;
    }
    saveActiveGameSnapshot({
      schemaVersion: 1,
      gameId: snap.activeGameId,
      gameMode: snap.gameMode,
      startFen: snap.startFen,
      uciMoves: snap.history.map((h) => moveUci(h.move)),
      playerColor: snap.playerColor,
      levelId: snap.activeLevelId,
      seed: snap.activeSeed,
      timeControlId: snap.activeTimeControlId,
      whiteClockMs: snap.whiteClockMs,
      blackClockMs: snap.blackClockMs,
      flipped: snap.flipped,
      planState: snap.planState,
      planLogByPly,
      updatedAt: new Date().toISOString(),
    });
  }, []);

  useEffect(() => {
    flushActiveGameSnapshot();
  }, [
    phase,
    gameMode,
    activeGameId,
    startFen,
    history,
    playerColor,
    activeLevelId,
    activeSeed,
    activeTimeControlId,
    flipped,
    planState,
    flushActiveGameSnapshot,
  ]);

  // Also flush live clock readings on pagehide / beforeunload / visibilitychange (iOS Safari).
  useEffect(() => {
    const onHide = () => flushActiveGameSnapshot();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushActiveGameSnapshot();
    };
    window.addEventListener('pagehide', onHide);
    window.addEventListener('beforeunload', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('beforeunload', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [flushActiveGameSnapshot]);

  useEffect(() => {
    if (phase !== 'PLAYING' || !isTimedGame || history.length === 0 || clockPaused) return;
    const activeSide = livePosition.sideToMove;
    let lastTick = performance.now();
    let flagged = false;

    const timer = window.setInterval(() => {
      if (flagged) return;
      const now = performance.now();
      const delta = Math.max(0, now - lastTick);
      lastTick = now;

      const handleFlag = (loser: Color) => {
        if (flagged) return;
        flagged = true;
        window.clearInterval(timer);
        if (pendingBotTimerRef.current !== null) {
          window.clearTimeout(pendingBotTimerRef.current);
          pendingBotTimerRef.current = null;
        }
        activeGameTokenRef.current += 1;

        const snap = liveGameRef.current;
        const winner = oppositeColor(loser);
        const winnerCanMate = canPossiblyCheckmate(snap.livePosition, winner);
        const finalOutcome: GameOutcome = winnerCanMate
          ? {
              result: winner === 'w' ? '1-0' : '0-1',
              headline:
                snap.gameMode === 'otb'
                  ? `Time out — ${winner === 'w' ? 'White' : 'Black'} won on time`
                  : winner === snap.playerColor
                    ? 'Time out — You won on time'
                    : 'Time out — KingCraft won on time',
              termination: 'Time forfeit',
            }
          : {
              result: '1/2-1/2',
              headline: 'Draw — timeout, mate impossible',
              termination: 'Timeout vs. impossible checkmate',
            };

        setPhase('GAME_OVER');
        setOutcome(finalOutcome);
        setBotThinking(false);
        setActiveHint(null);
        setSidebarTab('review');
        playChessSound('game-end', soundEnabledRef.current);
        persistFinishedGame(
          snap.activeGameId,
          finalOutcome,
          snap.history,
          snap.playerColor,
          snap.activeLevelId,
          snap.activeSeed,
          snap.activeTimeControl.pgnTag
        );
      };

      if (activeSide === 'w') {
        setWhiteClockMs((prev) => {
          const next = Math.max(0, prev - delta);
          if (next === 0) handleFlag('w');
          return next;
        });
      } else {
        setBlackClockMs((prev) => {
          const next = Math.max(0, prev - delta);
          if (next === 0) handleFlag('b');
          return next;
        });
      }
    }, 100);

    return () => window.clearInterval(timer);
  }, [phase, isTimedGame, clockPaused, history.length, livePosition.sideToMove, persistFinishedGame]);

  const checkAndHandleTermination = useCallback(
    (
      nextPos: Position,
      nextHistory: HistoryPly[],
      pColor: Color,
      lvlId: LevelId,
      seed: number
    ): boolean => {
      const st = gameStatus(nextPos);
      if (st.kind === 'Ongoing') return false;

      let finalOutcome: GameOutcome;
      if (st.kind === 'Checkmate') {
        const playerWon = st.winner === pColor;
        finalOutcome = {
          result: st.winner === 'w' ? '1-0' : '0-1',
          headline:
            gameMode === 'otb'
              ? `Checkmate — ${st.winner === 'w' ? 'White' : 'Black'} won`
              : playerWon
                ? 'Checkmate — You won'
                : 'Checkmate — KingCraft won',
          termination: 'Checkmate',
        };
      } else {
        const labels: Record<string, string> = {
          Stalemate: 'Stalemate',
          FiftyMoveRule: '50-move rule',
          ThreefoldRepetition: 'Threefold repetition',
          FivefoldRepetition: 'Fivefold repetition',
          SeventyFiveMoveRule: '75-move rule',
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
      persistFinishedGame(
        activeGameId,
        finalOutcome,
        nextHistory,
        pColor,
        lvlId,
        seed,
        activeTimeControl.pgnTag
      );
      return true;
    },
    [activeGameId, activeTimeControl.pgnTag, persistFinishedGame]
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

  const finishClaimedDraw = useCallback(
    (
      reason: string,
      claimedBy: 'player' | 'bot',
      historyOverride?: HistoryPly[],
      announcedSan?: string
    ) => {
      if (pendingBotTimerRef.current !== null) {
        window.clearTimeout(pendingBotTimerRef.current);
        pendingBotTimerRef.current = null;
      }
      activeGameTokenRef.current += 1;
      const label =
        reason === 'ThreefoldRepetition' ? 'Threefold repetition' : '50-move rule';
      const moveNote = announcedSan ? ` by announcing ${announcedSan}` : '';
      const finalHistory = historyOverride ?? history;
      const finalOutcome: GameOutcome = {
        result: '1/2-1/2',
        headline:
          claimedBy === 'player'
            ? `Draw claimed${moveNote} — ${label.toLowerCase()}`
            : `KingCraft claims the draw${moveNote} — ${label.toLowerCase()}`,
        termination: announcedSan
          ? `${label} (claimed by announcing ${announcedSan})`
          : `${label} (claimed)`,
      };
      setPhase('GAME_OVER');
      setOutcome(finalOutcome);
      setBotThinking(false);
      setActiveHint(null);
      setDrawNotice(null);
      setSidebarTab('review');
      playChessSound('game-end', soundEnabledRef.current);
      persistFinishedGame(
        activeGameId,
        finalOutcome,
        finalHistory,
        playerColor,
        activeLevelId,
        activeSeed,
        activeTimeControl.pgnTag
      );
    },
    [
      activeGameId,
      activeLevelId,
      activeSeed,
      activeTimeControl.pgnTag,
      history,
      persistFinishedGame,
      playerColor,
    ]
  );

  const playerClaim = claimableDraw(livePosition);
  const canClaimDrawNow =
    phase === 'PLAYING' && isPlayerTurn && !botThinking && playerClaim.canClaim;

  const announcedDrawMoves = useMemo<
    { move: Move; uci: string; san: string; reason: DrawReason }[]
  >(() => {
    if (phase !== 'PLAYING' || !isPlayerTurn || botThinking) return [];
    const list: { move: Move; uci: string; san: string; reason: DrawReason }[] = [];
    for (const mv of liveLegalMoves) {
      const reason = claimDrawWithMove(livePosition, mv);
      if (reason) {
        list.push({
          move: mv,
          uci: moveUci(mv),
          san: moveToSan(livePosition, mv),
          reason,
        });
      }
    }
    return list;
  }, [botThinking, isPlayerTurn, liveLegalMoves, livePosition, phase]);

  const handleClaimDraw = useCallback(() => {
    if (!canClaimDrawNow || !playerClaim.reason) return;
    finishClaimedDraw(playerClaim.reason, 'player');
  }, [canClaimDrawNow, finishClaimedDraw, playerClaim.reason]);

  /** FIDE Art. 9.2.1 / 9.3.1: claim a draw by announcing an intended legal move
   * that would create the third occurrence or complete 50 moves without pawn move
   * or capture. The announced move is NOT executed on the board; the game ends at
   * the current position with the intended move recorded in the claim metadata. */
  const handleClaimDrawWithMove = useCallback(
    (mv: Move) => {
      if (phase !== 'PLAYING' || !isPlayerTurn || botThinking) return;
      const reason = claimDrawWithMove(livePosition, mv);
      if (!reason) return;
      const san = moveToSan(livePosition, mv);
      setViewPly(null);
      setVariation(null);
      setSelectedSquare(null);
      setPendingPromo(null);
      finishClaimedDraw(reason, 'player', undefined, san);
    },
    [botThinking, finishClaimedDraw, isPlayerTurn, livePosition, phase]
  );

  // Bot turn using shared singleton engineWorkerClient
  useEffect(() => {
    if (gameMode === 'otb' || phase !== 'PLAYING') return;
    if (livePosition.sideToMove === playerColor) return;

    // Bot draw-claim policy (FIDE 9.2/9.3): claim when a claim is available
    // and the bot is not winning (static eval for bot <= +50cp). A winning
    // bot plays on. Honesty log unaffected: no move is made.
    const botClaim = claimableDraw(livePosition);
    if (botClaim.canClaim && botClaim.reason) {
      const reason = botClaim.reason;
      const plyAtClaim = history.length;
      void engineWorkerClient.requestEvaluate({ fen: toFen(livePosition) }).then((ev) => {
        if (ev && ev.sideToMoveCp <= 50 && history.length === plyAtClaim) {
          finishClaimedDraw(reason, 'bot');
        }
      });
      // Fall through: if the bot is winning it plays on; if it claims, the
      // game ends before its move lands (token checks discard stale moves).
    }

    const gameToken = activeGameTokenRef.current;
    const plyIndex = history.length;
    const plyNumber = plyIndex + 1;
    const moveSeed = (activeSeed + plyIndex * 31) >>> 0;
    const fen = toFen(livePosition);
    const startedAt = performance.now();
    const controller = new AbortController();

    setBotThinking(true);
    setActiveHint(null);

    void engineWorkerClient
      .requestBotMovePlanned(
        {
          fen,
          startFen,
          uciMoves: history.map((h) => moveUci(h.move)),
          levelId: activeLevelId,
          styleId: settings.botStyle,
          planState,
          ply: plyNumber,
          seed: moveSeed,
        },
        controller.signal
      )
      .then((planned) => {
        if (controller.signal.aborted || activeGameTokenRef.current !== gameToken) return;
        if (!planned) {
          setBotThinking(false);
          return;
        }

        // Small floor so instant book moves don't feel robotic; tuned
        // 450 -> 180ms after ONN tablet playtest (2026-12-27).
        const waitMs = Math.max(0, 180 - (performance.now() - startedAt));
        pendingBotTimerRef.current = window.setTimeout(() => {
          if (controller.signal.aborted || activeGameTokenRef.current !== gameToken) return;

          // FIDE Art. 9.2.1 / 9.3.1 bot announced-move draw claim policy:
          // - If the bot's chosen move would create a claimable draw and the bot
          //   is not winning (chosenScoreCp <= +50), announce the move and claim
          //   WITHOUT executing it on the board.
          // - If the bot is losing (chosenScoreCp < -50) and any legal move would
          //   create a claimable draw, announce that move and claim WITHOUT
          //   executing it on the board.
          // Checkmate and automatic draws always prevail because `claimDrawWithMove`
          // returns null whenever the resulting position is not `Ongoing`.
          const directClaim = claimDrawWithMove(livePosition, planned.decision.mv);
          if (directClaim && planned.decision.chosenScoreCp <= 50) {
            setBotThinking(false);
            setSelectedSquare(null);
            finishClaimedDraw(directClaim, 'bot', undefined, planned.decision.san);
            return;
          }
          if (!directClaim && planned.decision.chosenScoreCp < -50) {
            const legal = legalMoves(livePosition).sort((a, b) =>
              moveUci(a).localeCompare(moveUci(b))
            );
            for (const cand of legal) {
              const r = claimDrawWithMove(livePosition, cand);
              if (r) {
                const announcedSan = moveToSan(livePosition, cand);
                setBotThinking(false);
                setSelectedSquare(null);
                finishClaimedDraw(r, 'bot', undefined, announcedSan);
                return;
              }
            }
          }

          const nextPos = makeMove(livePosition, planned.decision.mv);
          const botSide = livePosition.sideToMove;
          if (isTimedGame && activeTimeControl.incrementMs > 0) {
            if (botSide === 'w') {
              setWhiteClockMs((ms) => ms + activeTimeControl.incrementMs);
            } else {
              setBlackClockMs((ms) => ms + activeTimeControl.incrementMs);
            }
          }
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
      });

    return () => {
      controller.abort();
      if (pendingBotTimerRef.current !== null) {
        window.clearTimeout(pendingBotTimerRef.current);
      }
    };
  }, [
    phase,
    livePosition,
    playerColor,
    activeLevelId,
    activeSeed,
    history,
    startFen,
    planState,
    isTimedGame,
    activeTimeControl.incrementMs,
    checkAndHandleTermination,
    playMoveSound,
    finishClaimedDraw,
  ]);

  const startNewGame = useCallback(
    (overrideSeed?: number, overrideMode?: PlayMode, overrideTimeControlId?: TimeControlId) => {
      if (pendingBotTimerRef.current !== null) {
        window.clearTimeout(pendingBotTimerRef.current);
        pendingBotTimerRef.current = null;
      }
      hintAbortRef.current?.abort();
      reviewAbortRef.current?.abort();
      activeGameTokenRef.current += 1;

      const nextMode = overrideMode ?? gameMode;
      const nextSeed = overrideSeed ?? settings.gameSeed;
      const resolvedColor =
        nextMode === 'otb' ? 'w' : resolveColorChoice(settings.defaultColor, nextSeed);
      const nextTcId = overrideTimeControlId ?? settings.timeControlId;
      const nextTc = TIME_CONTROLS[nextTcId];

      setGameMode(nextMode);
      setClockPaused(false);
      setStartFen(START_FEN);
      setInitialPosition(startPosition());
      setActiveGameId(`${Date.now()}-${nextSeed}`);
      setActiveLevelId(settings.defaultLevelId);
      setActiveTimeControlId(nextTcId);
      setPlayerColor(resolvedColor);
      setActiveSeed(nextSeed);
      setFlipped(resolvedColor === 'b');
      setHistory([]);
      setPlanState(emptyPlanState());
      setCurrentGameGuess(null);
      setLastMoveEvalNote(null);
      setDrawNotice(null);
      setGameReview(null);
      setReviewLoading(false);
      setViewPly(null);
      setVariation(null);
      setShowMiniEval(false);
      setSelectedSquare(null);
      setPendingPromo(null);
      setBotThinking(false);
      setHintLoading(false);
      setActiveHint(null);
      setOutcome(null);
      setPhase('PLAYING');
      setSidebarTab('moves');
      setWhiteClockMs(nextTc.initialMs);
      setBlackClockMs(nextTc.initialMs);
    },
    [settings.defaultColor, settings.defaultLevelId, settings.gameSeed, settings.timeControlId]
  );

  const loadImportedPosition = useCallback(
    (
      imported: Extract<ImportedPositionResult, { ok: true }>,
      playAs: Color | 'side-to-move'
    ) => {
      if (pendingBotTimerRef.current !== null) {
        window.clearTimeout(pendingBotTimerRef.current);
        pendingBotTimerRef.current = null;
      }
      hintAbortRef.current?.abort();
      reviewAbortRef.current?.abort();
      activeGameTokenRef.current += 1;

      const rebuilt: HistoryPly[] = imported.moves.map((m) => ({
        move: m.move,
        san: m.san,
        positionAfter: m.positionAfter,
      }));
      const finalPos =
        rebuilt.length > 0 ? rebuilt[rebuilt.length - 1].positionAfter : imported.initialPosition;
      const resolvedSide: Color = playAs === 'side-to-move' ? finalPos.sideToMove : playAs;
      const nextTc = TIME_CONTROLS[settings.timeControlId];
      const st = gameStatus(finalPos);

      setStartFen(imported.startFen);
      setInitialPosition(imported.initialPosition);
      setActiveGameId(`${Date.now()}-import`);
      setActiveLevelId(settings.defaultLevelId);
      setActiveTimeControlId(settings.timeControlId);
      setPlayerColor(resolvedSide);
      setActiveSeed(settings.gameSeed);
      setFlipped(resolvedSide === 'b');
      setHistory(rebuilt);
      setPlanState(emptyPlanState());
      setCurrentGameGuess(null);
      setLastMoveEvalNote(
        imported.kind === 'pgn'
          ? `Loaded PGN (${rebuilt.length} plies).`
          : 'Loaded custom FEN position.'
      );
      setDrawNotice(null);
      setGameReview(null);
      setReviewLoading(false);
      setViewPly(null);
      setVariation(null);
      setSelectedSquare(null);
      setPendingPromo(null);
      setBotThinking(false);
      setHintLoading(false);
      setActiveHint(null);
      setWhiteClockMs(nextTc.initialMs);
      setBlackClockMs(nextTc.initialMs);
      setSidebarTab('moves');

      if (st.kind === 'Ongoing') {
        setPhase('PLAYING');
        setOutcome(null);
      } else {
        setPhase('GAME_OVER');
        setOutcome({
          result:
            st.kind === 'Checkmate'
              ? st.winner === 'w'
                ? '1-0'
                : '0-1'
              : '1/2-1/2',
          headline:
            st.kind === 'Checkmate'
              ? `Loaded finished position (${st.winner === 'w' ? 'White' : 'Black'} checkmate)`
              : `Loaded finished position (Draw · ${st.reason})`,
          termination: st.kind === 'Checkmate' ? 'Checkmate' : st.reason,
        });
      }
    },
    [settings.defaultLevelId, settings.gameSeed, settings.timeControlId]
  );

  const commitVariationMove = useCallback(
    (mv: Move) => {
      const san = moveToSan(displayedPosition, mv);
      const nextPos = makeMove(displayedPosition, mv);
      setVariation((prev) => ({
        basePly: prev ? prev.basePly : currentPly,
        plies: [...(prev?.plies ?? []), { move: mv, san, positionAfter: nextPos }],
      }));
      setSelectedSquare(null);
      setPendingPromo(null);
      playMoveSound(mv, nextPos);
    },
    [currentPly, displayedPosition, playMoveSound]
  );

  const commitPlayerMove = useCallback(
    (mv: Move) => {
      if (!isViewingLive) {
        commitVariationMove(mv);
        return;
      }

      const san = moveToSan(livePosition, mv);
      const moverSide = livePosition.sideToMove;

      if (moveConfidenceTag) {
        const tagAtMove = moveConfidenceTag;
        const gameToken = activeGameTokenRef.current;
        const gameIdAtMove = activeGameId;
        const movePathSnapshot = [...history.map((h) => h.san), san].slice(-20);
        const uciHistoryBefore = history.map((h) => moveUci(h.move));
        const hintsUsedAtMove = activeHint ? 1 : 0;
        const evalSeed = (activeSeed + history.length + 99) >>> 0;
        const fenBefore = toFen(livePosition);

        setMoveConfidenceTag(null);

        void engineWorkerClient
          .requestPlayerMoveEval({
            fen: fenBefore,
            startFen,
            uciMoves: uciHistoryBefore,
            playedMoveUci: moveUci(mv),
            seed: evalSeed,
          })
          .then((res) => {
            if (activeGameTokenRef.current !== gameToken || !res) return;
            setTutorProfile((prev) =>
              appendConfidenceRecord(prev, {
                lessonId: `game:${gameIdAtMove}`,
                lessonVersion: 1,
                exerciseKind: 'live-game-move',
                movePath: movePathSnapshot,
                hintsUsed: hintsUsedAtMove,
                firstAttempt: true,
                rating: tagAtMove,
                correct: res.solid,
              })
            );
            setLastMoveEvalNote(
              res.solid
                ? `${res.playedSan} (${tagAtMove} confidence): solid choice (within ${res.dropCp} cp of ${res.bestSan}).`
                : `${res.playedSan} (${tagAtMove} confidence): gave up ${res.dropCp} cp vs. ${res.bestSan}.`
            );
          });
      }

      if (isTimedGame && activeTimeControl.incrementMs > 0 && history.length > 0) {
        if (moverSide === 'w') {
          setWhiteClockMs((ms) => ms + activeTimeControl.incrementMs);
        } else {
          setBlackClockMs((ms) => ms + activeTimeControl.incrementMs);
        }
      }

      const nextPos = makeMove(livePosition, mv);
      const nextHist: HistoryPly[] = [...history, { move: mv, san, positionAfter: nextPos }];
      setHistory(nextHist);
      setViewPly(null);
      setVariation(null);
      setSelectedSquare(null);
      setPendingPromo(null);
      setActiveHint(null);
      setDrawNotice(null);

      // Save synchronously so an immediate reload/close after a move never drops it.
      if (gameStatus(nextPos).kind === 'Ongoing') {
        const planLogByPly: Record<number, PlanLogEntry> = {};
        for (let i = 0; i < nextHist.length; i++) {
          const entry = nextHist[i].planLogEntry;
          if (entry) planLogByPly[i + 1] = entry;
        }
        saveActiveGameSnapshot({
          schemaVersion: 1,
          gameId: activeGameId,
          gameMode,
          startFen,
          uciMoves: nextHist.map((h) => moveUci(h.move)),
          playerColor,
          levelId: activeLevelId,
          seed: activeSeed,
          timeControlId: activeTimeControlId,
          whiteClockMs: liveGameRef.current.whiteClockMs,
          blackClockMs: liveGameRef.current.blackClockMs,
          flipped,
          planState,
          planLogByPly,
          updatedAt: new Date().toISOString(),
        });
      }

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
    },
    [
      activeGameId,
      activeHint,
      activeLevelId,
      activeSeed,
      activeTimeControl.incrementMs,
      activeTimeControlId,
      checkAndHandleTermination,
      commitVariationMove,
      flipped,
      gameMode,
      history,
      isTimedGame,
      isViewingLive,
      livePosition,
      moveConfidenceTag,
      planState,
      playMoveSound,
      playerColor,
      startFen,
    ]
  );

  const handlePieceDrop = useCallback(
    (from: number, to: number) => {
      if (!boardInteractive || pendingPromo) return;
      const matching = interactiveLegalMoves.filter((m) => m.from === from && m.to === to);
      if (matching.length === 0) return;
      if (matching.some((m) => m.promotion)) {
        setPendingPromo({ from, to });
      } else {
        commitPlayerMove(matching[0]);
      }
    },
    [boardInteractive, commitPlayerMove, interactiveLegalMoves, pendingPromo]
  );

  const handleSquareClick = useCallback(
    (sq: number) => {
      if (!boardInteractive || pendingPromo) return;

      if (selectedSquare !== null) {
        const matching = interactiveLegalMoves.filter(
          (m) => m.from === selectedSquare && m.to === sq
        );
        if (matching.length > 0) {
          if (matching.some((m) => m.promotion)) {
            setPendingPromo({ from: selectedSquare, to: sq });
          } else {
            commitPlayerMove(matching[0]);
          }
          return;
        }
      }

      const piece = displayedPosition.board[sq];
      const allowedColor =
        isViewingLive && gameMode === 'bot' ? playerColor : displayedPosition.sideToMove;
      if (piece && piece.color === allowedColor) {
        setSelectedSquare(sq === selectedSquare ? null : sq);
      } else {
        setSelectedSquare(null);
      }
    },
    [
      boardInteractive,
      commitPlayerMove,
      displayedPosition.board,
      displayedPosition.sideToMove,
      gameMode,
      interactiveLegalMoves,
      isViewingLive,
      pendingPromo,
      playerColor,
      selectedSquare,
    ]
  );

  const submitTextMove = useCallback(
    (text: string): boolean => {
      const trimmed = text.trim();
      if (!trimmed) return false;
      const mv =
        parseSan(displayedPosition, trimmed) ??
        parseUciMove(displayedPosition, trimmed.toLowerCase());
      if (!mv) return false;
      if (boardInteractive) {
        commitPlayerMove(mv);
        return true;
      }
      if (settings.premoveEnabled && isViewingLive && !isPlayerTurn) {
        setPremove({ from: mv.from, to: mv.to });
        return true;
      }
      return false;
    },
    [boardInteractive, commitPlayerMove, displayedPosition, isPlayerTurn, isViewingLive, settings.premoveEnabled]
  );

  useEffect(() => {
    if (!premove || !boardInteractive) return;
    const mv = interactiveLegalMoves.find(
      (m) => m.from === premove.from && m.to === premove.to && (!m.promotion || m.promotion === 'q')
    );
    setPremove(null);
    if (mv) commitPlayerMove(mv);
  }, [premove, boardInteractive, interactiveLegalMoves, commitPlayerMove]);

  const handleChoosePromotion = useCallback(
    (promo: PromotionChoice) => {
      if (!pendingPromo) return;
      const mv = interactiveLegalMoves.find(
        (m) => m.from === pendingPromo.from && m.to === pendingPromo.to && m.promotion === promo
      );
      if (mv) commitPlayerMove(mv);
    },
    [commitPlayerMove, interactiveLegalMoves, pendingPromo]
  );

  const handleSelectPly = useCallback(
    (ply: number) => {
      setVariation(null);
      setSelectedSquare(null);
      setPendingPromo(null);
      setViewPly(ply === history.length ? null : ply);
    },
    [history.length]
  );

  const undoVariationMove = useCallback(() => {
    setVariation((prev) => {
      if (!prev || prev.plies.length <= 1) return null;
      return { ...prev, plies: prev.plies.slice(0, -1) };
    });
    setSelectedSquare(null);
    setPendingPromo(null);
  }, []);

  const exitVariation = useCallback(() => {
    setVariation(null);
    setSelectedSquare(null);
    setPendingPromo(null);
    if (phase === 'PLAYING') {
      setViewPly(null);
    }
  }, [phase]);

  const handleTakeBack = useCallback(() => {
    if (history.length === 0) return;
    if (pendingBotTimerRef.current !== null) {
      window.clearTimeout(pendingBotTimerRef.current);
      pendingBotTimerRef.current = null;
    }
    hintAbortRef.current?.abort();
    reviewAbortRef.current?.abort();
    activeGameTokenRef.current += 1;

    let nextLen = history.length - 1;
    if (gameMode === 'bot') {
      while (nextLen > 0) {
        const posAt = history[nextLen - 1].positionAfter;
        if (posAt.sideToMove === playerColor) break;
        nextLen--;
      }
      if (nextLen === 0 && playerColor === 'b' && history.length <= 1) return;
    }

    const trimmed = history.slice(0, nextLen);
    const lastBot = [...trimmed].reverse().find((h) => h.planStateAfter);
    setHistory(trimmed);
    setPlanState(lastBot?.planStateAfter ?? emptyPlanState());
    setGameReview(null);
    setReviewLoading(false);
    setViewPly(null);
    setVariation(null);
    setSelectedSquare(null);
    setPendingPromo(null);
    setBotThinking(false);
    setHintLoading(false);
    setActiveHint(null);
    setOutcome(null);
    setPhase('PLAYING');
  }, [history, playerColor]);

  const handleRequestHint = useCallback(() => {
    if (!isPlayerTurn || botThinking || hintLoading) return;
    setViewPly(null);
    setVariation(null);
    setHintLoading(true);
    hintAbortRef.current?.abort();
    const controller = new AbortController();
    hintAbortRef.current = controller;
    const gameToken = activeGameTokenRef.current;

    void engineWorkerClient
      .requestHint(
        {
          fen: toFen(livePosition),
          startFen,
          uciMoves: history.map((h) => moveUci(h.move)),
          seed: activeSeed + history.length + 777,
        },
        controller.signal
      )
      .then((hint) => {
        if (controller.signal.aborted || activeGameTokenRef.current !== gameToken) return;
        setActiveHint(hint);
        setHintLoading(false);
      });
  }, [activeSeed, botThinking, hintLoading, history, isPlayerTurn, livePosition, startFen]);

  const handleOfferDraw = useCallback(() => {
    if (phase !== 'PLAYING' || botThinking) return;
    if (gameMode === 'otb') {
      if (pendingBotTimerRef.current !== null) {
        window.clearTimeout(pendingBotTimerRef.current);
      }
      activeGameTokenRef.current += 1;
      const finalOutcome: GameOutcome = {
        result: '1/2-1/2',
        headline: 'Draw by mutual agreement',
        termination: 'Agreement',
      };
      setPhase('GAME_OVER');
      setOutcome(finalOutcome);
      setBotThinking(false);
      setActiveHint(null);
      setDrawNotice(null);
      setSidebarTab('review');
      playChessSound('game-end', soundEnabledRef.current);
      persistFinishedGame(
        activeGameId,
        finalOutcome,
        history,
        playerColor,
        activeLevelId,
        activeSeed,
        activeTimeControl.pgnTag
      );
      return;
    }
    if (history.length < 30) {
      setDrawNotice('Draw offers are evaluated after move 15 (30 plies).');
      return;
    }
    void engineWorkerClient.requestEvaluate({ fen: toFen(livePosition) }).then((ev) => {
    const stmCp = ev?.sideToMoveCp ?? 0;
    const botColor = oppositeColor(playerColor);
    const botCp = livePosition.sideToMove === botColor ? stmCp : -stmCp;
    if (botCp <= 25) {
      if (pendingBotTimerRef.current !== null) {
        window.clearTimeout(pendingBotTimerRef.current);
      }
      activeGameTokenRef.current += 1;
      const finalOutcome: GameOutcome = {
        result: '1/2-1/2',
        headline: 'Draw by mutual agreement',
        termination: 'Agreement',
      };
      setPhase('GAME_OVER');
      setOutcome(finalOutcome);
      setBotThinking(false);
      setActiveHint(null);
      setDrawNotice(null);
      setSidebarTab('review');
      playChessSound('game-end', soundEnabledRef.current);
      persistFinishedGame(
        activeGameId,
        finalOutcome,
        history,
        playerColor,
        activeLevelId,
        activeSeed,
        activeTimeControl.pgnTag
      );
    } else {
      setDrawNotice('KingCraft declined the draw offer and wants to play on.');
    }
    });
  }, [
    activeGameId,
    activeLevelId,
    activeSeed,
    activeTimeControl.pgnTag,
    botThinking,
    history,
    livePosition,
    persistFinishedGame,
    phase,
    playerColor,
  ]);

  const handleResign = useCallback(() => {
    if (phase !== 'PLAYING') return;
    if (pendingBotTimerRef.current !== null) {
      window.clearTimeout(pendingBotTimerRef.current);
    }
    hintAbortRef.current?.abort();
    activeGameTokenRef.current += 1;
    const loser = gameMode === 'otb' ? livePosition.sideToMove : playerColor;
    const winner = oppositeColor(loser);
    const finalOutcome: GameOutcome = {
      result: winner === 'w' ? '1-0' : '0-1',
      headline:
        gameMode === 'otb'
          ? `${loser === 'w' ? 'White' : 'Black'} resigned`
          : 'You resigned',
      termination: 'Resignation',
    };
    setPhase('GAME_OVER');
    setOutcome(finalOutcome);
    setBotThinking(false);
    setActiveHint(null);
    setDrawNotice(null);
    setSidebarTab('review');
    playChessSound('game-end', soundEnabledRef.current);
    persistFinishedGame(
      activeGameId,
      finalOutcome,
      history,
      playerColor,
      activeLevelId,
      activeSeed,
      activeTimeControl.pgnTag
    );
  }, [
    activeGameId,
    activeLevelId,
    activeSeed,
    activeTimeControl.pgnTag,
    history,
    persistFinishedGame,
    phase,
    playerColor,
  ]);

  const planLog = useMemo(
    () => history.map((h) => h.planLogEntry).filter((e): e is PlanLogEntry => Boolean(e)),
    [history]
  );

  const handleSubmitPlanGuess = useCallback(
    (guessedPlan: PlanKind, confidence: ConfidenceLevel) => {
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
      void updateSavedGamePlanGuessAsync(activeGameId, guess).then((all) => setSavedGames(all));
    },
    [activeGameId, history, planLog, tutorProfile]
  );

  const handleLoadSavedGameForReview = useCallback((rec: SavedGameRecord) => {
    if (!rec.sanMoves || rec.sanMoves.length === 0) return;
    if (pendingBotTimerRef.current !== null) {
      window.clearTimeout(pendingBotTimerRef.current);
    }
    hintAbortRef.current?.abort();
    reviewAbortRef.current?.abort();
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

    setStartFen(START_FEN);
    setInitialPosition(startPosition());
    setActiveGameId(rec.id);
    setActiveLevelId(rec.levelId);
    setPlayerColor(rec.playerColor);
    setActiveSeed(rec.seed);
    setFlipped(rec.playerColor === 'b');
    setHistory(rebuilt);
    setPlanState(emptyPlanState());
    setCurrentGameGuess(rec.planGuess ?? null);
    setGameReview(null);
    setReviewLoading(false);
    setViewPly(null);
    setVariation(null);
    setSelectedSquare(null);
    setPendingPromo(null);
    setBotThinking(false);
    setHintLoading(false);
    setActiveHint(null);
    setLastMoveEvalNote(null);
    setDrawNotice(null);
    setPhase('GAME_OVER');
    setOutcome({
      result: rec.result,
      headline: `Archived game · ${rec.result} (${rec.termination})`,
      termination: rec.termination,
    });
    setSidebarTab('review');
  }, []);

  const runGameReview = useCallback(
    async (force = false) => {
      if (history.length === 0) return;
      reviewAbortRef.current?.abort();
      const controller = new AbortController();
      reviewAbortRef.current = controller;
      const gameToken = activeGameTokenRef.current;
      const gameIdSnapshot = activeGameId;
      const totalPlies = history.length;
      const uciMoves = history.map((h) => moveUci(h.move));

      setReviewLoading(true);

      if (!force) {
        const cached = await idbGetAnalysisCache<GameReviewReport>(gameIdSnapshot);
        if (controller.signal.aborted || activeGameTokenRef.current !== gameToken) return;
        if (
          cached &&
          cached.version === 1 &&
          cached.totalPlies === totalPlies &&
          cached.startFen === startFen
        ) {
          setGameReview(cached);
          setReviewLoading(false);
          return;
        }
      }

      const report = await engineWorkerClient.requestGameReview(
        { startFen, uciMoves, seed: activeSeed },
        controller.signal
      );
      if (controller.signal.aborted || activeGameTokenRef.current !== gameToken) return;
      if (report) {
        setGameReview(report);
        if (phase === 'GAME_OVER') {
          void idbPutAnalysisCache(gameIdSnapshot, report);
        }
      }
      setReviewLoading(false);
    },
    [activeGameId, activeSeed, history, phase, startFen]
  );

  const autoReviewedKeyRef = useRef<string | null>(null);

  // Automatically load cached review or compute off-thread when a game concludes
  useEffect(() => {
    if (phase !== 'GAME_OVER' || history.length === 0) {
      autoReviewedKeyRef.current = null;
      return;
    }
    const key = `${activeGameId}:${history.length}:${startFen}`;
    if (autoReviewedKeyRef.current === key) return;
    if (gameReview && gameReview.totalPlies === history.length && gameReview.startFen === startFen) {
      autoReviewedKeyRef.current = key;
      return;
    }
    autoReviewedKeyRef.current = key;
    void runGameReview(false);
  }, [activeGameId, phase, history.length, startFen, gameReview, runGameReview]);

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

  const currentPgn = useMemo(
    () =>
      formatGamePgn({
        playerColor,
        levelName: activeLevel.name,
        seed: activeSeed,
        result: outcome?.result ?? '*',
        termination: outcome?.termination ?? 'In progress',
        sanMoves: history.map((h) => h.san),
        timeControl: activeTimeControl.pgnTag,
      }),
    [playerColor, activeLevel.name, activeSeed, outcome, history, activeTimeControl.pgnTag]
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

  const boardArrows = useMemo<BoardArrow[]>(() => {
    if (!showBoardArrows) return [];
    const list: BoardArrow[] = [];

    if (sidebarTab === 'review' && gameReview && !isExploringVariation) {
      const upcoming = gameReview.plies[currentPly];
      if (upcoming && upcoming.classification !== 'best' && upcoming.bestUci) {
        const bestMv = parseUciMove(displayedPosition, upcoming.bestUci);
        const playedMv = parseUciMove(displayedPosition, upcoming.playedUci);
        if (playedMv) {
          list.push({ from: playedMv.from, to: playedMv.to, kind: 'threat' });
        }
        if (bestMv) {
          list.push({ from: bestMv.from, to: bestMv.to, kind: 'gold' });
        }
        return list;
      }
    }

    if (displayedLastMove) {
      list.push({
        from: displayedLastMove.from,
        to: displayedLastMove.to,
        kind:
          isExploringVariation
            ? 'blue'
            : displayedPosition.sideToMove === playerColor
              ? 'threat'
              : 'gold',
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
  }, [
    showBoardArrows,
    sidebarTab,
    gameReview,
    isExploringVariation,
    currentPly,
    displayedPosition,
    displayedLastMove,
    playerColor,
    isViewingLive,
    activeHint,
  ]);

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

  const clockTotalMs = Math.max(1, activeTimeControl.initialMs);
  const whiteClockPct = isTimedGame ? Math.min(100, Math.round((whiteClockMs / clockTotalMs) * 100)) : 100;
  const blackClockPct = isTimedGame ? Math.min(100, Math.round((blackClockMs / clockTotalMs) * 100)) : 100;
  const userClockMs = playerColor === 'w' ? whiteClockMs : blackClockMs;
  const botClockMs = playerColor === 'w' ? blackClockMs : whiteClockMs;
  const userClockPct = playerColor === 'w' ? whiteClockPct : blackClockPct;
  const botClockPct = playerColor === 'w' ? blackClockPct : whiteClockPct;
  const userClockLow = isTimedGame && userClockMs > 0 && userClockMs < 20_000;
  const userCaps = playerColor === 'w' ? captured.capturedByWhite : captured.capturedByBlack;
  const botCaps = playerColor === 'w' ? captured.capturedByBlack : captured.capturedByWhite;
  const userMatDiff =
    playerColor === 'w' ? captured.whiteAdvantagePawns : -captured.whiteAdvantagePawns;
  const botMatDiff = -userMatDiff;

  const whiteClockLow = isTimedGame && whiteClockMs > 0 && whiteClockMs < 20_000;
  const blackClockLow = isTimedGame && blackClockMs > 0 && blackClockMs < 20_000;

  return {
    settings,
    phase,
    gameMode,
    clockPaused,
    toggleClockPause: useCallback(() => setClockPaused((p) => !p), []),
    activeTimeControlId,
    playerColor,
    activeLevelId,
    activeLevel,
    activeSeed,
    flipped,
    setFlipped,
    history,
    historyEntries,
    viewPly,
    setViewPly,
    handleSelectPly,
    variation,
    isExploringVariation,
    canExploreVariationFromHere,
    undoVariationMove,
    exitVariation,
    currentPly,
    livePosition,
    displayedPosition,
    displayedFen: toFen(displayedPosition),
    displayedLastMove,
    displayedEvalWhiteCp,
    interactiveLegalMoves,
    boardInteractive,
    isViewingLive,
    isPlayerTurn,
    selectedSquare,
    pendingPromo,
    setPendingPromo,
    botThinking,
    hintLoading,
    activeHint,
    setActiveHint,
    outcome,
    planLog,
    currentGameGuess,
    moveConfidenceTag,
    setMoveConfidenceTag,
    lastMoveEvalNote,
    setLastMoveEvalNote,
    drawNotice,
    setDrawNotice,
    gameReview,
    reviewLoading,
    runGameReview,
    savedGames,
    sidebarTab,
    setSidebarTab,
    showBoardArrows,
    setShowBoardArrows,
    showMiniEval,
    setShowMiniEval,
    recognitionStats,
    liveCalibration,
    currentPgn,
    companionPlanJson,
    boardArrows,
    recentMovePairs,
    latestMoveEntry: history.length > 0 ? history[history.length - 1] : null,
    isTimedGame,
    whiteClockText: formatChessClock(whiteClockMs, isTimedGame),
    blackClockText: formatChessClock(blackClockMs, isTimedGame),
    whiteClockPct,
    blackClockPct,
    whiteClockLow,
    blackClockLow,
    whiteMatDiff: captured.whiteAdvantagePawns,
    blackMatDiff: -captured.whiteAdvantagePawns,
    userClockText: formatChessClock(userClockMs, isTimedGame),
    botClockText: botThinking ? '···' : formatChessClock(botClockMs, isTimedGame),
    userClockPct,
    botClockPct,
    userClockLow,
    userCaps,
    botCaps,
    userMatDiff,
    botMatDiff,
    startNewGame,
    loadImportedPosition,
    handleSquareClick,
    handlePieceDrop,
    submitTextMove,
    premove,
    setPremove,
    handleChoosePromotion,
    handleTakeBack,
    handleRequestHint,
    handleOfferDraw,
    canClaimDrawNow,
    claimDrawReason: playerClaim.reason,
    handleClaimDraw,
    announcedDrawMoves,
    handleClaimDrawWithMove,
    handleResign,
    handleSubmitPlanGuess,
    handleLoadSavedGameForReview,
  };
}
