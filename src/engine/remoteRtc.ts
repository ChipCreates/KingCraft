import { Color, oppositeColor, START_FEN } from './core';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  REMOTE_RTC_PREFIX,
  SavedRemoteGame,
  UCI_RE,
  validateAndReplayRemoteGame,
} from './remotePlay';

export const RTC_BROADCAST_CHANNEL_NAME = 'kingcraft-webrtc-v1';
export const MAX_RTC_TOKEN_CHARS = 24_000;
export const MAX_RTC_DECOMPRESSED_BYTES = 65_536;
export const MAX_RTC_SDP_CHARS = 32_000;
export const MAX_RTC_MOVES = 1_200;

const ICE_SCHEME_RE = /^(stuns?|turns?):/i;

export function isValidIceServerUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true; // empty is allowed (disables that server)
  return ICE_SCHEME_RE.test(trimmed);
}

export type RtcSignalKind = 'offer' | 'answer';

export interface RtcSignalEnvelope {
  v: 1;
  kind: RtcSignalKind;
  gameId: string;
  /** Host's chosen color when kind === 'offer' */
  hostColor: Color;
  /** Starting FEN (omitted if standard) */
  fen?: string;
  /** Current move list so reconnects resume from matching saved history */
  m?: string[];
  /** Optional clock for live play (host clock is reference; 0/omitted = untimed) */
  clockInitialMs?: number;
  clockIncrementMs?: number;
  sdp: {
    type: RTCSdpType;
    sdp: string;
  };
}

export type RtcDataMessage =
  | { type: 'move'; uci: string; ply: number; whiteClockMs?: number; blackClockMs?: number }
  | { type: 'resign'; by: Color }
  | { type: 'draw'; by: Color; action: 'offer' | 'accept' | 'decline' }
  | { type: 'takeback'; by: Color; action: 'offer' | 'accept' | 'decline'; toPly: number }
  | { type: 'clock-sync'; whiteClockMs: number; blackClockMs: number; active: Color | null }
  | { type: 'hello'; gameId: string; movesLen: number };

export interface IceServerConfigInput {
  stunUrl: string;
  turnUrl: string;
  turnUsername: string;
  turnCredential: string;
}

export function buildIceServers(cfg: IceServerConfigInput): RTCIceServer[] {
  const servers: RTCIceServer[] = [];
  const stun = cfg.stunUrl.trim();
  if (stun && isValidIceServerUrl(stun)) {
    servers.push({ urls: stun });
  }
  const turn = cfg.turnUrl.trim();
  if (turn && isValidIceServerUrl(turn)) {
    const entry: RTCIceServer = { urls: turn };
    if (cfg.turnUsername.trim()) entry.username = cfg.turnUsername.trim();
    if (cfg.turnCredential) entry.credential = cfg.turnCredential;
    servers.push(entry);
  }
  return servers;
}

async function compressDeflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const readerPromise = new Response(cs.readable).arrayBuffer();
    const writer = cs.writable.getWriter();
    await writer.write(bytes as BufferSource);
    await writer.close();
    const outBuf = await readerPromise;
    return new Uint8Array(outBuf);
  } catch {
    return null;
  }
}

async function decompressDeflateRaw(
  bytes: Uint8Array,
  maxBytes: number = MAX_RTC_DECOMPRESSED_BYTES
): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    // Write in background while draining reader with a hard byte limit to prevent zip bombs.
    const writePromise = writer.write(bytes as BufferSource).then(() => writer.close());
    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel('Decompressed payload exceeds safety limit');
        void writePromise.catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    await writePromise;

    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged;
  } catch {
    return null;
  }
}

/**
 * Compresses and encodes a WebRTC offer/answer envelope for use after `#kcrtc=`.
 * Uses deflate-raw via CompressionStream when available (prefix `z.`), otherwise
 * uncompressed JSON (prefix `j.`).
 */
export async function encodeRtcSignal(env: RtcSignalEnvelope): Promise<string> {
  const clean: RtcSignalEnvelope = {
    ...env,
    fen: env.fen && env.fen !== START_FEN ? env.fen : undefined,
  };
  const rawBytes = new TextEncoder().encode(JSON.stringify(clean));
  const compressed = await compressDeflateRaw(rawBytes);
  if (compressed && compressed.length < rawBytes.length) {
    return `${env.kind}.z.${bytesToBase64Url(compressed)}`;
  }
  return `${env.kind}.j.${bytesToBase64Url(rawBytes)}`;
}

