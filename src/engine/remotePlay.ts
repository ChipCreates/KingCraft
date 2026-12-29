import {
  Color,
  gameStatus,
  makeMove,
  Move,
  moveToSan,
  moveUci,
  parseFen,
  parseUciMove,
  Position,
  START_FEN,
  startPosition,
} from './core';

export const REMOTE_PROTOCOL_VERSION = 1;
export const REMOTE_LINK_PREFIX = '#kc=';
export const REMOTE_RTC_PREFIX = '#kcrtc=';

const REMOTE_GAMES_STORAGE_KEY = 'kingcraft_remote_games_v1';
const ACTIVE_REMOTE_ID_KEY = 'kingcraft_active_remote_id_v1';

export type RemoteDrawAction = 'offer' | 'accept' | 'decline';
export type RemoteTakebackAction = 'offer' | 'accept' | 'decline';

export interface RemoteDrawState {
  by: Color;
  action: RemoteDrawAction;
}

export interface RemoteTakebackState {
  by: Color;
  action: RemoteTakebackAction;
  /** Ply count the requester wants to return to (must be >= 0 and < current moves length). */
  toPly: number;
}

export interface RemoteGamePayload {
  v: 1;
  id: string;
  c: Color;
  fen?: string;
  m: string[];
  resign?: Color;
  draw?: RemoteDrawState;
  takeback?: RemoteTakebackState;
}

export interface ReplayedRemotePly {
  uci: string;
  san: string;
  move: Move;
  positionAfter: Position;
}

export interface ValidatedRemoteGame {
  payload: RemoteGamePayload;
  startFen: string;
  initialPosition: Position;
  plies: ReplayedRemotePly[];
  finalPosition: Position;
  isGameOver: boolean;
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  termination: string;
}

export interface SavedRemoteGame {
  gameId: string;
  mode: 'link' | 'live';
  localColor: Color;
  startFen: string;
  uciMoves: string[];
  resign?: Color;
  pendingDrawBy?: Color | null;
  pendingTakeback?: { by: Color; toPly: number } | null;
  drawAgreed?: boolean;
  lastUpdatedAt: string;
  /** Live clock settings (host is reference; null for play-by-link). */
  clockInitialMs?: number | null;
  clockIncrementMs?: number;
  whiteClockMs?: number;
  blackClockMs?: number;
}

export type RemoteMergeDecision =
  | { kind: 'accept-new' }
  | { kind: 'accept-update'; reason: string }
  | { kind: 'ignore-old'; reason: string }
  | { kind: 'conflict'; reason: string };

const ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
export const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
export const MAX_REMOTE_GAMES = 50;

