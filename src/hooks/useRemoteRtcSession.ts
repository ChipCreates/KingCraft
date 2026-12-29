import { useCallback, useEffect, useRef, useState } from 'react';
import { Color, oppositeColor, START_FEN } from '../engine/core';
import {
  classifyIncomingRemoteUpdate,
  generateRemoteGameId,
  loadSavedRemoteGames,
  REMOTE_RTC_PREFIX,
  SavedRemoteGame,
  validateAndReplayRemoteGame,
} from '../engine/remotePlay';
import {
  buildIceServers,
  buildRtcSignalUrl,
  decodeRtcSignalHash,
  encodeRtcSignal,
  IceServerConfigInput,
  postAnswerViaBroadcastChannel,
  RTC_BROADCAST_CHANNEL_NAME,
  RtcDataMessage,
  RtcSignalEnvelope,
  validateIncomingRtcGameAction,
  validateIncomingRtcMessage,
  waitForIceGatheringComplete,
} from '../engine/remoteRtc';

export type RtcStatus =
  | 'idle'
  | 'gathering-offer'
  | 'waiting-reply'
  | 'gathering-answer'
  | 'waiting-host'
  | 'connecting'
  | 'connected'
  | 'failed'
  | 'closed';

export interface BannerMessage {
  kind: 'info' | 'warning' | 'error' | 'success';
  text: string;
}

interface UseRemoteRtcSessionParams {
  activeGameRef: React.MutableRefObject<SavedRemoteGame | null>;
  iceConfig: IceServerConfigInput;
  onSaveGame: (game: SavedRemoteGame) => void;
  onSetFlipped: (flipped: boolean) => void;
  onBanner: (msg: BannerMessage) => void;
  onSound: (kind: 'move' | 'game-end') => void;
  onClockSync?: (whiteClockMs: number, blackClockMs: number) => void;
}

