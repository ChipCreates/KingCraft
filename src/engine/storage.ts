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

/** Primary IndexedDB-backed archive API (no 50-game limit, auto-migrates legacy localStorage). */
export const loadSavedGamesAsync = idbLoadSavedGames;
export const saveGameRecordAsync = idbSaveGameRecord;
export const saveManyGameRecordsAsync = idbSaveManyGameRecords;
export const updateSavedGamePlanGuessAsync = idbUpdateSavedGamePlanGuess;
export const deleteSavedGameAsync = idbDeleteSavedGame;
export const clearSavedGamesAsync = idbClearSavedGames;
export const getSavedGamesCountAsync = idbGetSavedGamesCount;
export const getAnalysisCacheAsync = idbGetAnalysisCache;
export const putAnalysisCacheAsync = idbPutAnalysisCache;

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
export async function importFullBackupJson(
  raw: string
): Promise<{ ok: true; importedGames: number } | { ok: false; error: string }> {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      parsed &&
      typeof parsed === 'object' &&
      parsed.schemaVersion === 2 &&
      parsed.tutorProfile &&
      typeof parsed.tutorProfile === 'object'
    ) {
      const profileRes = importTutorProfileJson(JSON.stringify(parsed.tutorProfile));
      if (!profileRes.ok) return profileRes;

      const games = Array.isArray(parsed.savedGames)
        ? (parsed.savedGames as SavedGameRecord[])
        : [];
      if (games.length > 0) {
        await idbSaveManyGameRecords(games);
      }
      return { ok: true, importedGames: games.length };
    }

    // Legacy v1 Tutor Profile backup
    const legacyRes = importTutorProfileJson(raw);
    if (!legacyRes.ok) return legacyRes;
    return { ok: true, importedGames: 0 };
  } catch {
    return { ok: false, error: 'Backup file is not valid JSON.' };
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
