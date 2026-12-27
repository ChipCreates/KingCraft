import { Color } from './core';
import { LevelId } from './opponent';
import { PlanLogEntry } from './plans';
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
  sqliteSaveGameRecord,
  sqliteSaveManyGameRecords,
  sqliteUpdateSavedGamePlanGuess,
} from './sqliteStore';
import {
  importTutorProfileJson,
  PlanGuessRecord,
  TutorProfile,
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

/** SQLite primary store (sql.js) with IndexedDB fallback. */
async function withSqliteFallback<T>(
  sqliteFn: () => Promise<T>,
  idbFn: () => Promise<T>
): Promise<T> {
  try {
    return await sqliteFn();
  } catch {
    return idbFn();
  }
}

export const loadSavedGamesAsync = () =>
  withSqliteFallback(sqliteLoadSavedGames, idbLoadSavedGames);
export const saveGameRecordAsync = (record: SavedGameRecord) =>
  withSqliteFallback(() => sqliteSaveGameRecord(record), () => idbSaveGameRecord(record));
export const saveManyGameRecordsAsync = (records: SavedGameRecord[]) =>
  withSqliteFallback(
    () => sqliteSaveManyGameRecords(records),
    () => idbSaveManyGameRecords(records)
  );
export const updateSavedGamePlanGuessAsync = (
  gameId: string,
  guess: Parameters<typeof idbUpdateSavedGamePlanGuess>[1]
) =>
  withSqliteFallback(
    () => sqliteUpdateSavedGamePlanGuess(gameId, guess),
    () => idbUpdateSavedGamePlanGuess(gameId, guess)
  );
/** Deletion contract: success means absent from the authoritative archive
 * and unable to reappear via fallback recovery. Fallback sync failure is
 * surfaced (reconciliation necessary), never silent success. */
export async function deleteSavedGameAsync(gameId: string): Promise<SavedGameRecord[]> {
  let result: SavedGameRecord[];
  try {
    result = await sqliteDeleteSavedGame(gameId);
  } catch {
    return idbDeleteSavedGame(gameId);
  }
  await idbDeleteSavedGame(gameId); // throws -> reconciliation necessary
  return result;
}
export async function clearSavedGamesAsync(): Promise<void> {
  try {
    await sqliteClearSavedGames();
  } catch {
    await idbClearSavedGames();
    return;
  }
  await idbClearSavedGames(); // throws -> reconciliation necessary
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
  return (
    typeof g.id === 'string' && g.id.length > 0 &&
    typeof g.playedAt === 'string' &&
    (g.playerColor === 'w' || g.playerColor === 'b') &&
    typeof g.levelId === 'string' &&
    typeof g.pgn === 'string' &&
    (g.result === '1-0' || g.result === '0-1' || g.result === '1/2-1/2')
  );
}

export async function importFullBackupJson(
  raw: string
): Promise<
  | { ok: true; importedGames: number; warning?: string }
  | { ok: false; error: string }
> {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      parsed &&
      typeof parsed === 'object' &&
      parsed.schemaVersion === 2 &&
      parsed.tutorProfile &&
      typeof parsed.tutorProfile === 'object'
    ) {
      // Validate everything before any persistent state changes.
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
      // Authoritative write first (SQLite transaction inside save-many);
      // tutor profile only after games commit, so a failed import changes
      // nothing. Fallback sync after commit; its failure is a warning,
      // not an import failure.
      if (games.length > 0) {
        await saveManyGameRecordsAsync(games);
      }
      const profileRes = importTutorProfileJson(JSON.stringify(parsed.tutorProfile));
      if (!profileRes.ok) return profileRes;
      let warning: string | undefined;
      if (games.length > 0) {
        try {
          await idbSaveManyGameRecords(games);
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
  } catch {
    return { ok: false, error: 'Backup file is not valid JSON or could not be written.' };
  }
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
