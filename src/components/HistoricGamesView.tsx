import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, Compass, RotateCcw, Swords, Undo2 } from 'lucide-react';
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
import { ChessBoard } from './ChessBoard';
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
            end.winner === playSide ? 'Checkmate — You won from the historic position.' : 'Checkmate — KingCraft defended and won.'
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
    const pos = prefix.length > 0 ? prefix[prefix.length - 1].positionAfter : replayed.initialPosition;
    const st = gameStatus(pos);
    setPlayStatusText(
      st.kind === 'Ongoing' ? null : 'This ply is already a finished game state — step back to play from an earlier move.'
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
        setGuessFeedback(`Exact historical move: ${expected.san}!${expected.note ? ` ${expected.note}` : ''}`);
        const nextPly = currentPly + 1;
        setCurrentPly(nextPly);
        // Auto-step opponent's historical reply so player stays on the master's side
        if (nextPly < replayed.plies.length) {
          const nextPos = replayed.plies[nextPly - 1].positionAfter;
          if (nextPos.sideToMove !== selectedGame.featuredSide) {
            window.setTimeout(() => {
              setCurrentPly((p) => (p === nextPly ? Math.min(replayed.plies.length, nextPly + 1) : p));
            }, 520);
          }
        }
      } else {
        setGuessFeedback(
          `You tried ${san}, while ${selectedGame.featuredSide === 'w' ? selectedGame.white : selectedGame.black} played ${expected.san}. Try again or step forward.`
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

  const currentHistoricNote =
    mode !== 'play-from-here' && currentPly > 0 ? replayed.plies[currentPly - 1]?.note : null;

  const activePgn = useMemo(() => {
    if (mode !== 'play-from-here') return formatHistoricPgn(selectedGame);
    const moves = playBranch
      .map((p, i) => (i % 2 === 0 ? `${Math.floor(i / 2) + 1}. ${p.san}` : p.san))
      .join(' ');
    return `[Event "KingCraft Historic Takeover — ${selectedGame.title}"]\n[Site "Local Device"]\n[White "${playSide === 'w' ? 'You' : `KingCraft (${getLevelConfig(settings.defaultLevelId).name})`}"]\n[Black "${playSide === 'b' ? 'You' : `KingCraft (${getLevelConfig(settings.defaultLevelId).name})`}"]\n\n${moves} *\n`;
  }, [mode, selectedGame, playBranch, playSide, settings.defaultLevelId]);

  return (
    <div className="flex flex-col lg:flex-row gap-6 items-start">
      {/* Main left/center column: Historic catalog + Interactive Board */}
      <div className="flex-1 min-w-0 w-full space-y-5">
        {/* Finite Curated Historical Games Selector */}
        <section className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Classic Games Collection ({HISTORIC_GAMES.length} curated games)
            </h2>
            <span className="text-xs text-slate-500">
              1851–1956 · Verified FIDE-legal move scores
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
            {HISTORIC_GAMES.map((game) => {
              const active = game.id === selectedGame.id;
              return (
                <button
                  key={game.id}
                  type="button"
                  onClick={() => resetForGame(game)}
                  className={`text-left p-3 rounded-md border transition-colors cursor-pointer ${
                    active
                      ? 'border-[#14532D] bg-emerald-50/40'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {game.title}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
                      {game.year}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 truncate mt-0.5">
                    {game.white} vs. {game.black}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                    {game.result} · {Math.ceil(game.moves.length / 2)} moves
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Active Historical Board Workspace */}
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          {/* Selected game context & mode controls */}
          <div className="flex flex-wrap items-start justify-between gap-4 pb-3 border-b border-slate-200">
            <div className="space-y-1 max-w-2xl">
              <div className="text-xs text-slate-500">
                {selectedGame.year} · {selectedGame.location} · {selectedGame.opening} ·{' '}
                <span className="font-mono">{selectedGame.result}</span>
              </div>
              <h3 className="font-display text-lg font-bold text-slate-900">
                {selectedGame.title}: {selectedGame.white} vs. {selectedGame.black}
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">{selectedGame.summary}</p>
            </div>

            {/* Mode segmented switch */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md shrink-0">
              <button
                type="button"
                onClick={() => {
                  setMode('replay');
                  setSelectedSquare(null);
                  setGuessFeedback(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                  mode === 'replay'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Step Through
              </button>
              <button
                type="button"
                onClick={() => {
                  setAutoplaying(false);
                  setMode('guess-master');
                  setFlipped(selectedGame.featuredSide === 'b');
                  // Start on a ply where the featured master is to move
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
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                  mode === 'guess-master'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Guess Master’s Move
              </button>
            </div>
          </div>

          {/* Board centered cleanly with player labels */}
          <div className="max-w-[540px] mx-auto space-y-2">
            <div className="flex items-center justify-between text-xs px-1">
              <span className="font-semibold text-slate-900">
                {flipped ? selectedGame.white : selectedGame.black}
                {mode === 'play-from-here' && (
                  <span className="font-normal text-slate-500 ml-1.5">
                    ({(flipped ? 'w' : 'b') === playSide ? 'You' : `KingCraft · ${getLevelConfig(settings.defaultLevelId).name}`})
                  </span>
                )}
              </span>
              <span className="text-slate-500 font-mono tabular-nums">
                {mode === 'play-from-here' && botThinking ? 'KingCraft thinking...' : ''}
              </span>
            </div>

            <div className="relative">
              <ChessBoard
                position={displayedPosition}
                legalMoves={canInteractBoard ? activeLegalMoves : []}
                selectedSquare={canInteractBoard ? selectedSquare : null}
                lastMove={displayedLastMove}
                flipped={flipped}
                onSquareClick={handleSquareClick}
                interactive={canInteractBoard}
                maxWidthClass="max-w-[540px]"
              />

              {pendingPromo && (
                <div className="absolute inset-0 bg-slate-900/45 flex items-center justify-center p-4 rounded-md">
                  <div className="bg-white border border-slate-200 rounded-lg p-4 w-full max-w-[260px] space-y-3">
                    <div className="text-xs font-semibold text-slate-900 text-center">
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
                          className="py-2 text-xs font-semibold uppercase border border-slate-200 rounded hover:border-[#14532D] cursor-pointer"
                        >
                          {kind}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between text-xs px-1">
              <span className="font-semibold text-slate-900">
                {flipped ? selectedGame.black : selectedGame.white}
                {mode === 'play-from-here' && (
                  <span className="font-normal text-slate-500 ml-1.5">
                    ({(flipped ? 'b' : 'w') === playSide ? 'You' : `KingCraft · ${getLevelConfig(settings.defaultLevelId).name}`})
                  </span>
                )}
              </span>
              {mode === 'guess-master' && guessScore.total > 0 && (
                <span className="font-mono text-slate-600 tabular-nums">
                  Matched {guessScore.correct}/{guessScore.total}
                </span>
              )}
            </div>
          </div>

          {/* Commentary / Guess Feedback / Play-From-Here Banner */}
          {currentHistoricNote && mode === 'replay' && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-800 leading-relaxed">
              <span className="font-semibold text-[#14532D] mr-1.5">Key moment:</span>
              {currentHistoricNote}
            </div>
          )}

          {mode === 'guess-master' && guessFeedback && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-800 leading-relaxed">
              {guessFeedback}
            </div>
          )}

          {mode === 'play-from-here' && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-800">
                {playStatusText ??
                  `Playing live as ${playSide === 'w' ? 'White' : 'Black'} vs. KingCraft (${getLevelConfig(settings.defaultLevelId).name}) from ${selectedGame.title}.`}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (botTimerRef.current !== null) window.clearTimeout(botTimerRef.current);
                  tokenRef.current += 1;
                  setMode('replay');
                  setBotThinking(false);
                  setPlayStatusText(null);
                }}
                className="font-medium text-[#14532D] hover:underline whitespace-nowrap cursor-pointer"
              >
                Return to historical score
              </button>
            </div>
          )}

          {/* Action toolbar */}
          <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFlipped((f) => !f)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                Flip
              </button>

              {mode !== 'play-from-here' ? (
                <button
                  type="button"
                  onClick={() => {
                    setAutoplaying(false);
                    setCurrentPly(Math.max(0, selectedGame.criticalPly - 1));
                    setGuessFeedback(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                >
                  <Compass className="w-3.5 h-3.5" />
                  Jump to Critical Moment
                </button>
              ) : (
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  Take Back
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {mode !== 'play-from-here' ? (
                <>
                  <button
                    type="button"
                    onClick={() => startPlayFromHere('w')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] whitespace-nowrap cursor-pointer"
                  >
                    <Swords className="w-3.5 h-3.5" />
                    Play White From Here
                  </button>
                  <button
                    type="button"
                    onClick={() => startPlayFromHere('b')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                  >
                    Play Black From Here
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => resetForGame(selectedGame)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restart Historic Game
                </button>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Fixed right-hand Move History Sidebar on Desktop / Sliding Panel on Mobile */}
      <MoveHistorySidebar
        title={mode === 'play-from-here' ? 'Live Takeover Moves' : selectedGame.title}
        subtitle={`${selectedGame.white} vs. ${selectedGame.black} (${selectedGame.year})`}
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
                onToggle: () => {
                  if (currentPly >= replayed.plies.length) setCurrentPly(0);
                  setAutoplaying((a) => !a);
                },
              }
            : undefined
        }
        footerSlot={
          <div className="text-[11px] text-slate-500">
            Use arrow keys (← / →) or click any move to step through the game.
          </div>
        }
      />
    </div>
  );
};
