import React, { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  Copy,
  Flag,
  Handshake,
  Link2,
  PhoneOff,
  Radio,
  RefreshCw,
  Settings,
  Share2,
  Trash2,
  Undo2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  Color,
  gameStatus,
  legalMoves,
  makeMove,
  Move,
  moveUci,
  oppositeColor,
  START_FEN,
  startPosition,
} from '../engine/core';
import {
  buildRemoteLinkUrl,
  classifyIncomingRemoteUpdate,
  decodeRemoteLinkHash,
  deleteSavedRemoteGame,
  generateRemoteGameId,
  loadActiveRemoteGameId,
  loadSavedRemoteGames,
  REMOTE_LINK_PREFIX,
  REMOTE_RTC_PREFIX,
  RemoteGamePayload,
  SavedRemoteGame,
  saveRemoteGame,
  setActiveRemoteGameId,
  shareRemoteLink,
  validateAndReplayRemoteGame,
} from '../engine/remotePlay';
import { decodeRtcSignalHash, isValidIceServerUrl } from '../engine/remoteRtc';
import { useAppSettings } from '../engine/settings';
import { playChessSound } from '../engine/sound';
import { formatChessClock } from '../hooks/useChessGame';
import { BannerMessage, useRemoteRtcSession } from '../hooks/useRemoteRtcSession';
import { ChessBoard } from './ChessBoard';
import { PromotionChoice, PromotionModal } from './play/PromotionModal';

const ChessBoard3D = lazy(() =>
  import('./ChessBoard3D').then((m) => ({ default: m.ChessBoard3D }))
);

interface RemotePlayViewProps {
  onBackToLocal: (mode: 'bot' | 'otb' | 'clock') => void;
  onOpenSettings: () => void;
  incomingHash?: string | null;
  onIncomingHashConsumed?: () => void;
}

const LIVE_CLOCK_OPTIONS = [
  { id: 'none', label: 'No clock', initialMs: 0, incrementMs: 0 },
  { id: '5+3', label: '5 + 3', initialMs: 300_000, incrementMs: 3_000 },
  { id: '10+5', label: '10 + 5', initialMs: 600_000, incrementMs: 5_000 },
  { id: '15+10', label: '15 + 10', initialMs: 900_000, incrementMs: 10_000 },
] as const;

const LONG_URL_WARN_CHARS = 2000;

function clearLocationHash() {
  if (typeof window !== 'undefined' && window.location.hash) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }
}

interface RemoteLiveClockBarProps {
  initialMs: number;
  whiteClockMs: number;
  blackClockMs: number;
  activeSide: Color;
  running: boolean;
  isHost: boolean;
  onFlag: (loser: Color) => void;
  onSyncSend?: (w: number, b: number, active: Color) => void;
  onClockPersistRef: React.MutableRefObject<{ w: number; b: number }>;
}

/** Isolated memoized clock bar so 250ms ticks do not re-render the board tree. */
const RemoteLiveClockBar: React.FC<RemoteLiveClockBarProps> = memo(
  ({
    initialMs,
    whiteClockMs,
    blackClockMs,
    activeSide,
    running,
    isHost,
    onFlag,
    onSyncSend,
    onClockPersistRef,
  }) => {
    const [wMs, setWMs] = useState(whiteClockMs);
    const [bMs, setBMs] = useState(blackClockMs);

    useEffect(() => {
      setWMs(whiteClockMs);
      setBMs(blackClockMs);
      onClockPersistRef.current = { w: whiteClockMs, b: blackClockMs };
    }, [whiteClockMs, blackClockMs, onClockPersistRef]);

    useEffect(() => {
      if (!running) return;
      let last = performance.now();
      let ticks = 0;
      let flagged = false;

      const timer = window.setInterval(() => {
        if (flagged) return;
        const now = performance.now();
        const delta = Math.max(0, now - last);
        last = now;

        if (activeSide === 'w') {
          setWMs((prev) => {
            const next = Math.max(0, prev - delta);
            onClockPersistRef.current.w = next;
            if (next === 0 && !flagged) {
              flagged = true;
              onFlag('w');
            }
            ticks++;
            if (isHost && ticks % 20 === 0) {
              onSyncSend?.(next, onClockPersistRef.current.b, activeSide);
            }
            return next;
          });
        } else {
          setBMs((prev) => {
            const next = Math.max(0, prev - delta);
            onClockPersistRef.current.b = next;
            if (next === 0 && !flagged) {
              flagged = true;
              onFlag('b');
            }
            ticks++;
            if (isHost && ticks % 20 === 0) {
              onSyncSend?.(onClockPersistRef.current.w, next, activeSide);
            }
            return next;
          });
        }
      }, 250);

      return () => window.clearInterval(timer);
    }, [running, activeSide, isHost, onFlag, onSyncSend, onClockPersistRef]);

    return (
      <div className="w-full max-w-[560px] grid grid-cols-2 gap-2 font-mono text-sm">
        <div
          className={`px-3 py-1.5 rounded-lg border flex justify-between ${
            activeSide === 'w' && running
              ? 'bg-[#17243D] border-[#E5B84B] text-[#F2F5FA]'
              : 'bg-[#111B2E] border-[#2B3B59] text-[#B4C0D4]'
          }`}
        >
          <span>White</span>
          <span>{formatChessClock(wMs || initialMs, true)}</span>
        </div>
        <div
          className={`px-3 py-1.5 rounded-lg border flex justify-between ${
            activeSide === 'b' && running
              ? 'bg-[#17243D] border-[#E5B84B] text-[#F2F5FA]'
              : 'bg-[#111B2E] border-[#2B3B59] text-[#B4C0D4]'
          }`}
        >
          <span>Black</span>
          <span>{formatChessClock(bMs || initialMs, true)}</span>
        </div>
      </div>
    );
  }
);