export function buildRtcSignalUrl(encodedSignal: string, baseUrl?: string): string {
  const base =
    baseUrl ??
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}${window.location.search}`
      : 'https://kingcraft.local/');
  return `${base}${REMOTE_RTC_PREFIX}${encodedSignal}`;
}

export async function decodeRtcSignalHash(
  hashOrUrl: string
): Promise<{ ok: true; envelope: RtcSignalEnvelope } | { ok: false; error: string }> {
  const idx = hashOrUrl.indexOf(REMOTE_RTC_PREFIX);
  const rawToken =
    idx >= 0 ? hashOrUrl.slice(idx + REMOTE_RTC_PREFIX.length).trim() : hashOrUrl.trim();
  if (rawToken.length > MAX_RTC_TOKEN_CHARS) {
    return { ok: false, error: 'WebRTC signaling link exceeds maximum safe length.' };
  }
  const parts = rawToken.split('.');
  if (parts.length !== 3) {
    return { ok: false, error: 'Invalid WebRTC signaling link format.' };
  }
  const [kindPart, codec, b64] = parts;
  if ((kindPart !== 'offer' && kindPart !== 'answer') || (codec !== 'z' && codec !== 'j')) {
    return { ok: false, error: 'Unrecognized WebRTC signaling link header.' };
  }
  if (!/^[A-Za-z0-9_-]+$/.test(b64)) {
    return { ok: false, error: 'WebRTC signaling link contains invalid characters.' };
  }

  let jsonBytes: Uint8Array | null;
  try {
    const raw = base64UrlToBytes(b64);
    if (codec === 'j' && raw.byteLength > MAX_RTC_DECOMPRESSED_BYTES) {
      return { ok: false, error: 'WebRTC signaling payload exceeds safety limit.' };
    }
    jsonBytes = codec === 'z' ? await decompressDeflateRaw(raw) : raw;
  } catch {
    return { ok: false, error: 'Failed to decode WebRTC signaling payload.' };
  }
  if (!jsonBytes) {
    return {
      ok: false,
      error: 'This browser could not safely decompress the WebRTC signaling link (corrupt or too large).',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(jsonBytes));
  } catch {
    return { ok: false, error: 'WebRTC signaling payload is not valid JSON.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'WebRTC signaling payload is malformed.' };
  }
  const o = parsed as Record<string, unknown>;
  if (o.v !== 1 || (o.kind !== 'offer' && o.kind !== 'answer') || o.kind !== kindPart) {
    return { ok: false, error: 'Unsupported WebRTC signaling version or kind.' };
  }
  if (typeof o.gameId !== 'string' || o.gameId.length < 4 || o.gameId.length > 64) {
    return { ok: false, error: 'Invalid game ID in WebRTC signaling link.' };
  }
  if (o.hostColor !== 'w' && o.hostColor !== 'b') {
    return { ok: false, error: 'Invalid host color in WebRTC signaling link.' };
  }
  if (
    !o.sdp ||
    typeof o.sdp !== 'object' ||
    ((o.sdp as Record<string, unknown>).type !== 'offer' &&
      (o.sdp as Record<string, unknown>).type !== 'answer') ||
    typeof (o.sdp as Record<string, unknown>).sdp !== 'string' ||
    ((o.sdp as Record<string, unknown>).sdp as string).length > MAX_RTC_SDP_CHARS
  ) {
    return { ok: false, error: 'Missing or oversized SDP in WebRTC signaling link.' };
  }
  if (o.fen !== undefined && (typeof o.fen !== 'string' || o.fen.length > 128)) {
    return { ok: false, error: 'Invalid starting FEN in WebRTC signaling link.' };
  }
  if (
    o.m !== undefined &&
    (!Array.isArray(o.m) ||
      o.m.length > MAX_RTC_MOVES ||
      !o.m.every((x) => typeof x === 'string' && UCI_RE.test(x)))
  ) {
    return { ok: false, error: 'Invalid move history in WebRTC signaling link.' };
  }

  return { ok: true, envelope: o as unknown as RtcSignalEnvelope };
}

export function validateIncomingRtcMessage(raw: string): RtcDataMessage | null {
  if (typeof raw !== 'string' || raw.length > 8192) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const o = obj as Record<string, unknown>;
  switch (o.type) {
    case 'move':
      if (
        typeof o.uci === 'string' &&
        /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(o.uci) &&
        typeof o.ply === 'number' &&
        Number.isInteger(o.ply) &&
        o.ply >= 1
      ) {
        return {
          type: 'move',
          uci: o.uci,
          ply: o.ply,
          whiteClockMs: typeof o.whiteClockMs === 'number' && Number.isFinite(o.whiteClockMs) ? Math.max(0, o.whiteClockMs) : undefined,
          blackClockMs: typeof o.blackClockMs === 'number' && Number.isFinite(o.blackClockMs) ? Math.max(0, o.blackClockMs) : undefined,
        };
      }
      return null;
    case 'resign':
      if (o.by === 'w' || o.by === 'b') return { type: 'resign', by: o.by };
      return null;
    case 'draw':
      if (
        (o.by === 'w' || o.by === 'b') &&
        (o.action === 'offer' || o.action === 'accept' || o.action === 'decline')
      ) {
        return { type: 'draw', by: o.by, action: o.action };
      }
      return null;
    case 'takeback':
      if (
        (o.by === 'w' || o.by === 'b') &&
        (o.action === 'offer' || o.action === 'accept' || o.action === 'decline') &&
        typeof o.toPly === 'number' &&
        Number.isInteger(o.toPly) &&
        o.toPly >= 0
      ) {
        return { type: 'takeback', by: o.by, action: o.action, toPly: o.toPly };
      }
      return null;
    case 'clock-sync':
      if (
        typeof o.whiteClockMs === 'number' &&
        Number.isFinite(o.whiteClockMs) &&
        typeof o.blackClockMs === 'number' &&
        Number.isFinite(o.blackClockMs) &&
        (o.active === 'w' || o.active === 'b' || o.active === null)
      ) {
        return {
          type: 'clock-sync',
          whiteClockMs: Math.max(0, o.whiteClockMs),
          blackClockMs: Math.max(0, o.blackClockMs),
          active: o.active,
        };
      }
      return null;
    case 'hello':
      if (
        typeof o.gameId === 'string' &&
        typeof o.movesLen === 'number' &&
        Number.isInteger(o.movesLen) &&
        o.movesLen >= 0
      ) {
        return { type: 'hello', gameId: o.gameId, movesLen: o.movesLen };
      }
      return null;
    default:
      return null;
  }
}

export function waitForIceGatheringComplete(
  pc: RTCPeerConnection,
  timeoutMs = 8000
): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      pc.removeEventListener('icegatheringstatechange', onState);
      window.clearTimeout(timer);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = window.setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onState);
  });
}

/**
 * Strict state-machine authorization check for incoming WebRTC messages.
 * Rejects moves played on the local player's turn, unilateral draw/takeback
 * acceptances, resignations on the local player's behalf, and any mutation
 * after the game has already ended.
 */
export function validateIncomingRtcGameAction(
  game: SavedRemoteGame,
  msg: RtcDataMessage
): { ok: true; nextMoves?: string[] } | { ok: false; reason: string } {
  const opponentColor = oppositeColor(game.localColor);
  const replayed = validateAndReplayRemoteGame({
    v: 1,
    id: game.gameId,
    c: game.localColor,
    fen: game.startFen !== START_FEN ? game.startFen : undefined,
    m: game.uciMoves,
    resign: game.resign,
    draw: game.drawAgreed ? { by: game.localColor, action: 'accept' } : undefined,
  });
  if (!replayed.ok) return { ok: false, reason: replayed.error };

  if (msg.type === 'hello' || msg.type === 'clock-sync') {
    return { ok: true };
  }

  if (replayed.game.isGameOver) {
    return { ok: false, reason: 'Game is already over.' };
  }

  if (msg.type === 'move') {
    if (msg.ply !== game.uciMoves.length + 1) {
      return { ok: false, reason: 'Unexpected ply number.' };
    }
    if (replayed.game.finalPosition.sideToMove !== opponentColor) {
      return { ok: false, reason: 'It is not the opponent turn.' };
    }
    const nextReplay = validateAndReplayRemoteGame({
      v: 1,
      id: game.gameId,
      c: opponentColor,
      fen: game.startFen !== START_FEN ? game.startFen : undefined,
      m: [...game.uciMoves, msg.uci],
    });
    if (!nextReplay.ok) {
      return { ok: false, reason: nextReplay.error };
    }
    return { ok: true, nextMoves: nextReplay.game.payload.m };
  }

  if (msg.type === 'resign') {
    if (msg.by !== opponentColor) {
      return { ok: false, reason: 'Peer cannot resign on your behalf.' };
    }
    return { ok: true };
  }

  if (msg.type === 'draw') {
    if (msg.by !== opponentColor) {
      return { ok: false, reason: 'Peer cannot act as your color.' };
    }
    if (msg.action === 'offer') return { ok: true };
    if (game.pendingDrawBy !== game.localColor) {
      return { ok: false, reason: 'No pending draw offer from you.' };
    }
    return { ok: true };
  }

  if (msg.type === 'takeback') {
    if (msg.by !== opponentColor) {
      return { ok: false, reason: 'Peer cannot act as your color.' };
    }
    if (msg.action === 'offer') {
      if (msg.toPly >= game.uciMoves.length) {
        return { ok: false, reason: 'Takeback target ply must be earlier than current ply.' };
      }
      return { ok: true };
    }
    if (
      game.pendingTakeback?.by !== game.localColor ||
      game.pendingTakeback.toPly !== msg.toPly
    ) {
      return { ok: false, reason: 'No matching pending takeback request from you.' };
    }
    return { ok: true };
  }

  return { ok: false, reason: 'Unsupported message type.' };
}

export function postAnswerViaBroadcastChannel(encodedAnswer: string, gameId: string): boolean {
  if (typeof BroadcastChannel === 'undefined') return false;
  try {
    const ch = new BroadcastChannel(RTC_BROADCAST_CHANNEL_NAME);
    ch.postMessage({ type: 'kingcraft-rtc-answer', gameId, encodedAnswer });
    window.setTimeout(() => ch.close(), 250);
    return true;
  } catch {
    return false;
  }
}
