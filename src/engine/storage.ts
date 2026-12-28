import { Color } from './core';
import { LevelId, PlanLogEntry, PlanState } from './types';
import type { TimeControlId } from './settings';
import {
  idbClearSavedGames,
  idbDeleteSavedGame,
  idbGetAnalysisCache,
  idbGetSavedGamesCount,
  idbLoadSavedGames,
  idbPutAnalysisCache,
  idbSaveGameRecord,
  idbSaveManyGameRecords,
  idbUpdateSavedGamePlanGuess,
} from './storageDb';
import {
  sqliteClearSavedGames,
  sqliteDeleteSavedGame,
  sqliteGetAnalysisCache,
  sqliteGetSavedGamesCount,
  sqliteLoadSavedGames,
  sqlitePutAnalysisCache,
  sqliteReplaceAllGameRecords,
  sqliteSaveGameRecord,
  sqliteSaveManyGameRecords,
  SqliteUnavailableError,
  sqliteUpdateSavedGamePlanGuess,
} from './sqliteStore';
import {
  importTutorProfileJson,
  isValidPlanGuessRecord,
  loadTutorProfile,
  persistTutorProfileStrict,
  PlanGuessRecord,
  TutorProfile,
  validateTutorProfile,
} from './tutorStore';

export interface SavedGameRecord {
  id: string;
  playedAt: string;
  playerColor: Color;
  levelId: LevelId;
  levelName: string;
  seed: number;
  result: '1-0' | '0-1' | '1/2-1/2';
  termination: string;
  plies: number;
  pgn: string;
  /** Phase 5: SAN list for reloading finished games into the Plan Review board. */
  sanMoves?: string[];
  /** Phase 5: Companion JSON plan honesty log stored beside the PGN (bot moves only). */
  planLog?: PlanLogEntry[];
  /** Phase 5: Recorded player guess of the opponent's plan for this game. */
  planGuess?: PlanGuessRecord;
}

const STORAGE_KEY = 'kingcraft_local_games_v1';
const ACTIVE_GAME_KEY = 'kingcraft_active_game_v1';

export interface ActiveGameSnapshot {
  schemaVersion: 1;
  gameId: string;
  gameMode?: 'bot' | 'otb';
  startFen: string;
  uciMoves: string[];
  playerColor: Color;
  levelId: LevelId;
  seed: number;
  timeControlId: TimeControlId;
  whiteClockMs: number;
  blackClockMs: number;
  flipped: boolean;
  planState: PlanState;
  planLogByPly?: Record<number, PlanLogEntry>;
  updatedAt: string;
}

export function saveActiveGameSnapshot(snapshot: ActiveGameSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ACTIVE_GAME_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore quota/private-mode storage errors gracefully
  }
}

export function loadActiveGameSnapshot(): ActiveGameSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_GAME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.schemaVersion !== 1 ||
      typeof parsed.gameId !== 'string' ||
      typeof parsed.startFen !== 'string' ||
      !Array.isArray(parsed.uciMoves) ||
      !parsed.uciMoves.every((m) => typeof m === 'string') ||
      (parsed.playerColor !== 'w' && parsed.playerColor !== 'b') ||
      typeof parsed.levelId !== 'string' ||
      typeof parsed.seed !== 'number' ||
      !Number.isFinite(parsed.seed) ||
      typeof parsed.timeControlId !== 'string' ||
      typeof parsed.whiteClockMs !== 'number' ||
      !Number.isFinite(parsed.whiteClockMs) ||
      typeof parsed.blackClockMs !== 'number' ||
      !Number.isFinite(parsed.blackClockMs) ||
      typeof parsed.flipped !== 'boolean'
    ) {
      return null;
    }
    return parsed as unknown as ActiveGameSnapshot;
  } catch {
    return null;
  }
}

export function clearActiveGameSnapshot(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(ACTIVE_GAME_KEY);
  } catch {
    // Ignore
  }
}

/** Synchronous snapshot read for immediate first paint / legacy environments. */
export function loadSavedGames(): SavedGameRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedGameRecord =>
        item &&
        typeof item.id === 'string' &&
        typeof item.pgn === 'string' &&
        typeof item.result === 'string'
    );
  } catch {
    return [];
  }
}

/**
 * SQLite primary store (sql.js) with IndexedDB fallback.
 * Only falls back when SQLite is genuinely unavailable (`SqliteUnavailableError`).
 * A durable write failure (`SqlitePersistError`) is surfaced to the caller rather
 * than silently writing to a split-brain fallback store.
 */
async function withSqliteFallback<T>(
  sqliteFn: () => Promise<T>,
  idbFn: () => Promise<T>
): Promise<T> {
  try {
    return await sqliteFn();
  } catch (err) {
    if (err instanceof SqliteUnavailableError) {
      return idbFn();
    }
    throw err;
  }
}

export const loadSavedGamesAsync = () =>
  withSqliteFallback(sqliteLoadSavedGames, idbLoadSavedGames);
