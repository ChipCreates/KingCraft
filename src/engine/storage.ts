import { Color } from './core';
import { LevelId } from './opponent';
import { PlanLogEntry } from './plans';
import { PlanGuessRecord } from './tutorStore';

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

export function loadSavedGames(): SavedGameRecord[] {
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

export function saveGameRecord(record: SavedGameRecord): SavedGameRecord[] {
  const existing = loadSavedGames();
  const next = [record, ...existing.filter((g) => g.id !== record.id)].slice(0, 50);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors gracefully in private/restricted storage
  }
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
  return next;
}

export function clearSavedGames(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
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
    `[Termination "${params.termination}"]`,
    `[Seed "${params.seed}"]`,
  ].join('\n');

  const moves = params.sanMoves
    .map((san, idx) => (idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ${san}` : san))
    .join(' ');

  return `${header}\n\n${moves ? `${moves} ` : ''}${params.result}\n`;
}
