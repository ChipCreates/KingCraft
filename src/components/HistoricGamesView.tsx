import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Compass,
  GitBranch,
  Pause,
  Play,
  RotateCcw,
  Shield,
  Sparkles,
  Swords,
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
  moveUci,
  Position,
  START_FEN,
  toFen,
} from '../engine/core';
import {
  formatHistoricPgn,
  HISTORIC_GAMES,
  HistoricGame,
  replayHistoricGame,
} from '../engine/historicGames';
import { getLevelConfig } from '../engine/opponent';
import { emptyPlanState, PlanState } from '../engine/plans';
import { useAppSettings } from '../engine/settings';
import { playChessSound } from '../engine/sound';
import { engineWorkerClient } from '../engine/workerClient';
import { BoardArrow, ChessBoard } from './ChessBoard';
import { HistoricArchiveDrawer } from './historic/HistoricArchiveDrawer';
import { MoveHistoryEntry, MoveHistorySidebar } from './MoveHistorySidebar';
import { PromotionModal } from './play/PromotionModal';

interface HistoricGamesViewProps {
  mobileHistoryOpen: boolean;
  onCloseMobileHistory: () => void;
}

type HistoricMode = 'replay' | 'guess-master' | 'play-from-here';

interface PlayFromHereEntry {
  ply: number;
  san: string;
  move: Move;
  positionAfter: Position;
}

interface GuessFeedbackState {
  tone: 'exact' | 'strong' | 'inaccurate' | 'blunder' | 'neutral';
  message: string;
  triedMove?: Move;
  refutationMove?: Move;
  allowAdvance?: boolean;
}