export function useRemoteRtcSession({
  activeGameRef,
  iceConfig,
  onSaveGame,
  onSetFlipped,
  onBanner,
  onSound,
  onClockSync,
}: UseRemoteRtcSessionParams) {
  const [rtcStatus, setRtcStatus] = useState<RtcStatus>('idle');
  const [rtcRole, setRtcRole] = useState<'host' | 'guest' | null>(null);
  const [rtcOfferUrl, setRtcOfferUrl] = useState<string | null>(null);
  const [rtcAnswerUrl, setRtcAnswerUrl] = useState<string | null>(null);
  const [rtcBroadcastSent, setRtcBroadcastSent] = useState(false);
  const [pendingGuestOffer, setPendingGuestOffer] = useState<RtcSignalEnvelope | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const rtcRoleRef = useRef<'host' | 'guest' | null>(null);
  rtcRoleRef.current = rtcRole;
  const rtcPendingGameIdRef = useRef<string | null>(null);

  const closeRtc = useCallback((nextStatus: RtcStatus = 'closed') => {
    try {
      dcRef.current?.close();
    } catch {
      // Ignore
    }
    try {
      pcRef.current?.close();
    } catch {
      // Ignore
    }
    dcRef.current = null;
    pcRef.current = null;
    setRtcStatus(nextStatus);
  }, []);

  useEffect(() => {
    return () => {
      try {
        dcRef.current?.close();
        pcRef.current?.close();
      } catch {
        // Ignore
      }
    };
  }, []);

  const sendRtcMessage = useCallback((msg: RtcDataMessage): boolean => {
    const dc = dcRef.current;
    if (!dc || dc.readyState !== 'open') return false;
    try {
      dc.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }, []);

  const handleRtcDataMessage = useCallback(
    (raw: string) => {
      const msg = validateIncomingRtcMessage(raw);
      if (!msg) return;
      const game = activeGameRef.current;
      if (!game) return;

      if (msg.type === 'hello') {
        if (msg.gameId !== game.gameId) {
          onBanner({
            kind: 'warning',
            text: 'Connected peer reported a different game ID. End the connection if unexpected.',
          });
          return;
        }
        if (msg.movesLen !== game.uciMoves.length) {
          onBanner({
            kind: 'warning',
            text: `Move count mismatch (you: ${game.uciMoves.length}, peer: ${msg.movesLen}). Switch to Play by Link to resync histories.`,
          });
        }
        return;
      }

      if (msg.type === 'clock-sync') {
        if (rtcRoleRef.current === 'guest') {
          onClockSync?.(msg.whiteClockMs, msg.blackClockMs);
        }
        return;
      }

      const auth = validateIncomingRtcGameAction(game, msg);
      if (!auth.ok) {
        return;
      }

      if (msg.type === 'move' && auth.nextMoves) {
        const updated: SavedRemoteGame = {
          ...game,
          mode: 'live',
          uciMoves: auth.nextMoves,
          pendingDrawBy: null,
          pendingTakeback: null,
          lastUpdatedAt: new Date().toISOString(),
          ...(rtcRoleRef.current === 'guest' && msg.whiteClockMs !== undefined
            ? { whiteClockMs: msg.whiteClockMs }
            : {}),
          ...(rtcRoleRef.current === 'guest' && msg.blackClockMs !== undefined
            ? { blackClockMs: msg.blackClockMs }
            : {}),
        };
        onSaveGame(updated);
        onSound('move');
        return;
      }

      if (msg.type === 'resign') {
        onSaveGame({
          ...game,
          resign: msg.by,
          lastUpdatedAt: new Date().toISOString(),
        });
        onSound('game-end');
        return;
      }

      if (msg.type === 'draw') {
        if (msg.action === 'offer') {
          onSaveGame({
            ...game,
            pendingDrawBy: msg.by,
            lastUpdatedAt: new Date().toISOString(),
          });
          onBanner({ kind: 'info', text: 'Opponent offered a draw.' });
        } else if (msg.action === 'accept') {
          onSaveGame({
            ...game,
            drawAgreed: true,
            pendingDrawBy: null,
            lastUpdatedAt: new Date().toISOString(),
          });
          onSound('game-end');
        } else if (msg.action === 'decline') {
          onSaveGame({
            ...game,
            pendingDrawBy: null,
            lastUpdatedAt: new Date().toISOString(),
          });
          onBanner({ kind: 'info', text: 'Opponent declined the draw offer.' });
        }
        return;
      }

      if (msg.type === 'takeback') {
        if (msg.action === 'offer') {
          onSaveGame({
            ...game,
            pendingTakeback: { by: msg.by, toPly: msg.toPly },
            lastUpdatedAt: new Date().toISOString(),
          });
          onBanner({ kind: 'info', text: 'Opponent requested a takeback.' });
        } else if (msg.action === 'accept') {
          onSaveGame({
            ...game,
            uciMoves: game.uciMoves.slice(0, msg.toPly),
            pendingTakeback: null,
            lastUpdatedAt: new Date().toISOString(),
          });
          onBanner({ kind: 'success', text: 'Takeback accepted.' });
        } else if (msg.action === 'decline') {
          onSaveGame({
            ...game,
            pendingTakeback: null,
            lastUpdatedAt: new Date().toISOString(),
          });
          onBanner({ kind: 'info', text: 'Opponent declined the takeback.' });
        }
      }
    },
    [activeGameRef, onBanner, onClockSync, onSaveGame, onSound]
  );

  const wireDataChannel = useCallback(
    (dc: RTCDataChannel) => {
      dcRef.current = dc;
      dc.onopen = () => {
        setRtcStatus('connected');
        onBanner({ kind: 'success', text: 'Live connection established!' });
        const game = activeGameRef.current;
        if (game) {
          sendRtcMessage({
            type: 'hello',
            gameId: game.gameId,
            movesLen: game.uciMoves.length,
          });
        }
      };
      dc.onmessage = (ev) => {
        if (typeof ev.data === 'string') handleRtcDataMessage(ev.data);
      };
      dc.onclose = () => {
        setRtcStatus((prev) => (prev === 'closed' ? 'closed' : 'failed'));
      };
      dc.onerror = () => {
        setRtcStatus('failed');
      };
    },
    [activeGameRef, handleRtcDataMessage, onBanner, sendRtcMessage]
  );

  const applyHostAnswerEnvelope = useCallback(
    async (env: RtcSignalEnvelope) => {
      const pc = pcRef.current;
      if (!pc) {
        onBanner({
          kind: 'error',
          text: 'No waiting live game found in this tab. Start Host game first or paste into the waiting tab.',
        });
        return;
      }
      if (pc.signalingState !== 'have-local-offer') {
        onBanner({
          kind: 'warning',
          text: 'Ignored reply link because this session is no longer waiting for an answer.',
        });
        return;
      }
      if (env.kind !== 'answer') {
        onBanner({ kind: 'error', text: 'Expected a reply (answer) link, not an invite link.' });
        return;
      }
      if (rtcPendingGameIdRef.current && env.gameId !== rtcPendingGameIdRef.current) {
        onBanner({ kind: 'warning', text: 'This reply link is for a different game ID.' });
        return;
      }
      try {
        setRtcStatus('connecting');
        await pc.setRemoteDescription(env.sdp);
        onBanner({ kind: 'info', text: 'Connecting to opponent...' });
      } catch (err) {
        setRtcStatus('failed');
        onBanner({
          kind: 'error',
          text: err instanceof Error ? `Failed to apply reply: ${err.message}` : 'Failed to apply reply.',
        });
      }
    },
    [onBanner]
  );

  // Listen for BroadcastChannel reply from a new tab opening the answer link
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(RTC_BROADCAST_CHANNEL_NAME);
    ch.onmessage = (ev) => {
      const data = ev.data as { type?: string; gameId?: string; encodedAnswer?: string } | null;
      if (!data || data.type !== 'kingcraft-rtc-answer' || !data.encodedAnswer) return;
      if (rtcRoleRef.current !== 'host' || !pcRef.current) return;
      if (rtcPendingGameIdRef.current && data.gameId !== rtcPendingGameIdRef.current) return;
      if (pcRef.current.signalingState !== 'have-local-offer') return;
      void decodeRtcSignalHash(`${REMOTE_RTC_PREFIX}${data.encodedAnswer}`).then((res) => {
        if (res.ok) void applyHostAnswerEnvelope(res.envelope);
      });
    };
    return () => ch.close();
  }, [applyHostAnswerEnvelope]);

  const startHostLiveGame = useCallback(
    async (opts: {
      hostColor: Color;
      clockInitialMs: number | null;
      clockIncrementMs: number;
      resumeGame?: SavedRemoteGame;
    }) => {
      closeRtc('gathering-offer');
      setRtcOfferUrl(null);
      setRtcAnswerUrl(null);
      setRtcBroadcastSent(false);
      setPendingGuestOffer(null);
      setRtcRole('host');

      const resumeGame = opts.resumeGame;
      const gameId = resumeGame?.gameId ?? generateRemoteGameId();
      const hostColor = resumeGame?.localColor ?? opts.hostColor;
      const clockInitialMs = resumeGame?.clockInitialMs ?? opts.clockInitialMs;
      const clockIncrementMs = resumeGame?.clockIncrementMs ?? opts.clockIncrementMs;

      const game: SavedRemoteGame = resumeGame
        ? { ...resumeGame, mode: 'live', lastUpdatedAt: new Date().toISOString() }
        : {
            gameId,
            mode: 'live',
            localColor: hostColor,
            startFen: START_FEN,
            uciMoves: [],
            lastUpdatedAt: new Date().toISOString(),
            clockInitialMs,
            clockIncrementMs,
            whiteClockMs: clockInitialMs ?? undefined,
            blackClockMs: clockInitialMs ?? undefined,
          };

      onSaveGame(game);
      onSetFlipped(hostColor === 'b');
      rtcPendingGameIdRef.current = gameId;

      try {
        const iceServers = buildIceServers(iceConfig);
        const pc = new RTCPeerConnection({ iceServers });
        pcRef.current = pc;
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') setRtcStatus('connected');
          else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
            setRtcStatus('failed');
          }
        };

        const dc = pc.createDataChannel('kingcraft', { ordered: true });
        wireDataChannel(dc);

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await waitForIceGatheringComplete(pc, 8000);

        if (!pc.localDescription) throw new Error('Failed to gather local SDP offer.');
        const env: RtcSignalEnvelope = {
          v: 1,
          kind: 'offer',
          gameId,
          hostColor,
          fen: game.startFen !== START_FEN ? game.startFen : undefined,
          m: game.uciMoves,
          clockInitialMs: clockInitialMs ?? undefined,
          clockIncrementMs,
          sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp },
        };
        const encoded = await encodeRtcSignal(env);
        const url = buildRtcSignalUrl(encoded);
        setRtcOfferUrl(url);
        setRtcStatus('waiting-reply');
        onBanner({
          kind: 'info',
          text: 'Invite link ready! Send it to your opponent, then wait for or paste their reply link.',
        });
      } catch (err) {
        closeRtc('failed');
        onBanner({
          kind: 'error',
          text: err instanceof Error ? `Could not create live invite: ${err.message}` : 'Could not create live invite.',
        });
      }
    },
    [closeRtc, iceConfig, onBanner, onSaveGame, onSetFlipped, wireDataChannel]
  );

  // Stage an incoming offer for explicit user consent (prevents zero-consent IP leak & overwrite)
  const stageGuestOfferEnvelope = useCallback(
    (env: RtcSignalEnvelope) => {
      const startFen = env.fen ?? START_FEN;
      const moves = env.m ?? [];
      const replayed = validateAndReplayRemoteGame({
        v: 1,
        id: env.gameId,
        c: env.hostColor,
        fen: startFen !== START_FEN ? startFen : undefined,
        m: moves,
      });
      if (!replayed.ok) {
        onBanner({ kind: 'error', text: `Rejected live invite: ${replayed.error}` });
        return;
      }
      const existing = loadSavedRemoteGames()[env.gameId] ?? null;
      const merge = classifyIncomingRemoteUpdate(existing, replayed.game);
      if (merge.kind === 'conflict') {
        onBanner({
          kind: 'warning',
          text: `Live invite conflict: ${merge.reason} Your saved game was kept unchanged.`,
        });
        return;
      }
      setPendingGuestOffer(env);
      onBanner({
        kind: 'info',
        text: 'Live invite received. Review the STUN/TURN server and tap Join Live Game to connect.',
      });
    },
    [onBanner]
  );

  const acceptPendingGuestOffer = useCallback(async () => {
    const env = pendingGuestOffer;
    if (!env) return;
    setPendingGuestOffer(null);

    closeRtc('gathering-answer');
    setRtcRole('guest');
    rtcPendingGameIdRef.current = env.gameId;

    const guestColor = oppositeColor(env.hostColor);
    const startFen = env.fen ?? START_FEN;
    const moves = env.m ?? [];
    const existing = loadSavedRemoteGames()[env.gameId];

    const game: SavedRemoteGame = {
      gameId: env.gameId,
      mode: 'live',
      localColor: existing?.localColor ?? guestColor,
      startFen,
      uciMoves: moves,
      lastUpdatedAt: new Date().toISOString(),
      clockInitialMs: env.clockInitialMs ?? null,
      clockIncrementMs: env.clockIncrementMs ?? 0,
      whiteClockMs: env.clockInitialMs,
      blackClockMs: env.clockInitialMs,
    };
    onSaveGame(game);
    onSetFlipped(game.localColor === 'b');

    try {
      const iceServers = buildIceServers(iceConfig);
      const pc = new RTCPeerConnection({ iceServers });
      pcRef.current = pc;
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') setRtcStatus('connected');
        else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          setRtcStatus('failed');
        }
      };
      pc.ondatachannel = (ev) => wireDataChannel(ev.channel);

      await pc.setRemoteDescription(env.sdp);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIceGatheringComplete(pc, 8000);

      if (!pc.localDescription) throw new Error('Failed to gather local SDP answer.');
      const answerEnv: RtcSignalEnvelope = {
        v: 1,
        kind: 'answer',
        gameId: env.gameId,
        hostColor: env.hostColor,
        sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp },
      };
      const encoded = await encodeRtcSignal(answerEnv);
      const url = buildRtcSignalUrl(encoded);
      setRtcAnswerUrl(url);
      setRtcStatus('waiting-host');
      onBanner({
        kind: 'success',
        text: 'Reply link ready! Send it back to the host to start playing.',
      });
    } catch (err) {
      closeRtc('failed');
      onBanner({
        kind: 'error',
        text: err instanceof Error ? `Could not create reply link: ${err.message}` : 'Could not create reply link.',
      });
    }
  }, [closeRtc, iceConfig, onBanner, onSaveGame, onSetFlipped, pendingGuestOffer, wireDataChannel]);

  const declinePendingGuestOffer = useCallback(() => {
    setPendingGuestOffer(null);
    onBanner({ kind: 'info', text: 'Live invite dismissed. No network request was sent.' });
  }, [onBanner]);

  const handleIncomingAnswerToken = useCallback(
    async (token: string, env: RtcSignalEnvelope) => {
      if (rtcRoleRef.current === 'host' && pcRef.current) {
        await applyHostAnswerEnvelope(env);
      } else {
        const sent = postAnswerViaBroadcastChannel(token, env.gameId);
        setRtcBroadcastSent(sent);
        onBanner({
          kind: sent ? 'success' : 'info',
          text: sent
            ? 'Reply sent to your waiting host tab! Switch back to that tab to play.'
            : 'Open this reply link in the same browser as the waiting host tab, or paste it into the host Paste reply box.',
        });
      }
    },
    [applyHostAnswerEnvelope, onBanner]
  );

  const resetRtcUrls = useCallback(() => {
    setRtcOfferUrl(null);
    setRtcAnswerUrl(null);
    setRtcBroadcastSent(false);
    setPendingGuestOffer(null);
  }, []);

  return {
    rtcStatus,
    rtcRole,
    rtcOfferUrl,
    rtcAnswerUrl,
    rtcBroadcastSent,
    pendingGuestOffer,
    closeRtc,
    resetRtcUrls,
    sendRtcMessage,
    startHostLiveGame,
    stageGuestOfferEnvelope,
    acceptPendingGuestOffer,
    declinePendingGuestOffer,
    applyHostAnswerEnvelope,
    handleIncomingAnswerToken,
  };
}