export const saveGameRecordAsync = (record: SavedGameRecord) =>
  withSqliteFallback(() => sqliteSaveGameRecord(record), () => idbSaveGameRecord(record, true));
export const saveManyGameRecordsAsync = (records: SavedGameRecord[]) =>
  withSqliteFallback(
    () => sqliteSaveManyGameRecords(records),
    () => idbSaveManyGameRecords(records, true)
  );
export const updateSavedGamePlanGuessAsync = (
  gameId: string,
  guess: Parameters<typeof idbUpdateSavedGamePlanGuess>[1]
) =>
  withSqliteFallback(
    () => sqliteUpdateSavedGamePlanGuess(gameId, guess),
    () => idbUpdateSavedGamePlanGuess(gameId, guess, true)
  );
/** Deletion contract: success means absent from the authoritative archive
 * and unable to reappear via fallback recovery. Only falls back to IDB when
 * SQLite is unavailable (atomically recording the durable IndexedDB dirty
 * marker in the same transaction); a durable SQLite blob write failure throws
 * cleanly after rolling back the in-memory SQLite state. */
export async function deleteSavedGameAsync(gameId: string): Promise<SavedGameRecord[]> {
  let result: SavedGameRecord[];
  try {
    result = await sqliteDeleteSavedGame(gameId);
  } catch (err) {
    if (err instanceof SqliteUnavailableError) {
      return idbDeleteSavedGame(gameId, true);
    }
    throw err;
  }
  await idbDeleteSavedGame(gameId, false); // sync fallback mirror
  return result;
}
export async function clearSavedGamesAsync(): Promise<void> {
  try {
    await sqliteClearSavedGames();
  } catch (err) {
    if (err instanceof SqliteUnavailableError) {
      await idbClearSavedGames(true);
      return;
    }
    throw err;
  }
  await idbClearSavedGames(false); // sync fallback mirror
}
export const getSavedGamesCountAsync = () =>
  withSqliteFallback(sqliteGetSavedGamesCount, idbGetSavedGamesCount);
export const getAnalysisCacheAsync = <T = unknown>(gameId: string) =>
  withSqliteFallback(() => sqliteGetAnalysisCache<T>(gameId), () => idbGetAnalysisCache<T>(gameId));
export const putAnalysisCacheAsync = <T = unknown>(gameId: string, payload: T) =>
  withSqliteFallback(
    () => sqlitePutAnalysisCache(gameId, payload),
    () => idbPutAnalysisCache(gameId, payload)
  );

export function saveGameRecord(record: SavedGameRecord): SavedGameRecord[] {
  const existing = loadSavedGames();
  const next = [record, ...existing.filter((g) => g.id !== record.id)].slice(0, 50);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors gracefully in private/restricted storage
  }
  void idbSaveGameRecord(record);
  return next;
}

export function updateSavedGamePlanGuess(
  gameId: string,
  guess: PlanGuessRecord
): SavedGameRecord[] {
  const existing = loadSavedGames();
  const next = existing.map((g) => (g.id === gameId ? { ...g, planGuess: guess } : g));
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
  void idbUpdateSavedGamePlanGuess(gameId, guess);
  return next;
}

export function clearSavedGames(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
  void idbClearSavedGames();
}

export interface KingCraftBackupBundle {
  schemaVersion: 2;
  exportedAt: string;
  tutorProfile: TutorProfile;
  savedGames: SavedGameRecord[];
}

export function formatFullBackupJson(
  tutorProfile: TutorProfile,
  savedGames: SavedGameRecord[]
): string {
  const bundle: KingCraftBackupBundle = {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    tutorProfile,
    savedGames,
  };
  return JSON.stringify(bundle, null, 2);
}

/**
 * Imports either a v2 combined backup (Tutor Profile + IndexedDB Game Archive)
 * or a legacy v1 Tutor Profile JSON file.
 */
function isValidSavedGameRecord(item: unknown): item is SavedGameRecord {
  if (!item || typeof item !== 'object') return false;
  const g = item as Record<string, unknown>;
  if (
    !(
      typeof g.id === 'string' && g.id.length > 0 &&
      typeof g.playedAt === 'string' && g.playedAt.length > 0 &&
      (g.playerColor === 'w' || g.playerColor === 'b') &&
      typeof g.levelId === 'string' && g.levelId.length > 0 &&
      typeof g.pgn === 'string' &&
      (g.result === '1-0' || g.result === '0-1' || g.result === '1/2-1/2')
    )
  ) {
    return false;
  }
  if (g.sanMoves !== undefined && (!Array.isArray(g.sanMoves) || !g.sanMoves.every((s) => typeof s === 'string'))) {
    return false;
  }
  if (g.planGuess !== undefined && !isValidPlanGuessRecord(g.planGuess)) {
    return false;
  }
  return true;
}

export async function importFullBackupJson(
  raw: string
): Promise<
  | { ok: true; importedGames: number; warning?: string }
  | { ok: false; error: string; recoveryRequired?: boolean }