function formatScoreSigned(cp: number): string {
  if (Math.abs(cp) >= 9000) return cp > 0 ? '+M' : '-M';
  const pawns = cp / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

async function evaluateAfterMoveForMover(
  posAfter: Position,
  seed: number,
  signal: AbortSignal
): Promise<{ scoreCp: number; replyMove: Move | null; replySan: string | null } | null> {
  const st = gameStatus(posAfter);
  if (st.kind === 'Checkmate') {
    return { scoreCp: 10_000, replyMove: null, replySan: null };
  }
  if (st.kind === 'Draw') {
    return { scoreCp: 0, replyMove: null, replySan: null };
  }
  const res = await engineWorkerClient.requestEngineMove(
    {
      fen: toFen(posAfter),
      maxDepth: 4,
      maxNodes: 20_000,
      seed,
    },
    signal
  );
  if (!res || signal.aborted) return null;
  const best = res.candidates[0] ?? null;
  const bestScore = best?.scoreCp ?? res.staticEval.sideToMoveCp;
  return {
    scoreCp: -bestScore,
    replyMove: res.bestMove,
    replySan: best?.san ?? null,
  };
}

export const HistoricGamesView: React.FC<HistoricGamesViewProps> = ({
  mobileHistoryOpen,
  onCloseMobileHistory,
}) => {
  const { settings } = useAppSettings();
  const soundEnabledRef = useRef(settings.soundEnabled);
  soundEnabledRef.current = settings.soundEnabled;

  const [archiveOpen, setArchiveOpen] = useState<boolean>(false);
  const [selectedGameId, setSelectedGameId] = useState<string>(HISTORIC_GAMES[0].id);
  const selectedGameIndex = useMemo(() => {
    const idx = HISTORIC_GAMES.findIndex((g) => g.id === selectedGameId);
    return idx >= 0 ? idx : 0;
  }, [selectedGameId]);
  const selectedGame: HistoricGame = HISTORIC_GAMES[selectedGameIndex];

  const replayed = useMemo(() => replayHistoricGame(selectedGame), [selectedGame]);

  const [mode, setMode] = useState<HistoricMode>('replay');
  const [currentPly, setCurrentPly] = useState<number>(0);
  const [flipped, setFlipped] = useState<boolean>(selectedGame.featuredSide === 'b');
  const [autoplaying, setAutoplaying] = useState<boolean>(false);

  // Guess-the-master interactive state
  const [selectedSquare, setSelectedSquare] = useState<number | null>(null);
  const [guessFeedback, setGuessFeedback] = useState<GuessFeedbackState | null>(null);
  const [guessEvaluating, setGuessEvaluating] = useState<boolean>(false);
  const [guessScore, setGuessScore] = useState<{ correct: number; total: number }>({
    correct: 0,
    total: 0,
  });

  // Play-from-here live state against KingCraft
  const [playSide, setPlaySide] = useState<Color>('w');
  const [playBranch, setPlayBranch] = useState<PlayFromHereEntry[]>([]);
  const [playViewPly, setPlayViewPly] = useState<number>(0);
  const [playPlanState, setPlayPlanState] = useState<PlanState>(() => emptyPlanState());
  const [botThinking, setBotThinking] = useState<boolean>(false);
  const [playStatusText, setPlayStatusText] = useState<string | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: number; to: number } | null>(null);
  const [replayVariation, setReplayVariation] = useState<
    { move: Move; san: string; positionAfter: Position }[]
  >([]);

  const tokenRef = useRef<number>(1);
  const botTimerRef = useRef<number | null>(null);
  const guessAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      if (botTimerRef.current !== null) window.clearTimeout(botTimerRef.current);
      guessAbortRef.current?.abort();
    };
  }, []);

  const resetForGame = useCallback((game: HistoricGame) => {
    if (botTimerRef.current !== null) window.clearTimeout(botTimerRef.current);
    guessAbortRef.current?.abort();
    tokenRef.current += 1;
    setSelectedGameId(game.id);
    setMode('replay');
    setCurrentPly(0);
    setFlipped(game.featuredSide === 'b');
    setAutoplaying(false);
    setSelectedSquare(null);
    setGuessFeedback(null);
    setGuessEvaluating(false);
    setGuessScore({ correct: 0, total: 0 });
    setPlayBranch([]);
    setPlayViewPly(0);
    setPlayPlanState(emptyPlanState());
    setBotThinking(false);
    setPlayStatusText(null);
    setPendingPromo(null);
    setReplayVariation([]);
  }, []);

  const stepHistoricGame = (delta: -1 | 1) => {
    const nextIndex = (selectedGameIndex + delta + HISTORIC_GAMES.length) % HISTORIC_GAMES.length;
    resetForGame(HISTORIC_GAMES[nextIndex]);
  };

  // Autoplay interval in replay mode
  useEffect(() => {
    if (!autoplaying || mode !== 'replay') return;
    if (currentPly >= replayed.plies.length) {
      setAutoplaying(false);
      return;
    }
    const id = window.setTimeout(() => {
      const nextPly = currentPly + 1;
      const plyObj = replayed.plies[nextPly - 1];
      setCurrentPly(nextPly);
      if (plyObj) {
        if (inCheck(plyObj.positionAfter)) {
          playChessSound('check', soundEnabledRef.current);
        } else if (plyObj.move.isCapture) {
          playChessSound('capture', soundEnabledRef.current);
        } else {
          playChessSound('move', soundEnabledRef.current);
        }
      }
    }, 900);
    return () => window.clearTimeout(id);
  }, [autoplaying, mode, currentPly, replayed.plies]);

  const activeEntries = useMemo<MoveHistoryEntry[]>(() => {
    if (mode === 'play-from-here') {
      return playBranch.map((p) => ({
        ply: p.ply,
        san: p.san,
      }));
    }
    return replayed.plies.map((p) => ({
      ply: p.ply,
      san: p.san,
      hasNote: Boolean(p.note),
    }));
  }, [mode, playBranch, replayed.plies]);

  const activePly = mode === 'play-from-here' ? playViewPly : currentPly;
  const maxPly = activeEntries.length;

  const displayedPosition: Position = useMemo(() => {
    if (mode === 'replay' && replayVariation.length > 0) {
      return replayVariation[replayVariation.length - 1].positionAfter;
    }
    if (mode === 'play-from-here') {
      if (playViewPly === 0) return replayed.initialPosition;
      return playBranch[playViewPly - 1]?.positionAfter ?? replayed.initialPosition;
    }
    if (currentPly === 0) return replayed.initialPosition;
    return replayed.plies[currentPly - 1]?.positionAfter ?? replayed.initialPosition;
  }, [mode, replayVariation, playViewPly, playBranch, currentPly, replayed]);

  const displayedLastMove: Move | null = useMemo(() => {
    if (mode === 'replay' && replayVariation.length > 0) {
      return replayVariation[replayVariation.length - 1].move;
    }
    if (mode === 'play-from-here') {
      if (playViewPly === 0) return null;
      return playBranch[playViewPly - 1]?.move ?? null;
    }
    if (currentPly === 0) return null;
    return replayed.plies[currentPly - 1]?.move ?? null;
  }, [mode, replayVariation, playViewPly, playBranch, currentPly, replayed]);

  const boardArrows = useMemo<BoardArrow[]>(() => {
    if (mode === 'guess-master' && guessFeedback) {
      const arrows: BoardArrow[] = [];
      if (guessFeedback.triedMove) {
        arrows.push({
          from: guessFeedback.triedMove.from,
          to: guessFeedback.triedMove.to,
          kind: guessFeedback.tone === 'strong' ? 'gold' : 'blue',
        });
      }
      if (guessFeedback.refutationMove) {
        arrows.push({
          from: guessFeedback.refutationMove.from,
          to: guessFeedback.refutationMove.to,
          kind: 'threat',
        });
      }
      return arrows;
    }
    if (mode === 'replay' && displayedLastMove) {
      return [
        {
          from: displayedLastMove.from,
          to: displayedLastMove.to,
          kind: replayVariation.length > 0 ? 'blue' : 'gold',
        },
      ];
    }
    return [];
  }, [mode, guessFeedback, displayedLastMove, replayVariation.length]);

  const livePlayPosition: Position = useMemo(() => {
    if (playBranch.length === 0) return replayed.initialPosition;
    return playBranch[playBranch.length - 1].positionAfter;
  }, [playBranch, replayed.initialPosition]);

  const activeLegalMoves = useMemo(() => legalMoves(displayedPosition), [displayedPosition]);

  // Bot turn handler when playing out a historical position
  useEffect(() => {
    if (mode !== 'play-from-here') return;
    if (playStatusText) return;
    if (livePlayPosition.sideToMove === playSide) return;

    const st = gameStatus(livePlayPosition);
    if (st.kind !== 'Ongoing') return;

    const token = tokenRef.current;
    const plyNum = playBranch.length + 1;
    const moveSeed = (settings.gameSeed + plyNum * 29) >>> 0;
    const fen = toFen(livePlayPosition);
    const startedAt = performance.now();
    const controller = new AbortController();

    setBotThinking(true);

    void engineWorkerClient
      .requestBotMovePlanned(
        {
          fen,
          startFen: START_FEN,
          uciMoves: playBranch.map((p) => moveUci(p.move)),
          levelId: settings.defaultLevelId,
          planState: playPlanState,
          ply: plyNum,
          seed: moveSeed,
        },
        controller.signal
      )
      .then((planned) => {
        if (controller.signal.aborted || tokenRef.current !== token) return;
        if (!planned) {
          setBotThinking(false);
          return;
        }
        const waitMs = Math.max(0, 420 - (performance.now() - startedAt));
        botTimerRef.current = window.setTimeout(() => {
          if (controller.signal.aborted || tokenRef.current !== token) return;
          const mv = planned.decision.mv;
          const san = planned.decision.san;
          const nextPos = makeMove(livePlayPosition, mv);
          const nextArr: PlayFromHereEntry[] = [
            ...playBranch,
            { ply: plyNum, san, move: mv, positionAfter: nextPos },
          ];
          setPlayBranch(nextArr);
          setPlayViewPly(nextArr.length);
          setPlayPlanState(planned.planState);
          setBotThinking(false);
          const end = gameStatus(nextPos);
          if (end.kind === 'Checkmate') {
            setPlayStatusText(
              end.winner === playSide
                ? 'Checkmate — You won from the historic position.'
                : 'Checkmate — KingCraft defended and won.'
            );
            playChessSound('game-end', soundEnabledRef.current);
          } else if (end.kind === 'Draw') {
            setPlayStatusText(`Draw (${end.reason}).`);
            playChessSound('game-end', soundEnabledRef.current);
          } else {
            playChessSound(
              inCheck(nextPos) ? 'check' : mv.isCapture ? 'capture' : 'move',
              soundEnabledRef.current
            );
          }
        }, waitMs);
      });

    return () => {
      controller.abort();
      if (botTimerRef.current !== null) window.clearTimeout(botTimerRef.current);
    };
  }, [
    mode,
    playStatusText,
    livePlayPosition,
    playSide,
    playBranch,
    playPlanState,
    settings.defaultLevelId,
    settings.gameSeed,
  ]);

  const startPlayFromHere = (side: Color) => {
    if (botTimerRef.current !== null) window.clearTimeout(botTimerRef.current);
    guessAbortRef.current?.abort();
    tokenRef.current += 1;
    const prefix: PlayFromHereEntry[] = replayed.plies.slice(0, currentPly).map((p) => ({
      ply: p.ply,
      san: p.san,
      move: p.move,
      positionAfter: p.positionAfter,
    }));
    setAutoplaying(false);
    setMode('play-from-here');
    setPlaySide(side);
    setFlipped(side === 'b');
    setPlayBranch(prefix);
    setPlayViewPly(prefix.length);
    setPlayPlanState(emptyPlanState());
    setBotThinking(false);
    setSelectedSquare(null);
    setPendingPromo(null);
    setGuessFeedback(null);
    setGuessEvaluating(false);
    setReplayVariation([]);
    const pos =
      prefix.length > 0 ? prefix[prefix.length - 1].positionAfter : replayed.initialPosition;
    const st = gameStatus(pos);
    setPlayStatusText(
      st.kind === 'Ongoing'
        ? null
        : 'This ply is already a finished game state — step back to play from an earlier move.'
    );
  };

  const enterGuessMode = () => {
    guessAbortRef.current?.abort();
    setAutoplaying(false);
    setMode('guess-master');
    setFlipped(selectedGame.featuredSide === 'b');
    const targetPly =
      selectedGame.featuredSide === 'w'
        ? Math.max(0, selectedGame.criticalPly - 1)
        : Math.max(1, selectedGame.criticalPly - 1);
    setCurrentPly(
      targetPly % 2 === (selectedGame.featuredSide === 'w' ? 0 : 1)
        ? targetPly
        : Math.max(0, targetPly - 1)
    );
    setSelectedSquare(null);
    setReplayVariation([]);
    setGuessEvaluating(false);
    const masterName =
      selectedGame.featuredSide === 'w' ? selectedGame.white : selectedGame.black;
    setGuessFeedback({
      tone: 'neutral',
      message: `Find the move played by ${masterName}. Strong alternatives within 0.3 pawns also earn credit.`,
    });
  };

  const advanceGuessLine = useCallback(
    (fromPly: number) => {
      const nextPly = Math.min(replayed.plies.length, fromPly + 1);
      setCurrentPly(nextPly);
      setSelectedSquare(null);
      if (nextPly < replayed.plies.length) {
        const nextPos = replayed.plies[nextPly - 1].positionAfter;
        if (nextPos.sideToMove !== selectedGame.featuredSide) {
          window.setTimeout(() => {
            setCurrentPly((p) =>
              p === nextPly ? Math.min(replayed.plies.length, nextPly + 1) : p
            );
          }, 520);
        }
      }
    },
    [replayed.plies, selectedGame.featuredSide]
  );

  const commitInteractiveMove = (mv: Move) => {
    if (mode === 'guess-master') {
      const expected = replayed.plies[currentPly];
      if (!expected) return;
      const san = moveToSan(displayedPosition, mv);
      const matched = movesEqual(mv, expected.move);
      const masterName =
        selectedGame.featuredSide === 'w' ? selectedGame.white : selectedGame.black;

      setSelectedSquare(null);
      setPendingPromo(null);
      guessAbortRef.current?.abort();

      if (matched) {
        setGuessEvaluating(false);
        setGuessScore((s) => ({ correct: s.correct + 1, total: s.total + 1 }));
        playChessSound(mv.isCapture ? 'capture' : 'move', soundEnabledRef.current);
        setGuessFeedback({
          tone: 'exact',
          message: `Exact historical move: ${expected.san}!${expected.note ? ` ${expected.note}` : ''}`,
        });
        advanceGuessLine(currentPly);
        return;
      }

      // Engine-assisted grading for non-matching candidate moves (E2)
      const controller = new AbortController();
      guessAbortRef.current = controller;
      const plyAtGuess = currentPly;
      const posAfterUser = makeMove(displayedPosition, mv);
      const posAfterHist = expected.positionAfter;
      const baseSeed = (settings.gameSeed + plyAtGuess * 53) >>> 0;

      setGuessEvaluating(true);
      setGuessFeedback({
        tone: 'neutral',
        message: `Evaluating ${san} against ${masterName}’s ${expected.san}...`,
        triedMove: mv,
      });

      void (async () => {
        const [userEval, histEval] = await Promise.all([
          evaluateAfterMoveForMover(posAfterUser, baseSeed, controller.signal),
          evaluateAfterMoveForMover(posAfterHist, baseSeed + 1, controller.signal),
        ]);

        if (controller.signal.aborted) return;
        setGuessEvaluating(false);

        if (!userEval || !histEval) {
          setGuessScore((s) => ({ ...s, total: s.total + 1 }));
          setGuessFeedback({
            tone: 'inaccurate',
            message: `You tried ${san}, while ${masterName} played ${expected.san}. Try again or step forward.`,
            triedMove: mv,
          });
          return;
        }

        const deltaCp = histEval.scoreCp - userEval.scoreCp;

        if (deltaCp <= 30) {
          playChessSound(mv.isCapture ? 'capture' : 'move', soundEnabledRef.current);
          setGuessScore((s) => ({ correct: s.correct + 1, total: s.total + 1 }));
          setGuessFeedback({
            tone: 'strong',
            message: `Strong alternative (${formatScoreSigned(userEval.scoreCp)})! ${san} holds the advantage — historically, ${masterName} chose ${expected.san}.`,
            triedMove: mv,
            allowAdvance: true,
          });
        } else if (deltaCp > 100 && userEval.replyMove && userEval.replySan) {
          setGuessScore((s) => ({ ...s, total: s.total + 1 }));
          setGuessFeedback({
            tone: 'blunder',
            message: `${san} loses ${(deltaCp / 100).toFixed(1)} pawns — refuted by ${userEval.replySan} (red arrow). ${masterName} played ${expected.san}.`,
            triedMove: mv,
            refutationMove: userEval.replyMove,
          });
        } else {
          setGuessScore((s) => ({ ...s, total: s.total + 1 }));
          setGuessFeedback({
            tone: 'inaccurate',
            message: `${san} gives up ${(deltaCp / 100).toFixed(1)} pawns compared to ${masterName}’s ${expected.san}. Try another move or step forward.`,
            triedMove: mv,
          });
        }
      })();
      return;
    }

    if (mode === 'play-from-here') {
      const san = moveToSan(livePlayPosition, mv);
      const nextPos = makeMove(livePlayPosition, mv);
      const nextArr: PlayFromHereEntry[] = [
        ...playBranch,
        { ply: playBranch.length + 1, san, move: mv, positionAfter: nextPos },
      ];
      setPlayBranch(nextArr);
      setPlayViewPly(nextArr.length);
      setSelectedSquare(null);
      setPendingPromo(null);
      const end = gameStatus(nextPos);
      if (end.kind === 'Checkmate') {
        setPlayStatusText('Checkmate — You won from the historic position.');
        playChessSound('game-end', soundEnabledRef.current);
      } else if (end.kind === 'Draw') {
        setPlayStatusText(`Draw (${end.reason}).`);
        playChessSound('game-end', soundEnabledRef.current);
      } else {
        playChessSound(
          inCheck(nextPos) ? 'check' : mv.isCapture ? 'capture' : 'move',
          soundEnabledRef.current
        );
      }
      return;
    }

    if (mode === 'replay') {
      setAutoplaying(false);
      const san = moveToSan(displayedPosition, mv);
      const nextPos = makeMove(displayedPosition, mv);
      setReplayVariation((prev) => [...prev, { move: mv, san, positionAfter: nextPos }]);
      setSelectedSquare(null);
      setPendingPromo(null);
      playChessSound(
        inCheck(nextPos) ? 'check' : mv.isCastle ? 'castle' : mv.isCapture ? 'capture' : 'move',
        soundEnabledRef.current
      );
    }
  };

  const canInteractBoard =
    (mode === 'replay' && gameStatus(displayedPosition).kind === 'Ongoing') ||
    (mode === 'guess-master' &&
      !guessEvaluating &&
      currentPly < replayed.plies.length &&
      displayedPosition.sideToMove === selectedGame.featuredSide) ||
    (mode === 'play-from-here' &&
      !botThinking &&
      !playStatusText &&
      playViewPly === playBranch.length &&
      livePlayPosition.sideToMove === playSide);

  const handlePieceDrop = (from: number, to: number) => {
    if (!canInteractBoard || pendingPromo) return;
    const matching = activeLegalMoves.filter((m) => m.from === from && m.to === to);
    if (matching.length === 0) return;
    if (matching.some((m) => m.promotion)) {
      setPendingPromo({ from, to });
    } else {
      commitInteractiveMove(matching[0]);
    }
  };

  const handleSquareClick = (sq: number) => {
    if (!canInteractBoard || pendingPromo) return;
    if (selectedSquare !== null) {
      const matching = activeLegalMoves.filter((m) => m.from === selectedSquare && m.to === sq);
      if (matching.length > 0) {
        if (matching.some((m) => m.promotion)) {
          setPendingPromo({ from: selectedSquare, to: sq });
        } else {
          commitInteractiveMove(matching[0]);
        }
        return;
      }
    }
    const piece = displayedPosition.board[sq];
    if (piece && piece.color === displayedPosition.sideToMove) {
      setSelectedSquare(sq === selectedSquare ? null : sq);
    } else {
      setSelectedSquare(null);
    }
  };

  const handleSelectPly = (ply: number) => {
    guessAbortRef.current?.abort();
    setGuessEvaluating(false);
    setAutoplaying(false);
    setSelectedSquare(null);
    setPendingPromo(null);
    setReplayVariation([]);
    if (mode === 'play-from-here') {
      setPlayViewPly(ply);
    } else {
      setCurrentPly(ply);
      setGuessFeedback(null);
    }
  };

  const currentPlyEntry =
    mode !== 'play-from-here' && currentPly > 0 ? replayed.plies[currentPly - 1] : null;
  const currentHistoricNote = currentPlyEntry?.note ?? null;
  const currentPlyMoveLabel = currentPlyEntry
    ? `${Math.ceil(currentPly / 2)}.${currentPly % 2 === 1 ? ' ' : '.. '}${currentPlyEntry.san}`
    : 'Start';

  const activePgn = useMemo(() => {
    if (mode !== 'play-from-here') return formatHistoricPgn(selectedGame);
    const moves = playBranch
      .map((p, i) => (i % 2 === 0 ? `${Math.floor(i / 2) + 1}. ${p.san}` : p.san))
      .join(' ');
    return `[Event "KingCraft Historic Takeover — ${selectedGame.title}"]\n[Site "Local Device"]\n[White "${playSide === 'w' ? 'You' : `KingCraft (${getLevelConfig(settings.defaultLevelId).name})`}"]\n[Black "${playSide === 'b' ? 'You' : `KingCraft (${getLevelConfig(settings.defaultLevelId).name})`}"]\n\n${moves} *\n`;
  }, [mode, selectedGame, playBranch, playSide, settings.defaultLevelId]);

  const toggleAutoplay = () => {
    if (currentPly >= replayed.plies.length) setCurrentPly(0);
    setAutoplaying((a) => !a);
  };

  const feedbackBorderClass =
    guessFeedback?.tone === 'exact' || guessFeedback?.tone === 'strong'
      ? 'border-[#8BC38A]/70'
      : guessFeedback?.tone === 'blunder'
        ? 'border-[#E06C75]/70'
        : 'border-[#2B3B59]';

  return (
    <>
      <HistoricArchiveDrawer
        open={archiveOpen}
        games={HISTORIC_GAMES}
        selectedGameId={selectedGame.id}
        onSelectGame={resetForGame}
        onClose={() => setArchiveOpen(false)}
      />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_340px] gap-4 xl:gap-5 items-start">
        {/* MAIN COLUMN: Archive Trigger Header + Walnut Wood-Framed Board + Playback Bar */}
        <section
          aria-label="Historic board playback"
          className="flex flex-col items-center gap-3 min-w-0"
        >
          {/* Unified Responsive Game & Fly-Out Archive Header */}
          <div className="w-full max-w-[580px] bg-[#111B2E] border border-[#2B3B59] rounded-xl px-3.5 py-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setArchiveOpen(true)}
                  className="inline-flex items-center gap-2 h-8 px-3 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#EFC663] text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0"
                >
                  <BookOpen className="w-3.5 h-3.5 shrink-0" />
                  <span>Select Historical Game</span>
                  <span className="font-mono text-[11px] tabular-nums opacity-85">
                    {selectedGameIndex + 1}/{HISTORIC_GAMES.length}
                  </span>
                </button>

                <div className="inline-flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => stepHistoricGame(-1)}
                    title="Previous master game"
                    aria-label="Previous master game"
                    className="w-8 h-8 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#B4C0D4] hover:text-[#F2F5FA] hover:bg-[#1E2E4D] flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => stepHistoricGame(1)}
                    title="Next master game"
                    aria-label="Next master game"
                    className="w-8 h-8 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#B4C0D4] hover:text-[#F2F5FA] hover:bg-[#1E2E4D] flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setFlipped((f) => !f)}
                  title="Flip board"
                  aria-label="Flip board"
                  className="w-8 h-8 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#B4C0D4] hover:text-[#F2F5FA] hover:bg-[#1E2E4D] flex items-center justify-center transition-colors cursor-pointer"
                >
                  <ArrowUpDown className="w-4 h-4" />
                </button>
                {mode !== 'play-from-here' && (
                  <button
                    type="button"
                    onClick={() => {
                      guessAbortRef.current?.abort();
                      setGuessEvaluating(false);
                      setAutoplaying(false);
                      setCurrentPly(Math.max(0, selectedGame.criticalPly - 1));
                      setGuessFeedback(null);
                    }}
                    title="Jump to critical moment"
                    className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#E5B84B] hover:bg-[#1E2E4D] whitespace-nowrap transition-colors cursor-pointer"
                  >
                    <Compass className="w-3.5 h-3.5" />
                    Critical
                  </button>
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-[#2B3B59]/80 flex items-baseline justify-between gap-2 min-w-0">
              <div className="min-w-0">
                <h1 className="text-sm font-semibold text-[#F2F5FA] truncate">
                  {selectedGame.title}: {selectedGame.white} vs. {selectedGame.black}
                </h1>
                <p className="text-xs text-[#B4C0D4] truncate mt-0.5">
                  <span className="font-mono tabular-nums">{selectedGame.year}</span> ·{' '}
                  {selectedGame.location} · {selectedGame.opening} ·{' '}
                  <span className="font-mono tabular-nums">
                    {Math.ceil(selectedGame.moves.length / 2)} moves
                  </span>
                </p>
              </div>
              <span className="font-mono text-xs font-semibold tabular-nums text-[#E5B84B] shrink-0">
                {selectedGame.result}
              </span>
            </div>
          </div>

          {/* Non-destructive Replay Variation Banner */}
          {mode === 'replay' && replayVariation.length > 0 && (
            <div className="w-full max-w-[540px] px-3.5 py-2 bg-[#111B2E] border border-[#64A6FA]/70 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <GitBranch className="w-3.5 h-3.5 text-[#64A6FA] shrink-0" />
                <span className="font-semibold text-[#F2F5FA] whitespace-nowrap">
                  Exploring variation
                </span>
                <span className="font-mono text-[#B4C0D4] truncate">
                  {replayVariation.map((p) => p.san).join(' ')}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setReplayVariation((prev) => prev.slice(0, -1))}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] cursor-pointer"
                >
                  <Undo2 className="w-3 h-3" />
                  Undo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReplayVariation([]);
                    setSelectedSquare(null);
                  }}
                  className="font-semibold text-[#E5B84B] hover:underline whitespace-nowrap cursor-pointer"
                >
                  Return to score
                </button>
              </div>
            </div>
          )}

          {/* Walnut-Framed Chessboard */}
          <div className="w-full max-w-[540px] relative">
            <ChessBoard
              position={displayedPosition}
              legalMoves={canInteractBoard ? activeLegalMoves : []}
              selectedSquare={canInteractBoard ? selectedSquare : null}
              lastMove={displayedLastMove}
              arrows={boardArrows}
              flipped={flipped}
              onSquareClick={handleSquareClick}
              onPieceDrop={handlePieceDrop}
              interactive={canInteractBoard}
              maxWidthClass="max-w-[540px]"
            />

            {pendingPromo && (
              <PromotionModal
                color={displayedPosition.sideToMove}
                onSelect={(kind) => {
                  const mv = activeLegalMoves.find(
                    (m) =>
                      m.from === pendingPromo.from &&
                      m.to === pendingPromo.to &&
                      m.promotion === kind
                  );
                  if (mv) commitInteractiveMove(mv);
                }}
                onCancel={() => setPendingPromo(null)}
              />
            )}
          </div>

          {/* Mode Switcher & Playback Transport Bar */}
          <div className="w-full max-w-[580px] bg-[#111B2E] border border-[#2B3B59] rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            {/* Segmented Study Mode Switch */}
            <div
              role="group"
              aria-label="Study mode"
              className="inline-flex p-1 rounded-lg bg-[#080D18] border border-[#2B3B59] gap-1"
            >
              <button
                type="button"
                onClick={() => {
                  guessAbortRef.current?.abort();
                  setGuessEvaluating(false);
                  setMode('replay');
                  setSelectedSquare(null);
                  setGuessFeedback(null);
                }}
                className={`px-3 py-1 rounded text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  mode === 'replay'
                    ? 'bg-[#E5B84B] text-[#1E1404]'
                    : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                }`}
              >
                Step Through
              </button>
              <button
                type="button"
                onClick={enterGuessMode}
                className={`px-3 py-1 rounded text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  mode === 'guess-master'
                    ? 'bg-[#E5B84B] text-[#1E1404]'
                    : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                }`}
              >
                Guess Move
              </button>
            </div>

            {/* Playback Transport Buttons */}
            <div className="flex items-center justify-between sm:justify-end gap-1.5 flex-1 sm:flex-initial">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={activePly <= 0}
                  onClick={() => handleSelectPly(0)}
                  aria-label="First move"
                  className="w-8 h-8 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] disabled:opacity-35 flex items-center justify-center cursor-pointer"
                >
                  <ChevronsLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={activePly <= 0}
                  onClick={() => handleSelectPly(Math.max(0, activePly - 1))}
                  aria-label="Previous move"
                  className="w-8 h-8 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] disabled:opacity-35 flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                {mode === 'replay' && (
                  <button
                    type="button"
                    onClick={toggleAutoplay}
                    aria-label={autoplaying ? 'Pause replay' : 'Autoplay game'}
                    className={`w-8 h-8 rounded-lg border flex items-center justify-center cursor-pointer ${
                      autoplaying
                        ? 'bg-[#E5B84B] text-[#1E1404] border-[#9C6D16]'
                        : 'bg-[#17243D] text-[#E5B84B] border-[#2B3B59] hover:bg-[#1E2E4D]'
                    }`}
                  >
                    {autoplaying ? (
                      <Pause className="w-3.5 h-3.5" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>

              <span className="font-mono text-xs tabular-nums px-2 text-[#E5B84B] whitespace-nowrap">
                {currentPlyMoveLabel} · {activePly}/{maxPly}
              </span>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={activePly >= maxPly}
                  onClick={() => handleSelectPly(Math.min(maxPly, activePly + 1))}
                  aria-label="Next move"
                  className="w-8 h-8 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#E5B84B]/90 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={activePly >= maxPly}
                  onClick={() => handleSelectPly(maxPly)}
                  aria-label="Last move"
                  className="w-8 h-8 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] disabled:opacity-35 flex items-center justify-center cursor-pointer"
                >
                  <ChevronsRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Live Takeover Status Bar (when sparring from position) */}
          {mode === 'play-from-here' && (
            <div className="w-full max-w-[580px] p-3.5 bg-[#111B2E] border border-[#E5B84B]/60 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#F2F5FA]">
                {playStatusText ??
                  (botThinking
                    ? `KingCraft (${getLevelConfig(settings.defaultLevelId).name}) is thinking...`
                    : `Playing live as ${playSide === 'w' ? 'White' : 'Black'} vs. KingCraft (${getLevelConfig(settings.defaultLevelId).name}).`)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={playBranch.length === 0}
                  onClick={() => {
                    if (botTimerRef.current !== null) window.clearTimeout(botTimerRef.current);
                    tokenRef.current += 1;
                    let nextLen = Math.max(0, playBranch.length - 1);
                    while (nextLen > 0) {
                      if (playBranch[nextLen - 1].positionAfter.sideToMove === playSide) break;
                      nextLen--;
                    }
                    setPlayBranch(playBranch.slice(0, nextLen));
                    setPlayViewPly(nextLen);
                    setBotThinking(false);
                    setPlayStatusText(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded-lg hover:bg-[#1E2E4D] disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  Take Back
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (botTimerRef.current !== null) window.clearTimeout(botTimerRef.current);
                    tokenRef.current += 1;
                    setMode('replay');
                    setBotThinking(false);
                    setPlayStatusText(null);
                  }}
                  className="font-semibold text-[#E5B84B] hover:underline whitespace-nowrap cursor-pointer"
                >
                  Return to score
                </button>
              </div>
            </div>
          )}
        </section>

        {/* RIGHT COLUMN: Key Moment Callout, Spar From Position & Fixed Move History Sidebar */}
        <aside
          aria-label="Key moment analysis and move history"
          className="flex flex-col gap-3 min-w-0"
        >
          {/* Key Moment / Commentary / Engine-Graded Guess Feedback Card */}
          <div
            className={`bg-[#111B2E] border rounded-xl p-4 flex flex-col gap-2 transition-colors ${
              mode === 'guess-master' ? feedbackBorderClass : 'border-[#2B3B59]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E5B84B]">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                {mode === 'guess-master'
                  ? 'Guess Master’s Move'
                  : currentHistoricNote
                    ? `Key Moment · ${currentPlyMoveLabel}`
                    : selectedGame.title}
              </span>
              {mode === 'guess-master' && guessScore.total > 0 ? (
                <span className="font-mono text-xs tabular-nums text-[#8BC38A]">
                  {guessScore.correct}/{guessScore.total}
                </span>
              ) : (
                <span className="font-mono text-xs tabular-nums text-[#B4C0D4]">
                  {selectedGame.result}
                </span>
              )}
            </div>

            <p className="text-xs text-[#F2F5FA] leading-relaxed">
              {mode === 'guess-master'
                ? guessFeedback?.message ??
                  `Find the move played by ${
                    selectedGame.featuredSide === 'w' ? selectedGame.white : selectedGame.black
                  }.`
                : currentHistoricNote ?? selectedGame.summary}
            </p>

            {mode === 'guess-master' && guessFeedback?.allowAdvance && (
              <div className="pt-1 flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setGuessFeedback(null);
                    advanceGuessLine(currentPly);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#EFC663] text-xs font-semibold cursor-pointer transition-colors"
                >
                  Continue Master’s Line
                </button>
              </div>
            )}
          </div>

          {/* Spar From Position */}
          <div className="bg-[#111B2E] border border-[#2B3B59] rounded-xl p-4 flex flex-col gap-2">
            <h2 className="text-sm font-semibold text-[#F2F5FA]">Spar From Position</h2>
            {mode !== 'play-from-here' ? (
              <div className="grid grid-cols-2 lg:grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => startPlayFromHere('w')}
                  className="w-full py-2 px-3 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#E5B84B]/90 flex items-center justify-center gap-1.5 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
                >
                  <Swords className="w-3.5 h-3.5 shrink-0" />
                  Play White Here
                </button>
                <button
                  type="button"
                  onClick={() => startPlayFromHere('b')}
                  className="w-full py-2 px-3 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] flex items-center justify-center gap-1.5 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
                >
                  <Shield className="w-3.5 h-3.5 text-[#9BB4D8] shrink-0" />
                  Play Black Here
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => resetForGame(selectedGame)}
                className="w-full py-2 px-3 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] flex items-center justify-center gap-1.5 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#E5B84B]" />
                Restart Historic Game
              </button>
            )}
          </div>

          {/* Fixed Desktop Right-Hand Move History Sidebar / Sliding Panel on Mobile */}
          <MoveHistorySidebar
            title={mode === 'play-from-here' ? 'Live Takeover' : 'Move History'}
            subtitle={`${selectedGame.white} vs. ${selectedGame.black}`}
            entries={activeEntries}
            currentPly={activePly}
            onSelectPly={handleSelectPly}
            pgnText={activePgn}
            pgnFilename={`kingcraft-${selectedGame.id}.pgn`}
            mobileOpen={mobileHistoryOpen}
            onMobileClose={onCloseMobileHistory}
            autoplay={
              mode === 'replay'
                ? {
                    playing: autoplaying,
                    onToggle: toggleAutoplay,
                  }
                : undefined
            }
            footerSlot={
              <div className="text-[11px] text-[#B4C0D4]">
                Use ← / → arrow keys or click any move to step through the game.
              </div>
            }
          />
        </aside>
      </div>
    </>
  );
};