export function generateRemoteGameId(): string {
  const bytes = new Uint8Array(12);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytesToBase64Url(bytes);
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  if (typeof atob === 'function') {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

function isColor(v: unknown): v is Color {
  return v === 'w' || v === 'b';
}

export function encodeRemotePayload(payload: RemoteGamePayload): string {
  const clean: RemoteGamePayload = {
    v: REMOTE_PROTOCOL_VERSION,
    id: payload.id,
    c: payload.c,
    m: payload.m,
  };
  if (payload.fen && payload.fen !== START_FEN) clean.fen = payload.fen;
  if (payload.resign) clean.resign = payload.resign;
  if (payload.draw) clean.draw = payload.draw;
  if (payload.takeback) clean.takeback = payload.takeback;

  const json = JSON.stringify(clean);
  const bytes = new TextEncoder().encode(json);
  return bytesToBase64Url(bytes);
}

export function buildRemoteLinkUrl(payload: RemoteGamePayload, baseUrl?: string): string {
  const base =
    baseUrl ??
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}${window.location.search}`
      : 'https://kingcraft.local/');
  return `${base}${REMOTE_LINK_PREFIX}${encodeRemotePayload(payload)}`;
}

export function decodeRemoteLinkHash(
  hashOrUrl: string
): { ok: true; payload: RemoteGamePayload } | { ok: false; error: string } {
  const idx = hashOrUrl.indexOf(REMOTE_LINK_PREFIX);
  if (idx < 0) {
    return { ok: false, error: 'No KingCraft remote game data found after #.' };
  }
  const encoded = hashOrUrl.slice(idx + REMOTE_LINK_PREFIX.length).trim();
  if (!encoded) {
    return { ok: false, error: 'Remote game link is empty.' };
  }
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return { ok: false, error: 'Remote game link contains invalid characters.' };
  }

  let parsed: unknown;
  try {
    const bytes = base64UrlToBytes(encoded);
    const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, error: 'Could not decode remote game link data.' };
  }

  return validateRemotePayloadShape(parsed);
}

export function validateRemotePayloadShape(
  raw: unknown
): { ok: true; payload: RemoteGamePayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Remote link payload is not an object.' };
  }
  const o = raw as Record<string, unknown>;
  if (o.v !== REMOTE_PROTOCOL_VERSION) {
    return {
      ok: false,
      error: `Unsupported remote protocol version (${String(o.v)}). Update KingCraft to open this link.`,
    };
  }
  if (typeof o.id !== 'string' || !ID_RE.test(o.id)) {
    return { ok: false, error: 'Invalid game ID in remote link.' };
  }
  if (!isColor(o.c)) {
    return { ok: false, error: 'Invalid sender color in remote link.' };
  }
  if (o.fen !== undefined && (typeof o.fen !== 'string' || o.fen.length > 128)) {
    return { ok: false, error: 'Invalid starting FEN in remote link.' };
  }
  if (!Array.isArray(o.m) || o.m.length > 1200) {
    return { ok: false, error: 'Invalid move list in remote link.' };
  }
  for (let i = 0; i < o.m.length; i++) {
    const mv = o.m[i];
    if (typeof mv !== 'string' || !UCI_RE.test(mv)) {
      return { ok: false, error: `Invalid UCI move at ply ${i + 1}: "${String(mv)}".` };
    }
  }
  if (o.resign !== undefined && !isColor(o.resign)) {
    return { ok: false, error: 'Invalid resignation field in remote link.' };
  }
  if (o.draw !== undefined) {
    const d = o.draw as Record<string, unknown>;
    if (
      !d ||
      typeof d !== 'object' ||
      !isColor(d.by) ||
      (d.action !== 'offer' && d.action !== 'accept' && d.action !== 'decline')
    ) {
      return { ok: false, error: 'Invalid draw offer field in remote link.' };
    }
  }
  if (o.takeback !== undefined) {
    const t = o.takeback as Record<string, unknown>;
    if (
      !t ||
      typeof t !== 'object' ||
      !isColor(t.by) ||
      (t.action !== 'offer' && t.action !== 'accept' && t.action !== 'decline') ||
      typeof t.toPly !== 'number' ||
      !Number.isInteger(t.toPly) ||
      t.toPly < 0 ||
      (t.action === 'offer' ? t.toPly >= o.m.length : t.toPly > o.m.length)
    ) {
      return { ok: false, error: 'Invalid takeback field in remote link.' };
    }
  }

  const payload: RemoteGamePayload = {
    v: 1,
    id: o.id,
    c: o.c,
    m: o.m as string[],
  };
  if (typeof o.fen === 'string') payload.fen = o.fen;
  if (isColor(o.resign)) payload.resign = o.resign;
  if (o.draw) payload.draw = o.draw as RemoteDrawState;
  if (o.takeback) payload.takeback = o.takeback as RemoteTakebackState;
  return { ok: true, payload };
}

/**
 * Replays every move in the payload through KingCraft's rules engine.
 * Rejects the entire payload if the FEN or ANY move is illegal.
 */
export function validateAndReplayRemoteGame(
  payload: RemoteGamePayload
): { ok: true; game: ValidatedRemoteGame } | { ok: false; error: string } {
  const startFen = payload.fen ?? START_FEN;
  let initialPosition: Position;
  if (startFen === START_FEN) {
    initialPosition = startPosition();
  } else {
    const parsed = parseFen(startFen);
    if (!parsed.ok) {
      return { ok: false, error: `Invalid starting position in link: ${parsed.error}` };
    }
    initialPosition = parsed.position;
  }

  let pos = initialPosition;
  const plies: ReplayedRemotePly[] = [];
  for (let i = 0; i < payload.m.length; i++) {
    const uci = payload.m[i];
    const mv = parseUciMove(pos, uci);
    if (!mv) {
      return {
        ok: false,
        error: `Rejected link: illegal move "${uci}" at ply ${i + 1}.`,
      };
    }
    const san = moveToSan(pos, mv);
    pos = makeMove(pos, mv);
    plies.push({ uci: moveUci(mv), san, move: mv, positionAfter: pos });
  }

  const st = gameStatus(pos);
  let isGameOver = false;
  let result: '1-0' | '0-1' | '1/2-1/2' | '*' = '*';
  let termination = 'In progress';

  if (st.kind === 'Checkmate') {
    isGameOver = true;
    result = st.winner === 'w' ? '1-0' : '0-1';
    termination = 'Checkmate';
  } else if (st.kind === 'Draw') {
    isGameOver = true;
    result = '1/2-1/2';
    termination = st.reason;
  } else if (payload.resign) {
    isGameOver = true;
    result = payload.resign === 'w' ? '0-1' : '1-0';
    termination = `${payload.resign === 'w' ? 'White' : 'Black'} resigned`;
  } else if (payload.draw?.action === 'accept') {
    isGameOver = true;
    result = '1/2-1/2';
    termination = 'Draw by agreement';
  }

  return {
    ok: true,
    game: {
      payload,
      startFen,
      initialPosition,
      plies,
      finalPosition: pos,
      isGameOver,
      result,
      termination,
    },
  };
}

export function isMovesPrefix(prefix: string[], full: string[]): boolean {
  if (prefix.length > full.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] !== full[i]) return false;
  }
  return true;
}

/**
 * Accepts an incoming link only if it extends the saved history for that game ID
 * (or carries a valid new action such as resign / draw / takeback response at the same ply).
 * Enforces sender color, pending-offer preconditions, and non-terminal game invariants.
 * Ignores older links and warns about conflicting histories.
 */
export function classifyIncomingRemoteUpdate(
  existing: SavedRemoteGame | null,
  incoming: ValidatedRemoteGame
): RemoteMergeDecision {
  if (!existing) {
    return { kind: 'accept-new' };
  }
  const incFen = incoming.startFen;
  if (existing.startFen !== incFen) {
    return {
      kind: 'conflict',
      reason: 'Incoming link has a different starting position for this game ID.',
    };
  }

  const expectedSender: Color = existing.localColor === 'w' ? 'b' : 'w';
  if (incoming.payload.c !== expectedSender) {
    return {
      kind: 'conflict',
      reason: 'Incoming link claims to be sent by your own color.',
    };
  }

  // Check whether the existing saved game is already over (no further mutations allowed)
  const existingReplay = validateAndReplayRemoteGame({
    v: 1,
    id: existing.gameId,
    c: existing.localColor,
    fen: existing.startFen !== START_FEN ? existing.startFen : undefined,
    m: existing.uciMoves,
    resign: existing.resign,
    draw: existing.drawAgreed ? { by: existing.localColor, action: 'accept' } : undefined,
  });
  const existingIsOver = !existingReplay.ok || existingReplay.game.isGameOver;

  const extMoves = existing.uciMoves;
  const incMoves = incoming.payload.m;

  // Reject any attempt to claim the local player resigned
  if (incoming.payload.resign && incoming.payload.resign !== expectedSender) {
    return {
      kind: 'conflict',
      reason: 'Rejected link: sender cannot resign on your behalf.',
    };
  }

  // Accepted takeback can shorten history ONLY when we had a matching pending takeback offer
  if (
    incoming.payload.takeback?.action === 'accept' &&
    isMovesPrefix(incMoves, extMoves) &&
    incMoves.length === incoming.payload.takeback.toPly &&
    existing.pendingTakeback &&
    existing.pendingTakeback.by === existing.localColor &&
    existing.pendingTakeback.toPly === incoming.payload.takeback.toPly &&
    !existingIsOver
  ) {
    return {
      kind: 'accept-update',
      reason: `Takeback accepted back to ply ${incMoves.length}.`,
    };
  }

  if (extMoves.length === incMoves.length) {
    if (!isMovesPrefix(extMoves, incMoves)) {
      return {
        kind: 'conflict',
        reason: 'Incoming link contains different moves at the same ply for this game ID.',
      };
    }
    if (existingIsOver) {
      return {
        kind: 'ignore-old',
        reason: 'This game is already finished on this device.',
      };
    }
    const newResign = Boolean(
      incoming.payload.resign === expectedSender && !existing.resign
    );
    const newDrawAccept =
      incoming.payload.draw?.action === 'accept' &&
      incoming.payload.draw.by === expectedSender &&
      !existing.drawAgreed &&
      existing.pendingDrawBy === existing.localColor;
    const newDrawOffer =
      incoming.payload.draw?.action === 'offer' &&
      incoming.payload.draw.by === expectedSender &&
      existing.pendingDrawBy !== expectedSender;
    const newDrawDecline =
      incoming.payload.draw?.action === 'decline' &&
      incoming.payload.draw.by === expectedSender &&
      existing.pendingDrawBy === existing.localColor;
    const newTakebackOffer =
      incoming.payload.takeback?.action === 'offer' &&
      incoming.payload.takeback.by === expectedSender &&
      (existing.pendingTakeback?.by !== expectedSender ||
        existing.pendingTakeback?.toPly !== incoming.payload.takeback.toPly);
    const newTakebackDecline =
      incoming.payload.takeback?.action === 'decline' &&
      incoming.payload.takeback.by === expectedSender &&
      existing.pendingTakeback?.by === existing.localColor;

    if (
      newResign ||
      newDrawAccept ||
      newDrawOffer ||
      newDrawDecline ||
      newTakebackOffer ||
      newTakebackDecline
    ) {
      return { kind: 'accept-update', reason: 'Updated game status from link.' };
    }
    return {
      kind: 'ignore-old',
      reason: 'This link matches the game state already saved on this device (or contains an invalid offer response).',
    };
  }

  if (incMoves.length < extMoves.length) {
    if (isMovesPrefix(incMoves, extMoves)) {
      return {
        kind: 'ignore-old',
        reason: `Ignored older link (${incMoves.length} plies vs. ${extMoves.length} saved).`,
      };
    }
    return {
      kind: 'conflict',
      reason: 'Incoming link diverges from your saved move history for this game ID.',
    };
  }

  // incMoves.length > extMoves.length
  if (existingIsOver) {
    return {
      kind: 'conflict',
      reason: 'Rejected link: game is already finished on this device.',
    };
  }
  if (isMovesPrefix(extMoves, incMoves)) {
    return {
      kind: 'accept-update',
      reason: `Loaded ${incMoves.length - extMoves.length} new move(s).`,
    };
  }

  return {
    kind: 'conflict',
    reason: 'Incoming link diverges from your saved move history for this game ID.',
  };
}

export function loadSavedRemoteGames(): Record<string, SavedRemoteGame> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(REMOTE_GAMES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, SavedRemoteGame>;
  } catch {
    return {};
  }
}

export function saveRemoteGame(game: SavedRemoteGame): { ok: true } | { ok: false; error: string } {
  if (typeof window === 'undefined') return { ok: true };
  try {
    const all = loadSavedRemoteGames();
    all[game.gameId] = game;
    // Keep archive bounded by most-recently-updated games (never evict active game)
    const entries = Object.values(all);
    if (entries.length > MAX_REMOTE_GAMES) {
      entries.sort((a, b) => b.lastUpdatedAt.localeCompare(a.lastUpdatedAt));
      const trimmed: Record<string, SavedRemoteGame> = { [game.gameId]: game };
      for (const e of entries) {
        if (Object.keys(trimmed).length >= MAX_REMOTE_GAMES) break;
        trimmed[e.gameId] = e;
      }
      window.localStorage.setItem(REMOTE_GAMES_STORAGE_KEY, JSON.stringify(trimmed));
    } else {
      window.localStorage.setItem(REMOTE_GAMES_STORAGE_KEY, JSON.stringify(all));
    }
    window.localStorage.setItem(ACTIVE_REMOTE_ID_KEY, game.gameId);
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'Could not save remote game to device storage (storage full or restricted).',
    };
  }
}

export function deleteSavedRemoteGame(gameId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const all = loadSavedRemoteGames();
    delete all[gameId];
    window.localStorage.setItem(REMOTE_GAMES_STORAGE_KEY, JSON.stringify(all));
    if (window.localStorage.getItem(ACTIVE_REMOTE_ID_KEY) === gameId) {
      window.localStorage.removeItem(ACTIVE_REMOTE_ID_KEY);
    }
  } catch {
    // Ignore
  }
}

export function loadActiveRemoteGameId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(ACTIVE_REMOTE_ID_KEY);
  } catch {
    return null;
  }
}

export function setActiveRemoteGameId(gameId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (gameId) window.localStorage.setItem(ACTIVE_REMOTE_ID_KEY, gameId);
    else window.localStorage.removeItem(ACTIVE_REMOTE_ID_KEY);
  } catch {
    // Ignore
  }
}

export async function shareRemoteLink(params: {
  url: string;
  title: string;
  text: string;
}): Promise<'shared' | 'copied' | 'manual'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: params.title,
        text: params.text,
        url: params.url,
      });
      return 'shared';
    } catch (err) {
      // User cancelled share sheet: do not spam error, fall through to copy
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'manual';
      }
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(params.url);
      return 'copied';
    } catch {
      // Fall through to manual copy input
    }
  }
  return 'manual';
}