export const RemotePlayView: React.FC<RemotePlayViewProps> = ({
  onBackToLocal,
  onOpenSettings,
  incomingHash,
  onIncomingHashConsumed,
}) => {
  const { settings } = useAppSettings();
  const [savedGamesMap, setSavedGamesMap] = useState<Record<string, SavedRemoteGame>>(() =>
    loadSavedRemoteGames()
  );
  const [activeGameId, setActiveGameIdState] = useState<string | null>(() => {
    const id = loadActiveRemoteGameId();
    const all = loadSavedRemoteGames();
    return id && all[id] ? id : null;
  });

  const activeGame = activeGameId ? savedGamesMap[activeGameId] ?? null : null;

  const [newGameColor, setNewGameColor] = useState<Color>('w');
  const [selectedRemoteMode, setSelectedRemoteMode] = useState<'link' | 'live'>('link');
  const [newGameClockId, setNewGameClockId] = useState<string>('none');
  const [flipped, setFlipped] = useState<boolean>(() =>
    activeGame ? activeGame.localColor === 'b' : false
  );
  const [selectedSquare, setSelectedSquare] = useState<number | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: number; to: number } | null>(null);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [shareSheet, setShareSheet] = useState<{
    title: string;
    url: string;
    note?: string;
  } | null>(null);
  const [copiedFlag, setCopiedFlag] = useState(false);
  const [pasteInput, setPasteInput] = useState('');
  const [pasteReplyInput, setPasteReplyInput] = useState('');

  const activeGameRef = useRef<SavedRemoteGame | null>(activeGame);
  activeGameRef.current = activeGame;
  const clockPersistRef = useRef<{ w: number; b: number }>({ w: 0, b: 0 });

  const refreshSaved = useCallback(() => {
    setSavedGamesMap(loadSavedRemoteGames());
  }, []);

  const persistAndSetActive = useCallback((game: SavedRemoteGame) => {
    const res = saveRemoteGame(game);
    if (!res.ok) {
      setBanner({ kind: 'error', text: res.error });
    }
    setSavedGamesMap((prev) => ({ ...prev, [game.gameId]: game }));
    setActiveGameIdState(game.gameId);
    setActiveRemoteGameId(game.gameId);
  }, []);

  const handleClockSync = useCallback((w: number, b: number) => {
    const game = activeGameRef.current;
    if (!game) return;
    clockPersistRef.current = { w, b };
    setSavedGamesMap((prev) => ({
      ...prev,
      [game.gameId]: { ...game, whiteClockMs: w, blackClockMs: b },
    }));
  }, []);

  const iceConfig = useMemo(
    () => ({
      stunUrl: settings.remoteStunUrl,
      turnUrl: settings.remoteTurnUrl,
      turnUsername: settings.remoteTurnUsername,
      turnCredential: settings.remoteTurnCredential,
    }),
    [
      settings.remoteStunUrl,
      settings.remoteTurnUrl,
      settings.remoteTurnUsername,
      settings.remoteTurnCredential,
    ]
  );

  const rtc = useRemoteRtcSession({
    activeGameRef,
    iceConfig,
    onSaveGame: persistAndSetActive,
    onSetFlipped: setFlipped,
    onBanner: setBanner,
    onSound: (kind) => playChessSound(kind, settings.soundEnabled),
    onClockSync: handleClockSync,
  });

  // Persist live clock snapshot when tab is hidden or unloaded
  useEffect(() => {
    const flushClock = () => {
      const game = activeGameRef.current;
      if (!game || game.mode !== 'live' || !game.clockInitialMs) return;
      saveRemoteGame({
        ...game,
        whiteClockMs: clockPersistRef.current.w || game.whiteClockMs,
        blackClockMs: clockPersistRef.current.b || game.blackClockMs,
      });
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') flushClock();
    };
    window.addEventListener('pagehide', flushClock);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('pagehide', flushClock);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const replayed = useMemo(() => {
    if (!activeGame) return null;
    const res = validateAndReplayRemoteGame({
      v: 1,
      id: activeGame.gameId,
      c: activeGame.localColor,
      fen: activeGame.startFen !== START_FEN ? activeGame.startFen : undefined,
      m: activeGame.uciMoves,
      resign: activeGame.resign,
      draw: activeGame.drawAgreed ? { by: activeGame.localColor, action: 'accept' } : undefined,
    });
    return res.ok ? res.game : null;
  }, [activeGame]);

  const currentPos = replayed?.finalPosition ?? startPosition();
  const lastMove =
    replayed && replayed.plies.length > 0
      ? replayed.plies[replayed.plies.length - 1].move
      : null;

  const statusInfo = useMemo(() => {
    if (!activeGame || !replayed) return { over: false, result: '*', label: '' };
    if (replayed.isGameOver) {
      return { over: true, result: replayed.result, label: replayed.termination };
    }
    return {
      over: false,
      result: '*',
      label:
        currentPos.sideToMove === activeGame.localColor
          ? 'Your turn'
          : "Opponent's turn",
    };
  }, [activeGame, replayed, currentPos.sideToMove]);

  const isLocalTurn = Boolean(
    activeGame && !statusInfo.over && currentPos.sideToMove === activeGame.localColor
  );
  const currentLegalMoves = useMemo(
    () => (isLocalTurn ? legalMoves(currentPos) : []),
    [isLocalTurn, currentPos]
  );

  const handleClockFlag = useCallback(
    (loser: Color) => {
      const game = activeGameRef.current;
      if (!game || statusInfo.over) return;
      const updated: SavedRemoteGame = {
        ...game,
        resign: loser,
        whiteClockMs: loser === 'w' ? 0 : clockPersistRef.current.w,
        blackClockMs: loser === 'b' ? 0 : clockPersistRef.current.b,
        lastUpdatedAt: new Date().toISOString(),
      };
      persistAndSetActive(updated);
      playChessSound('game-end', settings.soundEnabled);
      setBanner({
        kind: 'info',
        text: `Time out — ${loser === 'w' ? 'White' : 'Black'} flagged.`,
      });
    },
    [persistAndSetActive, settings.soundEnabled, statusInfo.over]
  );

  const emitLinkForGame = useCallback(
    async (
      game: SavedRemoteGame,
      extra?: Partial<RemoteGamePayload>,
      title = 'Share your move'
    ) => {
      const payload: RemoteGamePayload = {
        v: 1,
        id: game.gameId,
        c: game.localColor,
        fen: game.startFen !== START_FEN ? game.startFen : undefined,
        m: game.uciMoves,
        ...(game.resign ? { resign: game.resign } : {}),
        ...extra,
      };
      const url = buildRemoteLinkUrl(payload);
      setShareSheet({
        title,
        url,
        note: `Game ${game.gameId.slice(0, 6)} · ${game.uciMoves.length} plies`,
      });
      setCopiedFlag(false);
      const outcome = await shareRemoteLink({
        url,
        title: 'KingCraft Chess',
        text: `Your turn in KingCraft (${game.uciMoves.length} plies)`,
      });
      if (outcome === 'copied') setCopiedFlag(true);
    },
    []
  );

  // Incoming Phase 1 link handler (#kc=...)
  const processIncomingPhase1Link = useCallback(
    (hashOrUrl: string) => {
      const decoded = decodeRemoteLinkHash(hashOrUrl);
      if (!decoded.ok) {
        setBanner({ kind: 'error', text: decoded.error });
        return;
      }
      const replayedRes = validateAndReplayRemoteGame(decoded.payload);
      if (!replayedRes.ok) {
        setBanner({ kind: 'error', text: replayedRes.error });
        return;
      }
      const inc = replayedRes.game;
      const all = loadSavedRemoteGames();
      const existing = all[inc.payload.id] ?? null;
      const decision = classifyIncomingRemoteUpdate(existing, inc);

      if (decision.kind === 'ignore-old') {
        setBanner({ kind: 'info', text: decision.reason });
        if (existing) {
          setActiveGameIdState(existing.gameId);
          setActiveRemoteGameId(existing.gameId);
          setFlipped(existing.localColor === 'b');
        }
        return;
      }
      if (decision.kind === 'conflict') {
        setBanner({
          kind: 'warning',
          text: `Conflict detected: ${decision.reason} Your saved game was kept unchanged.`,
        });
        return;
      }

      const localColor: Color = existing
        ? existing.localColor
        : oppositeColor(inc.payload.c);

      let nextResign = inc.payload.resign ?? existing?.resign;
      let nextDrawAgreed = existing?.drawAgreed ?? false;
      let nextPendingDrawBy: Color | null = existing?.pendingDrawBy ?? null;
      let nextPendingTakeback: { by: Color; toPly: number } | null =
        existing?.pendingTakeback ?? null;
      let nextMoves = inc.payload.m;

      if (inc.payload.draw) {
        if (inc.payload.draw.action === 'offer') {
          nextPendingDrawBy = inc.payload.draw.by;
        } else if (inc.payload.draw.action === 'accept') {
          nextDrawAgreed = true;
          nextPendingDrawBy = null;
        } else if (inc.payload.draw.action === 'decline') {
          nextPendingDrawBy = null;
        }
      }
      if (inc.payload.takeback) {
        if (inc.payload.takeback.action === 'offer') {
          nextPendingTakeback = {
            by: inc.payload.takeback.by,
            toPly: inc.payload.takeback.toPly,
          };
        } else if (inc.payload.takeback.action === 'accept') {
          nextMoves = inc.payload.m.slice(0, inc.payload.takeback.toPly);
          nextPendingTakeback = null;
        } else if (inc.payload.takeback.action === 'decline') {
          nextPendingTakeback = null;
        }
      }

      const updated: SavedRemoteGame = {
        gameId: inc.payload.id,
        mode: 'link',
        localColor,
        startFen: inc.startFen,
        uciMoves: nextMoves,
        resign: nextResign,
        drawAgreed: nextDrawAgreed,
        pendingDrawBy: nextPendingDrawBy,
        pendingTakeback: nextPendingTakeback,
        lastUpdatedAt: new Date().toISOString(),
        clockInitialMs: null,
      };
      persistAndSetActive(updated);
      setFlipped(localColor === 'b');
      setSelectedSquare(null);
      setPendingPromo(null);
      setShareSheet(null);

      playChessSound('move', settings.soundEnabled);
      setBanner({
        kind: 'success',
        text:
          decision.kind === 'accept-new'
            ? `Joined game ${updated.gameId.slice(0, 6)} as ${localColor === 'w' ? 'White' : 'Black'}.`
            : decision.reason,
      });
    },
    [persistAndSetActive, settings.soundEnabled]
  );

  // Process incoming hash passed from PlayBoardView
  useEffect(() => {
    if (!incomingHash) return;
    if (incomingHash.startsWith(REMOTE_LINK_PREFIX)) {
      processIncomingPhase1Link(incomingHash);
      clearLocationHash();
      onIncomingHashConsumed?.();
    } else if (incomingHash.startsWith(REMOTE_RTC_PREFIX)) {
      const token = incomingHash.slice(REMOTE_RTC_PREFIX.length);
      clearLocationHash();
      onIncomingHashConsumed?.();
      void decodeRtcSignalHash(incomingHash).then((res) => {
        if (!res.ok) {
          setBanner({ kind: 'error', text: res.error });
          return;
        }
        if (res.envelope.kind === 'offer') {
          rtc.stageGuestOfferEnvelope(res.envelope);
        } else {
          void rtc.handleIncomingAnswerToken(token, res.envelope);
        }
      });
    }
  }, [
    incomingHash,
    onIncomingHashConsumed,
    processIncomingPhase1Link,
    rtc.stageGuestOfferEnvelope,
    rtc.handleIncomingAnswerToken,
  ]);

  const startNewLinkGame = useCallback(() => {
    rtc.closeRtc('idle');
    rtc.resetRtcUrls();
    const game: SavedRemoteGame = {
      gameId: generateRemoteGameId(),
      mode: 'link',
      localColor: newGameColor,
      startFen: START_FEN,
      uciMoves: [],
      lastUpdatedAt: new Date().toISOString(),
      clockInitialMs: null,
    };
    persistAndSetActive(game);
    setFlipped(newGameColor === 'b');
    setSelectedSquare(null);
    setPendingPromo(null);
    setBanner({
      kind: 'info',
      text:
        newGameColor === 'w'
          ? 'New link game started as White. Make your first move to generate the link!'
          : 'New link game created as Black. Share the invite link so White can make move 1.',
    });
    if (newGameColor === 'b') {
      void emitLinkForGame(game, undefined, 'Share game invite');
    }
  }, [emitLinkForGame, newGameColor, persistAndSetActive, rtc]);

  const handleHostLive = useCallback(
    (resumeGame?: SavedRemoteGame) => {
      const clockOpt =
        LIVE_CLOCK_OPTIONS.find((c) => c.id === newGameClockId) ?? LIVE_CLOCK_OPTIONS[0];
      void rtc.startHostLiveGame({
        hostColor: resumeGame?.localColor ?? newGameColor,
        clockInitialMs:
          resumeGame?.clockInitialMs ?? (clockOpt.initialMs > 0 ? clockOpt.initialMs : null),
        clockIncrementMs: resumeGame?.clockIncrementMs ?? clockOpt.incrementMs,
        resumeGame,
      });
    },
    [newGameClockId, newGameColor, rtc]
  );

  const commitLocalMove = useCallback(
    (mv: Move) => {
      if (!activeGame) return;
      const nextMoves = [...activeGame.uciMoves, moveUci(mv)];
      const nextPos = makeMove(currentPos, mv);
      let nextW = clockPersistRef.current.w || activeGame.whiteClockMs;
      let nextB = clockPersistRef.current.b || activeGame.blackClockMs;
      if (activeGame.mode === 'live' && activeGame.clockInitialMs && activeGame.clockIncrementMs) {
        if (currentPos.sideToMove === 'w' && nextW !== undefined) nextW += activeGame.clockIncrementMs;
        if (currentPos.sideToMove === 'b' && nextB !== undefined) nextB += activeGame.clockIncrementMs;
      }

      const updated: SavedRemoteGame = {
        ...activeGame,
        uciMoves: nextMoves,
        pendingDrawBy: null,
        pendingTakeback: null,
        lastUpdatedAt: new Date().toISOString(),
        whiteClockMs: nextW,
        blackClockMs: nextB,
      };
      persistAndSetActive(updated);
      setSelectedSquare(null);
      setPendingPromo(null);
      playChessSound(
        gameStatus(nextPos).kind !== 'Ongoing' ? 'game-end' : mv.isCapture ? 'capture' : 'move',
        settings.soundEnabled
      );

      if (updated.mode === 'live' && rtc.rtcStatus === 'connected') {
        rtc.sendRtcMessage({
          type: 'move',
          uci: moveUci(mv),
          ply: nextMoves.length,
          ...(rtc.rtcRole === 'host' ? { whiteClockMs: nextW, blackClockMs: nextB } : {}),
        });
      } else {
        void emitLinkForGame(updated, undefined, 'Share your move');
      }
    },
    [activeGame, currentPos, emitLinkForGame, persistAndSetActive, rtc, settings.soundEnabled]
  );

  const handleSquareClick = useCallback(
    (sq: number) => {
      if (!isLocalTurn || pendingPromo || !activeGame) return;
      if (selectedSquare !== null) {
        const matching = currentLegalMoves.filter(
          (m) => m.from === selectedSquare && m.to === sq
        );
        if (matching.length > 0) {
          if (matching.some((m) => m.promotion)) {
            setPendingPromo({ from: selectedSquare, to: sq });
          } else {
            commitLocalMove(matching[0]);
          }
          return;
        }
      }
      const p = currentPos.board[sq];
      if (p && p.color === activeGame.localColor) {
        setSelectedSquare(sq === selectedSquare ? null : sq);
      } else {
        setSelectedSquare(null);
      }
    },
    [activeGame, commitLocalMove, currentLegalMoves, currentPos.board, isLocalTurn, pendingPromo, selectedSquare]
  );

  const handlePieceDrop = useCallback(
    (from: number, to: number) => {
      if (!isLocalTurn || pendingPromo) return;
      const matching = currentLegalMoves.filter((m) => m.from === from && m.to === to);
      if (matching.length === 0) return;
      if (matching.some((m) => m.promotion)) {
        setPendingPromo({ from, to });
      } else {
        commitLocalMove(matching[0]);
      }
    },
    [commitLocalMove, currentLegalMoves, isLocalTurn, pendingPromo]
  );

  const handleChoosePromotion = useCallback(
    (promo: PromotionChoice) => {
      if (!pendingPromo) return;
      const mv = currentLegalMoves.find(
        (m) => m.from === pendingPromo.from && m.to === pendingPromo.to && m.promotion === promo
      );
      if (mv) commitLocalMove(mv);
    },
    [commitLocalMove, currentLegalMoves, pendingPromo]
  );

  const handleOfferDraw = useCallback(() => {
    if (!activeGame || statusInfo.over) return;
    const updated: SavedRemoteGame = {
      ...activeGame,
      pendingDrawBy: activeGame.localColor,
      lastUpdatedAt: new Date().toISOString(),
    };
    persistAndSetActive(updated);
    if (updated.mode === 'live' && rtc.rtcStatus === 'connected') {
      rtc.sendRtcMessage({ type: 'draw', by: updated.localColor, action: 'offer' });
      setBanner({ kind: 'info', text: 'Draw offer sent.' });
    } else {
      void emitLinkForGame(
        updated,
        { draw: { by: updated.localColor, action: 'offer' } },
        'Share draw offer'
      );
    }
  }, [activeGame, emitLinkForGame, persistAndSetActive, rtc, statusInfo.over]);

  const handleRespondDraw = useCallback(
    (action: 'accept' | 'decline') => {
      if (!activeGame) return;
      const updated: SavedRemoteGame = {
        ...activeGame,
        pendingDrawBy: null,
        drawAgreed: action === 'accept' ? true : activeGame.drawAgreed,
        lastUpdatedAt: new Date().toISOString(),
      };
      persistAndSetActive(updated);
      if (updated.mode === 'live' && rtc.rtcStatus === 'connected') {
        rtc.sendRtcMessage({ type: 'draw', by: updated.localColor, action });
      } else {
        void emitLinkForGame(
          updated,
          { draw: { by: updated.localColor, action } },
          action === 'accept' ? 'Share draw acceptance' : 'Share draw decline'
        );
      }
    },
    [activeGame, emitLinkForGame, persistAndSetActive, rtc]
  );

  const handleRequestTakeback = useCallback(() => {
    if (!activeGame || statusInfo.over || activeGame.uciMoves.length === 0) return;
    const toPly = Math.max(0, activeGame.uciMoves.length - 1);
    const updated: SavedRemoteGame = {
      ...activeGame,
      pendingTakeback: { by: activeGame.localColor, toPly },
      lastUpdatedAt: new Date().toISOString(),
    };
    persistAndSetActive(updated);
    if (updated.mode === 'live' && rtc.rtcStatus === 'connected') {
      rtc.sendRtcMessage({ type: 'takeback', by: updated.localColor, action: 'offer', toPly });
      setBanner({ kind: 'info', text: 'Takeback request sent.' });
    } else {
      void emitLinkForGame(
        updated,
        { takeback: { by: updated.localColor, action: 'offer', toPly } },
        'Share takeback request'
      );
    }
  }, [activeGame, emitLinkForGame, persistAndSetActive, rtc, statusInfo.over]);

  const handleRespondTakeback = useCallback(
    (action: 'accept' | 'decline') => {
      if (!activeGame || !activeGame.pendingTakeback) return;
      const toPly = activeGame.pendingTakeback.toPly;
      const updated: SavedRemoteGame = {
        ...activeGame,
        uciMoves: action === 'accept' ? activeGame.uciMoves.slice(0, toPly) : activeGame.uciMoves,
        pendingTakeback: null,
        lastUpdatedAt: new Date().toISOString(),
      };
      persistAndSetActive(updated);
      if (updated.mode === 'live' && rtc.rtcStatus === 'connected') {
        rtc.sendRtcMessage({ type: 'takeback', by: updated.localColor, action, toPly });
      } else {
        void emitLinkForGame(
          updated,
          { takeback: { by: updated.localColor, action, toPly } },
          action === 'accept' ? 'Share takeback acceptance' : 'Share takeback decline'
        );
      }
    },
    [activeGame, emitLinkForGame, persistAndSetActive, rtc]
  );

  const handleResign = useCallback(() => {
    if (!activeGame || statusInfo.over) return;
    const updated: SavedRemoteGame = {
      ...activeGame,
      resign: activeGame.localColor,
      lastUpdatedAt: new Date().toISOString(),
    };
    persistAndSetActive(updated);
    playChessSound('game-end', settings.soundEnabled);
    if (updated.mode === 'live' && rtc.rtcStatus === 'connected') {
      rtc.sendRtcMessage({ type: 'resign', by: updated.localColor });
    } else {
      void emitLinkForGame(updated, { resign: updated.localColor }, 'Share resignation');
    }
  }, [activeGame, emitLinkForGame, persistAndSetActive, rtc, settings.soundEnabled, statusInfo.over]);

  const handleSwitchToLinkMode = useCallback(() => {
    if (!activeGame) return;
    rtc.closeRtc('idle');
    rtc.resetRtcUrls();
    const updated: SavedRemoteGame = {
      ...activeGame,
      mode: 'link',
      clockInitialMs: null,
      lastUpdatedAt: new Date().toISOString(),
    };
    persistAndSetActive(updated);
    setBanner({
      kind: 'info',
      text: 'Switched this game to Play by Link. All moves are preserved.',
    });
    void emitLinkForGame(updated, undefined, 'Continue game by link');
  }, [activeGame, emitLinkForGame, persistAndSetActive, rtc]);

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFlag(true);
      window.setTimeout(() => setCopiedFlag(false), 1800);
    } catch {
      // Fallback: user can copy from input
    }
  };

  const savedList = useMemo(
    () =>
      (Object.values(savedGamesMap) as SavedRemoteGame[]).sort((a, b) =>
        b.lastUpdatedAt.localeCompare(a.lastUpdatedAt)
      ),
    [savedGamesMap]
  );

  const needsLiveRecovery = Boolean(
    activeGame &&
      activeGame.mode === 'live' &&
      !statusInfo.over &&
      (rtc.rtcStatus === 'idle' || rtc.rtcStatus === 'failed' || rtc.rtcStatus === 'closed')
  );

  const stunInvalid =
    Boolean(settings.remoteStunUrl.trim()) && !isValidIceServerUrl(settings.remoteStunUrl);
  const turnInvalid =
    Boolean(settings.remoteTurnUrl.trim()) && !isValidIceServerUrl(settings.remoteTurnUrl);

  return (
    <div className="flex flex-col gap-4 max-w-[960px] mx-auto w-full">
      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center p-1 bg-[#111B2E] border border-[#2B3B59] rounded-xl gap-1">
          <button
            type="button"
            onClick={() => onBackToLocal('bot')}
            className="px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold text-[#B4C0D4] hover:text-[#F2F5FA] cursor-pointer"
          >
            vs Computer
          </button>
          <button
            type="button"
            onClick={() => onBackToLocal('otb')}
            className="px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold text-[#B4C0D4] hover:text-[#F2F5FA] cursor-pointer"
          >
            2-Player OTB
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#E5B84B] text-[#1E1404] cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5" />
            Remote
          </button>
          <button
            type="button"
            onClick={() => onBackToLocal('clock')}
            className="px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold text-[#B4C0D4] hover:text-[#F2F5FA] cursor-pointer"
          >
            Clock
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] hover:border-[#E5B84B] cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5 text-[#E5B84B]" />
          Network Settings
        </button>
      </div>

      {/* Explicit Consent Prompt for Incoming Live Invite (#kcrtc=offer) */}
      {rtc.pendingGuestOffer && (
        <div className="p-4 rounded-xl bg-[#17243D] border border-[#8BC38A] space-y-2.5 text-xs">
          <div className="font-semibold text-[#F2F5FA] text-sm">
            Join live game #{rtc.pendingGuestOffer.gameId.slice(0, 6)}?
          </div>
          <p className="text-[#B4C0D4] leading-relaxed">
            No network request has been sent yet. Connecting will contact STUN{' '}
            <code className="text-[#F2F5FA]">{settings.remoteStunUrl || '(none)'}</code>
            {settings.remoteTurnUrl.trim() ? (
              <>
                {' '}
                and TURN <code className="text-[#F2F5FA]">{settings.remoteTurnUrl.trim()}</code>
              </>
            ) : null}
            , which will learn your IP address (not your moves).
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void rtc.acceptPendingGuestOffer()}
              className="px-3.5 py-2 rounded-lg bg-[#8BC38A] text-[#08120A] font-semibold cursor-pointer"
            >
              Join Live Game
            </button>
            <button
              type="button"
              onClick={rtc.declinePendingGuestOffer}
              className="px-3.5 py-2 rounded-lg bg-[#111B2E] border border-[#2B3B59] text-[#F2F5FA] font-semibold cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Status Banner */}
      {banner && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-start justify-between gap-2 ${
            banner.kind === 'error'
              ? 'bg-[#2C1414] border-[#BA1A1A] text-[#FFDAD6]'
              : banner.kind === 'warning'
                ? 'bg-[#2A220F] border-[#E5B84B] text-[#FFE8A3]'
                : banner.kind === 'success'
                  ? 'bg-[#122417] border-[#8BC38A]/60 text-[#D7F0D6]'
                  : 'bg-[#111B2E] border-[#2B3B59] text-[#F2F5FA]'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="opacity-70 hover:opacity-100 shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Content */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,560px)_minmax(260px,1fr)] gap-4 items-start justify-center">
        <div className="flex flex-col items-center gap-3 w-full">
          {activeGame && replayed ? (
            <>
              <div className="w-full max-w-[560px] flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#111B2E] border border-[#2B3B59] text-xs">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      activeGame.mode === 'live'
                        ? rtc.rtcStatus === 'connected'
                          ? 'bg-[#8BC38A]'
                          : rtc.rtcStatus === 'failed'
                            ? 'bg-[#BA1A1A]'
                            : 'bg-[#E5B84B]'
                        : 'bg-[#64A6FA]'
                    }`}
                  />
                  <span className="font-semibold text-[#F2F5FA]">
                    {activeGame.mode === 'live'
                      ? `Live (${rtc.rtcStatus === 'connected' ? 'Connected' : rtc.rtcStatus})`
                      : 'Play by Link'}
                  </span>
                  <span className="font-mono text-[#B4C0D4]">
                    #{activeGame.gameId.slice(0, 6)}
                  </span>
                </div>
                <span className="font-semibold text-[#E5B84B]">{statusInfo.label}</span>
              </div>

              {activeGame.mode === 'live' && activeGame.clockInitialMs ? (
                <RemoteLiveClockBar
                  initialMs={activeGame.clockInitialMs}
                  whiteClockMs={activeGame.whiteClockMs ?? activeGame.clockInitialMs}
                  blackClockMs={activeGame.blackClockMs ?? activeGame.clockInitialMs}
                  activeSide={currentPos.sideToMove}
                  running={
                    rtc.rtcStatus === 'connected' &&
                    !statusInfo.over &&
                    activeGame.uciMoves.length > 0
                  }
                  isHost={rtc.rtcRole === 'host'}
                  onFlag={handleClockFlag}
                  onClockPersistRef={clockPersistRef}
                  onSyncSend={(w, b, active) =>
                    rtc.sendRtcMessage({
                      type: 'clock-sync',
                      whiteClockMs: w,
                      blackClockMs: b,
                      active,
                    })
                  }
                />
              ) : null}

              {activeGame.pendingDrawBy &&
                activeGame.pendingDrawBy !== activeGame.localColor &&
                !statusInfo.over && (
                  <div className="w-full max-w-[560px] p-3 rounded-xl bg-[#17243D] border border-[#E5B84B] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-[#F2F5FA] font-semibold">Opponent offered a draw.</span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleRespondDraw('accept')}
                        className="px-3 py-1.5 rounded-lg bg-[#E5B84B] text-[#1E1404] font-semibold cursor-pointer"
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRespondDraw('decline')}
                        className="px-3 py-1.5 rounded-lg bg-[#111B2E] border border-[#2B3B59] text-[#F2F5FA] font-semibold cursor-pointer"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                )}

              {activeGame.pendingTakeback &&
                activeGame.pendingTakeback.by !== activeGame.localColor &&
                !statusInfo.over && (
                  <div className="w-full max-w-[560px] p-3 rounded-xl bg-[#17243D] border border-[#64A6FA] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-[#F2F5FA] font-semibold">
                      Opponent requested a takeback to ply {activeGame.pendingTakeback.toPly}.
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleRespondTakeback('accept')}
                        className="px-3 py-1.5 rounded-lg bg-[#64A6FA] text-[#080D18] font-semibold cursor-pointer"
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRespondTakeback('decline')}
                        className="px-3 py-1.5 rounded-lg bg-[#111B2E] border border-[#2B3B59] text-[#F2F5FA] font-semibold cursor-pointer"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                )}

              <div className="relative w-full flex justify-center">
                {settings.boardView === '3d' ? (
                  <Suspense
                    fallback={
                      <div className="w-full max-w-[560px] aspect-square rounded-xl bg-[#111B2E] border border-[#2B3B59] flex items-center justify-center text-xs font-semibold text-[#E5B84B]">
                        Loading 3D board...
                      </div>
                    }
                  >
                    <ChessBoard3D
                      position={currentPos}
                      legalMoves={currentLegalMoves}
                      selectedSquare={selectedSquare}
                      lastMove={lastMove}
                      flipped={flipped}
                      onSquareClick={handleSquareClick}
                      interactive={isLocalTurn}
                      maxWidthClass="max-w-[560px]"
                    />
                  </Suspense>
                ) : (
                  <ChessBoard
                    position={currentPos}
                    legalMoves={currentLegalMoves}
                    selectedSquare={selectedSquare}
                    lastMove={lastMove}
                    flipped={flipped}
                    onSquareClick={handleSquareClick}
                    onPieceDrop={handlePieceDrop}
                    interactive={isLocalTurn}
                    maxWidthClass="max-w-[560px]"
                  />
                )}
                {pendingPromo && (
                  <PromotionModal
                    color={currentPos.sideToMove}
                    onSelect={handleChoosePromotion}
                    onCancel={() => setPendingPromo(null)}
                  />
                )}
              </div>

              <p className="text-[11px] text-[#B4C0D4] text-center">
                Hints, evaluation, and engine analysis are disabled during remote games.
              </p>

              {shareSheet && (
                <div className="w-full max-w-[560px] p-4 rounded-xl bg-[#111B2E] border border-[#E5B84B] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#F2F5FA]">{shareSheet.title}</span>
                    {shareSheet.note && (
                      <span className="text-[11px] font-mono text-[#E5B84B]">{shareSheet.note}</span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      readOnly
                      value={shareSheet.url}
                      aria-label="Remote game link"
                      className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-[#080D18] border border-[#2B3B59] rounded-lg text-[#F2F5FA]"
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <button
                      type="button"
                      onClick={() => void copyText(shareSheet.url)}
                      className="px-3 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedFlag ? (
                        <Check className="w-3.5 h-3.5 text-[#8BC38A]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedFlag ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void shareRemoteLink({
                          url: shareSheet.url,
                          title: 'KingCraft Chess',
                          text: shareSheet.note ?? 'KingCraft remote game link',
                        })
                      }
                      className="px-3 py-2 rounded-lg bg-[#E5B84B] text-[#1E1404] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      Share
                    </button>
                  </div>
                  {shareSheet.url.length > LONG_URL_WARN_CHARS && (
                    <p className="text-[11px] text-[#FFE8A3]">
                      Note: This link is {shareSheet.url.length} characters long. Some SMS apps may
                      truncate long links — prefer copying in full or using a messenger app.
                    </p>
                  )}
                </div>
              )}

              {needsLiveRecovery && (
                <div className="w-full max-w-[560px] p-4 rounded-xl bg-[#2A220F] border border-[#E5B84B] space-y-2.5 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-[#FFE8A3]">
                    <WifiOff className="w-4 h-4" />
                    {rtc.rtcStatus === 'idle'
                      ? 'Live session paused after reload'
                      : 'Live connection dropped or blocked'}
                  </div>
                  <p className="text-[#F2F5FA]/90">
                    All moves are saved on this device. Reconnect with new invite/reply links or
                    continue this exact game by link.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleSwitchToLinkMode}
                      className="px-3 py-2 rounded-lg bg-[#E5B84B] text-[#1E1404] font-semibold cursor-pointer"
                    >
                      Continue by link
                    </button>
                    <button
                      type="button"
                      onClick={() => handleHostLive(activeGame)}
                      className="px-3 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Reconnect live
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="w-full max-w-[560px] p-6 rounded-xl bg-[#111B2E] border border-[#2B3B59] space-y-4">
              <div>
                <h1 className="text-lg font-semibold text-[#F2F5FA]">Remote Play</h1>
                <p className="text-xs text-[#B4C0D4] mt-1 leading-relaxed">
                  Play a friend anywhere with no accounts and no KingCraft server. Game data stays
                  after the <code className="text-[#E5B84B]">#</code> in the link, so it is never
                  sent to the web host.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <button
                  type="button"
                  aria-pressed={selectedRemoteMode === 'link'}
                  onClick={() => setSelectedRemoteMode('link')}
                  className={`p-3.5 rounded-lg border text-left space-y-1 transition-colors cursor-pointer ${
                    selectedRemoteMode === 'link'
                      ? 'bg-[#17243D] border-[#E5B84B] ring-1 ring-[#E5B84B]'
                      : 'bg-[#080D18] border-[#2B3B59] hover:border-[#E5B84B]/60'
                  }`}
                >
                  <div className="font-semibold text-[#E5B84B] flex items-center gap-1.5">
                    <Link2 className="w-4 h-4" /> Play by Link — Most private
                  </div>
                  <p className="text-[#B4C0D4] leading-snug">
                    Send each turn by text or messenger. Zero direct connections or IP sharing. No
                    clock.
                  </p>
                </button>
                <button
                  type="button"
                  aria-pressed={selectedRemoteMode === 'live'}
                  onClick={() => setSelectedRemoteMode('live')}
                  className={`p-3.5 rounded-lg border text-left space-y-1 transition-colors cursor-pointer ${
                    selectedRemoteMode === 'live'
                      ? 'bg-[#17243D] border-[#8BC38A] ring-1 ring-[#8BC38A]'
                      : 'bg-[#080D18] border-[#2B3B59] hover:border-[#8BC38A]/60'
                  }`}
                >
                  <div className="font-semibold text-[#8BC38A] flex items-center gap-1.5">
                    <Wifi className="w-4 h-4" /> Live WebRTC — Real-time
                  </div>
                  <p className="text-[#B4C0D4] leading-snug">
                    Direct browser-to-browser play using invite &amp; reply links. Supports a live
                    clock.
                  </p>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Panel */}
        <div className="flex flex-col gap-3 w-full">
          <div className="p-4 rounded-xl bg-[#111B2E] border border-[#2B3B59] space-y-3">
            <h2 className="text-sm font-semibold text-[#F2F5FA]">Start Remote Game</h2>

            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#080D18] border border-[#2B3B59] rounded-lg">
              <button
                type="button"
                aria-pressed={selectedRemoteMode === 'link'}
                onClick={() => setSelectedRemoteMode('link')}
                className={`py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  selectedRemoteMode === 'link'
                    ? 'bg-[#E5B84B] text-[#1E1404]'
                    : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                }`}
              >
                Play by Link
              </button>
              <button
                type="button"
                aria-pressed={selectedRemoteMode === 'live'}
                onClick={() => setSelectedRemoteMode('live')}
                className={`py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  selectedRemoteMode === 'live'
                    ? 'bg-[#8BC38A] text-[#08120A]'
                    : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                }`}
              >
                Live WebRTC
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(['w', 'b'] as Color[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewGameColor(c)}
                  className={`py-2 rounded-lg text-xs font-semibold border cursor-pointer ${
                    newGameColor === c
                      ? 'bg-[#E5B84B] text-[#1E1404] border-[#9C6D16]'
                      : 'bg-[#17243D] text-[#F2F5FA] border-[#2B3B59]'
                  }`}
                >
                  Play as {c === 'w' ? 'White' : 'Black'}
                </button>
              ))}
            </div>

            {selectedRemoteMode === 'link' ? (
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={startNewLinkGame}
                  className="w-full py-2.5 px-3 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#EFC663] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Link2 className="w-4 h-4" />
                  New Play-by-Link Game
                </button>
                <div className="p-2.5 rounded-lg bg-[#080D18] border border-[#2B3B59] text-[11px] text-[#B4C0D4] space-y-1.5 leading-snug">
                  <div className="font-semibold text-[#E5B84B]">Privacy &amp; risks (Play by Link)</div>
                  <ul className="list-disc pl-4 space-y-1">
                    <li>
                      <strong className="text-[#F2F5FA]">Zero direct traffic:</strong> No server or
                      peer ever learns your IP address. Move data sits after <code className="text-[#F2F5FA]">#</code> so it is never sent to the web host.
                    </li>
                    <li>
                      <strong className="text-[#F2F5FA]">Messenger handling:</strong> Text/chat apps
                      may sync, log, or preview links you send, and SMS may truncate very long links.
                    </li>
                    <li>
                      <strong className="text-[#F2F5FA]">Friendly games only:</strong> Illegal moves
                      are rejected, but a player can still use an outside engine or edit a link.
                    </li>
                  </ul>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-[11px] text-[#B4C0D4]">
                  <span>Live clock (host reference)</span>
                  <select
                    value={newGameClockId}
                    onChange={(e) => setNewGameClockId(e.target.value)}
                    className="bg-[#080D18] border border-[#2B3B59] rounded px-2 py-0.5 text-[#F2F5FA] font-mono"
                  >
                    {LIVE_CLOCK_OPTIONS.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => handleHostLive()}
                  disabled={rtc.rtcStatus === 'gathering-offer' || stunInvalid || turnInvalid}
                  className="w-full py-2.5 px-3 rounded-lg bg-[#8BC38A] text-[#08120A] border border-[#5B8E5B] hover:bg-[#9CCF9B] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Radio className="w-4 h-4" />
                  {rtc.rtcStatus === 'gathering-offer'
                    ? 'Gathering ICE candidates...'
                    : 'Host Live Game'}
                </button>
                <div className="p-2.5 rounded-lg bg-[#080D18] border border-[#2B3B59] text-[11px] text-[#B4C0D4] space-y-1.5 leading-snug">
                  <div className="font-semibold text-[#8BC38A]">Privacy &amp; risks (Live WebRTC)</div>
                  <ul className="list-disc pl-4 space-y-1">
                    <li>
                      <strong className="text-[#F2F5FA]">IP address exposure:</strong> Both the STUN
                      server (<code className="text-[#F2F5FA]">{settings.remoteStunUrl || 'none'}</code>)
                      {settings.remoteTurnUrl.trim() ? (
                        <>
                          , your TURN relay (<code className="text-[#F2F5FA]">{settings.remoteTurnUrl.trim()}</code>)
                        </>
                      ) : null}
                      , and your opponent&apos;s browser learn your IP address — never your moves.
                    </li>
                    <li>
                      <strong className="text-[#F2F5FA]">Invite link access:</strong> Anyone who
                      gets your invite link can answer it. Only share it with someone you trust, and
                      tap <strong className="text-[#F2F5FA]">End Call</strong> if anything looks unexpected.
                    </li>
                    <li>
                      <strong className="text-[#F2F5FA]">Network limits:</strong> Strict firewalls
                      may block direct connections without your own TURN relay. You can switch to{' '}
                      <strong className="text-[#F2F5FA]">Play by Link</strong> anytime.
                    </li>
                    <li>
                      <strong className="text-[#F2F5FA]">Friendly games only:</strong> Illegal moves
                      are rejected, but a player can still consult an outside engine.
                    </li>
                  </ul>
                </div>
                {(stunInvalid || turnInvalid) && (
                  <p className="text-[11px] text-[#FFB4AB]">
                    Invalid STUN/TURN URL scheme in Network Settings.
                  </p>
                )}
              </div>
            )}
          </div>

          {(rtc.rtcOfferUrl || rtc.rtcAnswerUrl || rtc.rtcStatus === 'waiting-reply') && (
            <div className="p-4 rounded-xl bg-[#111B2E] border border-[#8BC38A]/60 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#F2F5FA]">Live Signaling</span>
                <button
                  type="button"
                  onClick={() => {
                    rtc.closeRtc('closed');
                    rtc.resetRtcUrls();
                  }}
                  className="text-[#FFB4AB] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <PhoneOff className="w-3.5 h-3.5" />
                  End
                </button>
              </div>

              {rtc.rtcOfferUrl && (
                <div className="space-y-1.5">
                  <span className="text-[#B4C0D4] block">1. Send this invite link:</span>
                  <div className="flex gap-1.5">
                    <input
                      readOnly
                      value={rtc.rtcOfferUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 min-w-0 px-2 py-1.5 bg-[#080D18] border border-[#2B3B59] rounded font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void shareRemoteLink({
                          url: rtc.rtcOfferUrl!,
                          title: 'KingCraft Live Invite',
                          text: 'Join my live KingCraft chess game',
                        })
                      }
                      className="px-2.5 py-1.5 rounded bg-[#E5B84B] text-[#1E1404] font-semibold cursor-pointer"
                    >
                      Share
                    </button>
                  </div>
                </div>
              )}

              {rtc.rtcRole === 'host' && (
                <div className="space-y-1.5 pt-1">
                  <span className="text-[#B4C0D4] block">
                    2. Paste reply link (if opened in another browser/app):
                  </span>
                  <div className="flex gap-1.5">
                    <input
                      value={pasteReplyInput}
                      onChange={(e) => setPasteReplyInput(e.target.value)}
                      placeholder="Paste #kcrtc=answer... link"
                      className="flex-1 min-w-0 px-2 py-1.5 bg-[#080D18] border border-[#2B3B59] rounded font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void decodeRtcSignalHash(pasteReplyInput).then((res) => {
                          if (!res.ok) setBanner({ kind: 'error', text: res.error });
                          else {
                            setPasteReplyInput('');
                            void rtc.applyHostAnswerEnvelope(res.envelope);
                          }
                        });
                      }}
                      className="px-2.5 py-1.5 rounded bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] font-semibold cursor-pointer"
                    >
                      Connect
                    </button>
                  </div>
                </div>
              )}

              {rtc.rtcAnswerUrl && (
                <div className="space-y-1.5">
                  <span className="text-[#B4C0D4] block">
                    {rtc.rtcBroadcastSent
                      ? 'Reply sent to host tab! Or share it back:'
                      : 'Send this reply link back to the host:'}
                  </span>
                  <div className="flex gap-1.5">
                    <input
                      readOnly
                      value={rtc.rtcAnswerUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 min-w-0 px-2 py-1.5 bg-[#080D18] border border-[#2B3B59] rounded font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void shareRemoteLink({
                          url: rtc.rtcAnswerUrl!,
                          title: 'KingCraft Live Reply',
                          text: 'My reply link for our live KingCraft game',
                        })
                      }
                      className="px-2.5 py-1.5 rounded bg-[#E5B84B] text-[#1E1404] font-semibold cursor-pointer"
                    >
                      Share
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeGame && (
            <div className="p-4 rounded-xl bg-[#111B2E] border border-[#2B3B59] space-y-2">
              <h2 className="text-sm font-semibold text-[#F2F5FA]">Game Actions</h2>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void emitLinkForGame(activeGame, undefined, 'Current game link')}
                  className="py-2 px-2.5 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5 text-[#E5B84B]" />
                  Share Link
                </button>
                <button
                  type="button"
                  onClick={() => setFlipped((f) => !f)}
                  className="py-2 px-2.5 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                  Flip Board
                </button>
                <button
                  type="button"
                  disabled={statusInfo.over || activeGame.uciMoves.length === 0}
                  onClick={handleRequestTakeback}
                  className="py-2 px-2.5 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] inline-flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  Takeback
                </button>
                <button
                  type="button"
                  disabled={statusInfo.over}
                  onClick={handleOfferDraw}
                  className="py-2 px-2.5 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] inline-flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer"
                >
                  <Handshake className="w-3.5 h-3.5" />
                  Offer Draw
                </button>
                <button
                  type="button"
                  disabled={statusInfo.over}
                  onClick={handleResign}
                  className="py-2 px-2.5 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#FFB4AB] inline-flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer"
                >
                  <Flag className="w-3.5 h-3.5" />
                  Resign
                </button>
                {activeGame.mode === 'live' && rtc.rtcStatus === 'connected' && (
                  <button
                    type="button"
                    onClick={() => {
                      rtc.closeRtc('closed');
                      setBanner({ kind: 'info', text: 'Live connection ended.' });
                    }}
                    className="py-2 px-2.5 rounded-lg bg-[#2C1414] border border-[#BA1A1A] text-xs font-semibold text-[#FFDAD6] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                    End Call
                  </button>
                )}
              </div>
              {activeGame.mode === 'live' && (
                <button
                  type="button"
                  onClick={handleSwitchToLinkMode}
                  className="w-full py-1.5 rounded-lg bg-[#080D18] border border-[#2B3B59] text-[11px] font-semibold text-[#B4C0D4] hover:text-[#F2F5FA] cursor-pointer"
                >
                  Switch to Play by Link
                </button>
              )}
              {replayed && replayed.plies.length > 0 && (
                <div className="pt-2 border-t border-[#2B3B59] max-h-28 overflow-y-auto font-mono text-xs text-[#B4C0D4] flex flex-wrap gap-x-2 gap-y-1">
                  {replayed.plies.map((p, i) => (
                    <span key={`${p.uci}-${i}`}>
                      {i % 2 === 0 ? `${i / 2 + 1}. ` : ''}
                      <span className="text-[#F2F5FA]">{p.san}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="p-4 rounded-xl bg-[#111B2E] border border-[#2B3B59] space-y-2">
            <span className="text-xs font-semibold text-[#F2F5FA] block">
              Open a move link manually
            </span>
            <div className="flex gap-1.5">
              <input
                value={pasteInput}
                onChange={(e) => setPasteInput(e.target.value)}
                placeholder="Paste #kc=... link"
                className="flex-1 min-w-0 px-2.5 py-1.5 bg-[#080D18] border border-[#2B3B59] rounded-lg text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => {
                  const v = pasteInput.trim();
                  if (!v) return;
                  if (v.includes(REMOTE_RTC_PREFIX)) {
                    void decodeRtcSignalHash(v).then((res) => {
                      if (!res.ok) setBanner({ kind: 'error', text: res.error });
                      else if (res.envelope.kind === 'offer') {
                        rtc.stageGuestOfferEnvelope(res.envelope);
                      } else {
                        void rtc.applyHostAnswerEnvelope(res.envelope);
                      }
                    });
                  } else {
                    processIncomingPhase1Link(v);
                  }
                  setPasteInput('');
                }}
                className="px-3 py-1.5 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] cursor-pointer"
              >
                Open
              </button>
            </div>
          </div>

          {savedList.length > 0 && (
            <div className="p-4 rounded-xl bg-[#111B2E] border border-[#2B3B59] space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#B4C0D4]">
                  Saved Remote Games ({savedList.length})
                </h2>
                <button
                  type="button"
                  onClick={refreshSaved}
                  className="text-[#B4C0D4] hover:text-[#F2F5FA] cursor-pointer"
                  aria-label="Refresh saved remote games"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {savedList.map((g) => (
                  <div
                    key={g.gameId}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs ${
                      g.gameId === activeGameId
                        ? 'bg-[#17243D] border-[#E5B84B]'
                        : 'bg-[#080D18] border-[#2B3B59]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveGameIdState(g.gameId);
                        setActiveRemoteGameId(g.gameId);
                        setFlipped(g.localColor === 'b');
                        setSelectedSquare(null);
                        setPendingPromo(null);
                      }}
                      className="flex-1 text-left truncate cursor-pointer"
                    >
                      <span className="font-mono text-[#F2F5FA]">#{g.gameId.slice(0, 6)}</span>
                      <span className="text-[#B4C0D4] ml-2">
                        {g.localColor === 'w' ? 'W' : 'B'} · {g.uciMoves.length} plies
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete remote game ${g.gameId}`}
                      onClick={() => {
                        deleteSavedRemoteGame(g.gameId);
                        if (activeGameId === g.gameId) setActiveGameIdState(null);
                        refreshSaved();
                      }}
                      className="text-[#B4C0D4] hover:text-[#FFB4AB] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
