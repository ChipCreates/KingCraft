import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Compass,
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
  Position,
  toFen,
} from '../engine/core';
import {
  formatHistoricPgn,
  HISTORIC_GAMES,
  HistoricGame,
  replayHistoricGame,
} from '../engine/historicGames';
import { getLevelConfig } from '../engine/opponent';
import { choosePlannedMove, emptyPlanState, PlanState } from '../engine/plans';
import { useAppSettings } from '../engine/settings';
import { playChessSound } from '../engine/sound';
import type { WorkerRequest, WorkerResponse } from '../engine/engine.worker';
import { BoardArrow, ChessBoard } from './ChessBoard';
import { MoveHistoryEntry, MoveHistorySidebar } from './MoveHistorySidebar';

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

export const HistoricGamesView: React.FC<HistoricGamesViewProps> = ({
  mobileHistoryOpen,
  onCloseMobileHistory,
}) => {
  const { settings } = useAppSettings();
  const soundEnabledRef = useRef(settings.soundEnabled);
  soundEnabledRef.current = settings.soundEnabled;

  const [selectedGameId, setSelectedGameId] = useState<string>(HISTORIC_GAMES[0].id);
  const selectedGame: HistoricGame = useMemo(
    () => HISTORIC_GAMES.find((g) => g.id === selectedGameId) ?? HISTORIC_GAMES[0],
    [selectedGameId]
  );

  const replayed = useMemo(() => replayHistoricGame(selectedGame), [selectedGame]);

  const [mode, setMode] = useState<HistoricMode>('replay');
  const [currentPly, setCurrentPly] = useState<number>(0);
  const [flipped, setFlipped] = useState<boolean>(false);
  const [autoplaying, setAutoplaying] = useState<boolean>(false);

  // Guess-the-master interactive state
  const [selectedSquare, setSelectedSquare] = useState<number | null>(null);
  const [guessFeedback, setGuessFeedback] = useState<string | null>(null);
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

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef<number>(0);
  const tokenRef = useRef<number>(1);
  const botTimerRef = useRef<number | null>(null);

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
      if (botTimerRef.current !== null) window.clearTimeout(botTimerRef.current);
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  const resetForGame = useCallback((game: HistoricGame) => {
    if (botTimerRef.current !== null) window.clearTimeout(botTimerRef.current);
    tokenRef.current += 1;
    setSelectedGameId(game.id);
    setMode('replay');
    setCurrentPly(0);
    setFlipped(game.featuredSide === 'b');
    setAutoplaying(false);
    setSelectedSquare(null);
    setGuessFeedback(null);
    setGuessScore({ correct: 0, total: 0 });
    setPlayBranch([]);
    setPlayViewPly(0);
    setPlayPlanState(emptyPlanState());
    setBotThinking(false);
    setPlayStatusText(null);
    setPendingPromo(null);
  }, []);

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
    if (mode === 'play-from-here') {
      if (playViewPly === 0) return replayed.initialPosition;
      return playBranch[playViewPly - 1]?.positionAfter ?? replayed.initialPosition;
    }
    if (currentPly === 0) return replayed.initialPosition;
    return replayed.plies[currentPly - 1]?.positionAfter ?? replayed.initialPosition;
  }, [mode, playViewPly, playBranch, currentPly, replayed]);

  const displayedLastMove: Move | null = useMemo(() => {
    if (mode === 'play-from-here') {
      if (playViewPly === 0) return null;
      return playBranch[playViewPly - 1]?.move ?? null;
    }
    if (currentPly === 0) return null;
    return replayed.plies[currentPly - 1]?.move ?? null;
  }, [mode, playViewPly, playBranch, currentPly, replayed]);

  const boardArrows = useMemo<BoardArrow[]>(() => {
    if (mode === 'replay' && displayedLastMove) {
      return [{ from: displayedLastMove.from, to: displayedLastMove.to, kind: 'gold' }];
    }
    return [];
  }, [mode, displayedLastMove]);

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
    const reqId = ++reqIdRef.current;
    const moveSeed = (settings.gameSeed + plyNum * 29) >>> 0;
    const fen = toFen(livePlayPosition);
    const startedAt = performance.now();

    setBotThinking(true);

    const applyBotMove = (mv: Move, san: string, nextPlan: PlanState) => {
      if (tokenRef.current !== token || reqIdRef.current !== reqId) return;
      const waitMs = Math.max(0, 420 - (performance.now() - startedAt));
      botTimerRef.current = window.setTimeout(() => {
        if (tokenRef.current !== token) return;
        const nextPos = makeMove(livePlayPosition, mv);
        const nextArr: PlayFromHereEntry[] = [
          ...playBranch,
          { ply: plyNum, san, move: mv, positionAfter: nextPos },
        ];
        setPlayBranch(nextArr);
        setPlayViewPly(nextArr.length);
        setPlayPlanState(nextPlan);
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
    };

    const worker = workerRef.current;
    if (worker) {
      const onMsg = (ev: MessageEvent<WorkerResponse>) => {
        if (ev.data.id !== reqId || ev.data.type !== 'bot-move-planned') return;
        worker.removeEventListener('message', onMsg);
        if (ev.data.planned) {
          applyBotMove(
            ev.data.planned.decision.mv,
            ev.data.planned.decision.san,
            ev.data.planned.planState
          );
        } else {
          setBotThinking(false);
        }
      };
      worker.addEventListener('message', onMsg);
      const req: WorkerRequest = {
        id: reqId,
        type: 'bot-move-planned',
        fen,
        levelId: settings.defaultLevelId,
        planState: playPlanState,
        ply: plyNum,
        seed: moveSeed,
      };
      worker.postMessage(req);
      return () => {
        worker.removeEventListener('message', onMsg);
        if (botTimerRef.current !== null) window.clearTimeout(botTimerRef.current);
      };
    } else {
      const planned = choosePlannedMove(
        livePlayPosition,
        getLevelConfig(settings.defaultLevelId),
        playPlanState,
        plyNum,
        moveSeed
      );
      if (planned) {
        applyBotMove(planned.decision.mv, planned.decision.san, planned.planState);
      } else {
        setBotThinking(false);
      }
    }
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
    setGuessFeedback(
      `Find the winning move played by ${
        selectedGame.featuredSide === 'w' ? selectedGame.white : selectedGame.black
      }.`
    );
  };

  const commitInteractiveMove = (mv: Move) => {
    if (mode === 'guess-master') {
      const expected = replayed.plies[currentPly];
      if (!expected) return;
      const san = moveToSan(displayedPosition, mv);
      const matched = movesEqual(mv, expected.move);
      setSelectedSquare(null);
      setPendingPromo(null);
      setGuessScore((s) => ({
        correct: s.correct + (matched ? 1 : 0),
        total: s.total + 1,
      }));
      if (matched) {
        playChessSound(mv.isCapture ? 'capture' : 'move', soundEnabledRef.current);
        setGuessFeedback(
          `Exact historical move: ${expected.san}!${expected.note ? ` ${expected.note}` : ''}`
        );
        const nextPly = currentPly + 1;
        setCurrentPly(nextPly);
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
      } else {
        setGuessFeedback(
          `You tried ${san}, while ${
            selectedGame.featuredSide === 'w' ? selectedGame.white : selectedGame.black
          } played ${expected.san}. Try again or step forward.`
        );
      }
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
    }
  };

  const canInteractBoard =
    (mode === 'guess-master' &&
      currentPly < replayed.plies.length &&
      displayedPosition.sideToMove === selectedGame.featuredSide) ||
    (mode === 'play-from-here' &&
      !botThinking &&
      !playStatusText &&
      playViewPly === playBranch.length &&
      livePlayPosition.sideToMove === playSide);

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
    setAutoplaying(false);
    setSelectedSquare(null);
    setPendingPromo(null);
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

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)_300px] gap-4 items-start">
      {/* MOBILE: Compact Curated Games Horizontal Strip + Matchup/Mode Strip */}
      <div className="lg:hidden space-y-2.5">
        <div
          aria-label="Curated master games"
          className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1"
        >
          {HISTORIC_GAMES.map((game) => {
            const active = game.id === selectedGame.id;
            return (
              <button
                key={game.id}
                type="button"
                onClick={() => resetForGame(game)}
                className={`shrink-0 w-[132px] flex flex-col items-start p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#17243D] border-[#E5B84B]'
                    : 'bg-[#111B2E] border-[#2B3B59] hover:bg-[#17243D]'
                }`}
              >
                <span
                  className={`text-xs font-semibold leading-tight truncate w-full ${
                    active ? 'text-[#E5B84B]' : 'text-[#F2F5FA]'
                  }`}
                >
                  {game.title}
                </span>
                <span className="font-mono text-[11px] text-[#B4C0D4] tabular-nums truncate w-full mt-0.5">
                  {game.year} · {game.location.split(',')[0]}
                </span>
              </button>
            );
          })}
        </div>

        {/* Mobile Matchup & Study Mode Strip */}
        <div className="flex items-center justify-between gap-2 bg-[#111B2E] border border-[#2B3B59] rounded-xl px-3 py-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#F2F5FA] truncate">
              {selectedGame.white} vs. {selectedGame.black}
            </p>
            <p className="text-xs text-[#B4C0D4] truncate">
              {selectedGame.opening} · {Math.ceil(selectedGame.moves.length / 2)} Moves
            </p>
          </div>
          <div
            role="group"
            aria-label="Study mode"
            className="inline-flex rounded-lg bg-[#080D18] border border-[#2B3B59] p-0.5 shrink-0"
          >
            <button
              type="button"
              onClick={() => {
                setMode('replay');
                setSelectedSquare(null);
                setGuessFeedback(null);
              }}
              className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'replay'
                  ? 'bg-[#E5B84B] text-[#1E1404]'
                  : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
              }`}
            >
              Step
            </button>
            <button
              type="button"
              onClick={enterGuessMode}
              className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'guess-master'
                  ? 'bg-[#E5B84B] text-[#1E1404]'
                  : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
              }`}
            >
              Guess
            </button>
          </div>
        </div>
      </div>

      {/* DESKTOP LEFT COLUMN: Curated Master Archive (1851–1956) */}
      <aside
        aria-label="Curated historic games"
        className="hidden lg:flex bg-[#111B2E] border border-[#2B3B59] rounded-xl p-4 flex-col gap-2.5"
      >
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#2B3B59]">
          <h1 className="text-base font-semibold text-[#F2F5FA]">Master Archive</h1>
          <span className="font-mono text-xs tabular-nums text-[#B4C0D4]">1851–1956</span>
        </div>

        <div className="flex flex-col gap-1.5">
          {HISTORIC_GAMES.map((game) => {
            const active = game.id === selectedGame.id;
            return (
              <button
                key={game.id}
                type="button"
                onClick={() => resetForGame(game)}
                className={`w-full text-left p-2.5 rounded-lg border flex flex-col gap-0.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#17243D] border-[#E5B84B]'
                    : 'bg-[#080D18] border-[#2B3B59] hover:bg-[#17243D]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-xs font-semibold truncate ${
                      active ? 'text-[#E5B84B]' : 'text-[#F2F5FA]'
                    }`}
                  >
                    {game.title}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[#B4C0D4] shrink-0">
                    {game.year}
                  </span>
                </div>
                <span
                  className={`text-xs truncate ${
                    active ? 'text-[#F2F5FA]' : 'text-[#B4C0D4]'
                  }`}
                >
                  {game.white} vs. {game.black} · {game.result}
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* CENTER COLUMN: Walnut Wood-Framed Board + Mode Switcher & Playback Bar */}
      <section aria-label="Historic board playback" className="flex flex-col items-center gap-3 min-w-0">
        {/* Desktop Game Header Strip */}
        <div className="hidden lg:flex w-full max-w-[560px] items-center justify-between gap-3 bg-[#111B2E] border border-[#2B3B59] rounded-xl px-4 py-2.5">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#F2F5FA] truncate">
              {selectedGame.title}: {selectedGame.white} vs. {selectedGame.black}
            </h2>
            <p className="text-xs text-[#B4C0D4] truncate">
              {selectedGame.year} · {selectedGame.location} · {selectedGame.opening} ·{' '}
              <span className="font-mono text-[#E5B84B]">{selectedGame.result}</span>
            </p>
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

        {/* Walnut-Framed Chessboard */}
        <div className="w-full max-w-[520px] relative">
          <ChessBoard
            position={displayedPosition}
            legalMoves={canInteractBoard ? activeLegalMoves : []}
            selectedSquare={canInteractBoard ? selectedSquare : null}
            lastMove={displayedLastMove}
            arrows={boardArrows}
            flipped={flipped}
            onSquareClick={handleSquareClick}
            interactive={canInteractBoard}
            maxWidthClass="max-w-[520px]"
          />

          {pendingPromo && (
            <div className="absolute inset-0 bg-[#080D18]/80 flex items-center justify-center p-4 rounded-xl z-20">
              <div className="bg-[#111B2E] border border-[#E5B84B] rounded-xl p-4 w-full max-w-[260px] space-y-3">
                <div className="text-xs font-semibold text-[#F2F5FA] text-center">
                  Choose promotion piece
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {(['q', 'r', 'b', 'n'] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => {
                        const mv = activeLegalMoves.find(
                          (m) =>
                            m.from === pendingPromo.from &&
                            m.to === pendingPromo.to &&
                            m.promotion === kind
                        );
                        if (mv) commitInteractiveMove(mv);
                      }}
                      className="py-2 text-xs font-semibold uppercase bg-[#17243D] text-[#F2F5FA] border border-[#2B3B59] rounded-lg hover:border-[#E5B84B] hover:text-[#E5B84B] cursor-pointer"
                    >
                      {kind}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Mode Switcher & Playback Transport Bar */}
        <div className="w-full max-w-[560px] bg-[#111B2E] border border-[#2B3B59] rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          {/* Desktop segmented mode switch */}
          <div className="hidden lg:inline-flex p-1 rounded-lg bg-[#080D18] border border-[#2B3B59] gap-1">
            <button
              type="button"
              onClick={() => {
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

          {/* Playback transport buttons */}
          <div className="flex items-center justify-between lg:justify-end gap-1.5 w-full lg:w-auto">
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
                  {autoplaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                </button>
              )}
            </div>

            <span className="font-mono text-xs tabular-nums px-2 text-[#E5B84B] whitespace-nowrap">
              {currentPlyMoveLabel} · {activePly} / {maxPly}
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
          <div className="w-full max-w-[560px] p-3.5 bg-[#111B2E] border border-[#E5B84B]/60 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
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
      <aside aria-label="Key moment analysis and move history" className="flex flex-col gap-3 min-w-0">
        {/* Key Moment / Commentary / Guess Feedback Card */}
        <div className="bg-[#111B2E] border border-[#2B3B59] rounded-xl p-4 flex flex-col gap-2">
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
              ? guessFeedback ??
                `Find the move played by ${
                  selectedGame.featuredSide === 'w' ? selectedGame.white : selectedGame.black
                }.`
              : currentHistoricNote ?? selectedGame.summary}
          </p>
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
  );
};