> {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { ok: false, error: 'Backup file is not valid JSON.' };
  }

  if (
    parsed &&
    typeof parsed === 'object' &&
    parsed.schemaVersion === 2
  ) {
    // 1. Validate EVERY game record AND the entire tutor profile BEFORE any persistent write.
    const gamesRaw = Array.isArray(parsed.savedGames) ? parsed.savedGames : null;
    if (gamesRaw === null) {
      return { ok: false, error: 'Backup savedGames is not an array.' };
    }
    const games: SavedGameRecord[] = [];
    for (const item of gamesRaw) {
      if (!isValidSavedGameRecord(item)) {
        return { ok: false, error: 'Backup contains an invalid saved game record.' };
      }
      games.push(item);
    }
    const profileValidation = validateTutorProfile(parsed.tutorProfile);
    if (!profileValidation.ok) {
      return profileValidation;
    }

    // 2. Require a successful snapshot of prior state before modifying anything.
    //    If the snapshot cannot be obtained, abort the import cleanly.
    let previousGames: SavedGameRecord[] | null = null;
    if (games.length > 0) {
      try {
        previousGames = await loadSavedGamesAsync();
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? `Backup import aborted: could not snapshot existing games (${err.message}).`
              : 'Backup import aborted: could not snapshot existing games.',
        };
      }
    }
    const previousProfile = loadTutorProfile();

    // 3. Commit games transactionally + durably first.
    if (games.length > 0) {
      try {
        await saveManyGameRecordsAsync(games);
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? `Could not persist backup games: ${err.message}`
              : 'Could not persist backup games.',
        };
      }
    }

    // 4. Commit tutor profile; if this fails, roll back games to the prior snapshot.
    //    If rollback itself fails, surface a distinct recovery-required error.
    try {
      persistTutorProfileStrict(profileValidation.profile);
    } catch {
      if (games.length > 0 && previousGames !== null) {
        try {
          await withSqliteFallback(
            () => sqliteReplaceAllGameRecords(previousGames!),
            async () => {
              await idbClearSavedGames(true);
              if (previousGames!.length > 0) {
                await idbSaveManyGameRecords(previousGames!, true);
              }
              return previousGames!;
            }
          );
        } catch (rollbackErr) {
          return {
            ok: false,
            recoveryRequired: true,
            error:
              rollbackErr instanceof Error
                ? `Recovery required: tutor profile write failed and rolling back imported games also failed (${rollbackErr.message}).`
                : 'Recovery required: tutor profile write failed and rolling back imported games also failed.',
          };
        }
      }
      try {
        persistTutorProfileStrict(previousProfile);
      } catch {
        // Prior profile was unchanged in storage because the write failed.
      }
      return { ok: false, error: 'Could not persist tutor profile to local storage.' };
    }

    // 5. Mirror to IndexedDB fallback after authoritative commit.
    let warning: string | undefined;
    if (games.length > 0) {
      try {
        await idbSaveManyGameRecords(games, false);
      } catch {
        warning =
          'Games imported to the main archive; fallback copy could not be updated (reconciliation necessary).';
      }
    }
    return { ok: true, importedGames: games.length, warning };
  }

  // Legacy v1 Tutor Profile backup
  const legacyRes = importTutorProfileJson(raw);
  if (!legacyRes.ok) return legacyRes;
  return { ok: true, importedGames: 0 };
}

export function formatCompanionPlanJson(params: {
  gameId: string;
  levelId: LevelId;
  levelName: string;
  seed: number;
  result: string;
  planLog: PlanLogEntry[];
  planGuess?: PlanGuessRecord;
}): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      gameId: params.gameId,
      levelId: params.levelId,
      levelName: params.levelName,
      seed: params.seed,
      result: params.result,
      scope: 'bot-moves-only',
      maxPlanEvalSacrificeCp: 75,
      planLog: params.planLog,
      ...(params.planGuess ? { playerPlanGuess: params.planGuess } : {}),
    },
    null,
    2
  );
}

export function formatGamePgn(params: {
  playerColor: Color;
  levelName: string;
  seed: number;
  result: string;
  termination: string;
  sanMoves: string[];
  timeControl?: string;
  dateIso?: string;
}): string {
  const dateStr = (params.dateIso ?? new Date().toISOString()).slice(0, 10).replace(/-/g, '.');
  const whiteName = params.playerColor === 'w' ? 'Player' : `KingCraft (${params.levelName})`;
  const blackName = params.playerColor === 'b' ? 'Player' : `KingCraft (${params.levelName})`;

  const header = [
    `[Event "KingCraft Offline Game"]`,
    `[Site "Local Device"]`,
    `[Date "${dateStr}"]`,
    `[White "${whiteName}"]`,
    `[Black "${blackName}"]`,
    `[Result "${params.result}"]`,
    `[TimeControl "${params.timeControl ?? '-'}"]`,
    `[Termination "${params.termination}"]`,
    `[Seed "${params.seed}"]`,
  ].join('\n');

  const moves = params.sanMoves
    .map((san, idx) => (idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ${san}` : san))
    .join(' ');

  return `${header}\n\n${moves ? `${moves} ` : ''}${params.result}\n`;
}
