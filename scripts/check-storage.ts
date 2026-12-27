// Persistence, SQLite durable-write failure recovery, reload, and atomic backup import tests.
// Run: npx tsx scripts/check-storage.ts

import initSqlJs from 'sql.js';
import {
  clearSavedGamesAsync,
  deleteSavedGameAsync,
  formatFullBackupJson,
  importFullBackupJson,
  loadSavedGamesAsync,
  SavedGameRecord,
  saveGameRecordAsync,
} from '../src/engine/storage';
import {
  __resetSqliteForReload,
  __setSqliteTestHooks,
  SqlitePersistError,
} from '../src/engine/sqliteStore';
import { __setIdbMetaTestHooks } from '../src/engine/storageDb';
import { defaultTutorProfile, loadTutorProfile, persistTutorProfile } from '../src/engine/tutorStore';

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!cond) failures++;
}

// Minimal localStorage polyfill for Node test environment.
const lsStore = new Map<string, string>();
let failLocalStorageSet = false;
let failLocalStorageAll = false;
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => {
      if (failLocalStorageAll) throw new Error('Simulated localStorage unavailable');
      return lsStore.has(k) ? lsStore.get(k)! : null;
    },
    setItem: (k: string, v: string) => {
      if (failLocalStorageSet || failLocalStorageAll) {
        throw new Error('Simulated localStorage quota/unavailable failure');
      }
      lsStore.set(k, String(v));
    },
    removeItem: (k: string) => {
      if (failLocalStorageAll) throw new Error('Simulated localStorage unavailable');
      lsStore.delete(k);
    },
  },
  setTimeout,
  clearTimeout,
};

function makeGame(id: string, playedAt: string): SavedGameRecord {
  return {
    id,
    playedAt,
    playerColor: 'w',
    levelId: 'club-intermediate',
    levelName: 'Club Intermediate',
    seed: 42,
    result: '1-0',
    termination: 'Checkmate',
    plies: 4,
    pgn: '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0',
    sanMoves: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'],
  };
}

async function main() {
  const SQL = await initSqlJs();
  let persistedBlob: Uint8Array | null = null;
  let failBlobWrite = false;
  let failNextRead = false;
  let failBlobWriteOnCount = -1;
  let blobWriteCount = 0;
  let sqliteDown = false;
  let fallbackMirror: SavedGameRecord[] = [];
  // Simulated durable IndexedDB meta store (independent of localStorage and survives reloads).
  const idbMeta = { fallbackDirty: false };

  __setIdbMetaTestHooks({
    getFallbackDirty: async () => idbMeta.fallbackDirty,
    setFallbackDirty: async (dirty) => {
      idbMeta.fallbackDirty = dirty;
    },
  });

  __setSqliteTestHooks({
    initSqlJs: async () => {
      if (sqliteDown) throw new Error('Simulated sql.js unavailable');
      return SQL;
    },
    loadBlob: async () => (persistedBlob ? new Uint8Array(persistedBlob) : null),
    saveBlob: async (bytes) => {
      blobWriteCount++;
      if (failBlobWrite || (failBlobWriteOnCount > 0 && blobWriteCount === failBlobWriteOnCount)) {
        throw new Error('Simulated IndexedDB blob write failure');
      }
      persistedBlob = new Uint8Array(bytes);
    },
    loadFallbackGames: async () => fallbackMirror,
    failNextRead: () => {
      if (failNextRead) {
        failNextRead = false;
        return true;
      }
      return false;
    },
  });

  const g1 = makeGame('game-1', '2026-01-01T10:00:00.000Z');
  const g2 = makeGame('game-2', '2026-01-02T10:00:00.000Z');
  const g3 = makeGame('game-3', '2026-01-03T10:00:00.000Z');

  // 1. Save succeeds and survives reload
  await saveGameRecordAsync(g1);
  await __resetSqliteForReload();
  let loaded = await loadSavedGamesAsync();
  check('save persists across reload', loaded.length === 1 && loaded[0].id === 'game-1');

  // 2. Save fails on blob write -> throws SqlitePersistError, rolls back memory, reload matches
  failBlobWrite = true;
  let saveFailedWithPersistErr = false;
  try {
    await saveGameRecordAsync(g2);
  } catch (err) {
    saveFailedWithPersistErr = err instanceof SqlitePersistError;
  }
  check('save blob failure throws SqlitePersistError', saveFailedWithPersistErr);
  loaded = await loadSavedGamesAsync();
  check('save failure rolls back in-memory DB', loaded.length === 1 && loaded[0].id === 'game-1');
  await __resetSqliteForReload();
  loaded = await loadSavedGamesAsync();
  check('save failure leaves persisted blob intact after reload', loaded.length === 1 && loaded[0].id === 'game-1');

  // 3. Delete fails on blob write -> throws, rolls back memory, reload still has game-1 (no split-brain)
  let deleteFailedWithPersistErr = false;
  try {
    await deleteSavedGameAsync('game-1');
  } catch (err) {
    deleteFailedWithPersistErr = err instanceof SqlitePersistError;
  }
  check('delete blob failure throws SqlitePersistError', deleteFailedWithPersistErr);
  loaded = await loadSavedGamesAsync();
  check('delete failure restores in-memory DB', loaded.length === 1 && loaded[0].id === 'game-1');
  await __resetSqliteForReload();
  loaded = await loadSavedGamesAsync();
  check('delete failure consistent after reload', loaded.length === 1 && loaded[0].id === 'game-1');

  // 4. Delete succeeds -> gone after reload (never resurrected)
  failBlobWrite = false;
  await saveGameRecordAsync(g2);
  await deleteSavedGameAsync('game-1');
  await __resetSqliteForReload();
  loaded = await loadSavedGamesAsync();
  check('successful delete stays deleted after reload', loaded.length === 1 && loaded[0].id === 'game-2');

  // 5. Clear fails on blob write -> rolls back memory and reload still has game-2
  failBlobWrite = true;
  let clearFailed = false;
  try {
    await clearSavedGamesAsync();
  } catch (err) {
    clearFailed = err instanceof SqlitePersistError;
  }
  check('clear blob failure throws SqlitePersistError', clearFailed);
  loaded = await loadSavedGamesAsync();
  check('clear failure restores in-memory DB', loaded.length === 1 && loaded[0].id === 'game-2');
  await __resetSqliteForReload();
  loaded = await loadSavedGamesAsync();
  check('clear failure consistent after reload', loaded.length === 1 && loaded[0].id === 'game-2');

  // 6. Clear succeeds -> 0 games after reload
  failBlobWrite = false;
  await clearSavedGamesAsync();
  await __resetSqliteForReload();
  loaded = await loadSavedGamesAsync();
  check('successful clear stays empty after reload', loaded.length === 0);

  // 7. Backup import: valid games + invalid tutor profile -> rejects BEFORE writing any games
  await saveGameRecordAsync(g1);
  const initialProfile = defaultTutorProfile();
  persistTutorProfile(initialProfile);

  const badProfileBackup = JSON.stringify({
    schemaVersion: 2,
    exportedAt: '2026-01-05T00:00:00.000Z',
    tutorProfile: {
      schemaVersion: 1,
      reviews: [{ lessonId: '', lessonVersion: 0, stageIndex: 99 }], // invalid record!
      confidenceLog: [],
      unlistedMovesLog: [],
      planGuesses: [],
    },
    savedGames: [g2, g3],
  });
  const badRes = await importFullBackupJson(badProfileBackup);
  check('backup with invalid review record rejected', !badRes.ok);
  await __resetSqliteForReload();
  loaded = await loadSavedGamesAsync();
  check('rejected backup wrote zero games', loaded.length === 1 && loaded[0].id === 'game-1');

  const badConfidenceBackup = JSON.stringify({
    schemaVersion: 2,
    exportedAt: '2026-01-05T00:00:00.000Z',
    tutorProfile: {
      schemaVersion: 1,
      reviews: [],
      confidenceLog: [{ id: 'c1', rating: 'extreme' }], // invalid rating & missing fields
      unlistedMovesLog: [],
      planGuesses: [],
    },
    savedGames: [g2],
  });
  const badConfRes = await importFullBackupJson(badConfidenceBackup);
  check('backup with invalid confidenceLog record rejected', !badConfRes.ok);
  loaded = await loadSavedGamesAsync();
  check('rejected confidenceLog backup wrote zero games', loaded.length === 1 && loaded[0].id === 'game-1');

  // 8. Backup import: valid bundle, but SQLite blob write fails -> neither games nor profile change
  const goodProfile = {
    ...defaultTutorProfile(),
    reviews: [
      {
        lessonId: 'basics-01',
        lessonVersion: 1,
        stageIndex: 1,
        nextDueIso: '2026-01-10T00:00:00.000Z',
        lastReviewedIso: '2026-01-07T00:00:00.000Z',
        streak: 2,
        totalPasses: 2,
        totalMisses: 0,
      },
    ],
  };
  const goodBackup = formatFullBackupJson(goodProfile, [g2, g3]);
  failBlobWrite = true;
  const blobFailImport = await importFullBackupJson(goodBackup);
  check('backup import fails cleanly on SQLite blob write failure', !blobFailImport.ok);
  await __resetSqliteForReload();
  loaded = await loadSavedGamesAsync();
  check('failed backup import preserved prior games', loaded.length === 1 && loaded[0].id === 'game-1');
  check('failed backup import preserved prior profile', loadTutorProfile().reviews.length === 0);

  // 9. Backup import: valid bundle, SQLite succeeds, localStorage fails -> SQLite rolled back!
  failBlobWrite = false;
  failLocalStorageSet = true;
  const lsFailImport = await importFullBackupJson(goodBackup);
  failLocalStorageSet = false;
  check('backup import fails cleanly when tutor profile persistence fails', !lsFailImport.ok);
  await __resetSqliteForReload();
  loaded = await loadSavedGamesAsync();
  check('backup import rolled back SQLite games on profile write failure', loaded.length === 1 && loaded[0].id === 'game-1');
  check('backup import preserved prior profile on profile write failure', loadTutorProfile().reviews.length === 0);

  // 10. Backup import: snapshot-read failure aborts import without modifying anything
  failNextRead = true;
  const snapFailImport = await importFullBackupJson(goodBackup);
  check(
    'backup import aborts when existing archive snapshot fails',
    !snapFailImport.ok && !snapFailImport.recoveryRequired && snapFailImport.error.includes('snapshot')
  );
  loaded = await loadSavedGamesAsync();
  check('snapshot-aborted backup preserved prior games', loaded.length === 1 && loaded[0].id === 'game-1');
  check('snapshot-aborted backup preserved prior profile', loadTutorProfile().reviews.length === 0);

  // 11. Backup import: rollback failure surfaces distinct recoveryRequired error
  // First write (saveManyGameRecordsAsync) succeeds; second write (rollback) fails!
  failLocalStorageSet = true;
  failBlobWriteOnCount = blobWriteCount + 2;
  const rollbackFailImport = await importFullBackupJson(goodBackup);
  failLocalStorageSet = false;
  failBlobWriteOnCount = -1;
  check(
    'backup import surfaces recoveryRequired when rollback fails',
    !rollbackFailImport.ok && rollbackFailImport.recoveryRequired === true && rollbackFailImport.error.includes('Recovery required')
  );

  // Reset back to game-1 cleanly for subsequent tests
  await clearSavedGamesAsync();
  await saveGameRecordAsync(g1);
  persistTutorProfile(defaultTutorProfile());

  // 12. Backup import: valid bundle succeeds -> both games and profile persisted after reload
  const okImport = await importFullBackupJson(goodBackup);
  check('valid backup import succeeds', okImport.ok && okImport.importedGames === 2);
  await __resetSqliteForReload();
  loaded = await loadSavedGamesAsync();
  check('valid backup games persisted after reload', loaded.length === 3);
  check('valid backup profile persisted', loadTutorProfile().reviews.length === 1 && loadTutorProfile().reviews[0].lessonId === 'basics-01');

  // 13. Fallback reconciliation with localStorage completely unavailable:
  // SQLite goes unavailable, localStorage throws on every call, user deletes in fallback
  // (durable IndexedDB dirty marker is recorded), app reloads, SQLite returns with stale
  // 3-game blob -> reconciles from fallback archive so deleted games do NOT resurrect.
  sqliteDown = true;
  failLocalStorageAll = true;
  await __resetSqliteForReload();
  fallbackMirror = [g2];
  await deleteSavedGameAsync('game-1');
  check('durable IDB dirty marker set despite localStorage failure', idbMeta.fallbackDirty === true);
  // Full reload with SQLite back online (localStorage still unavailable)
  sqliteDown = false;
  await __resetSqliteForReload();
  loaded = await loadSavedGamesAsync();
  failLocalStorageAll = false;
  check(
    'SQLite reconciles from fallback archive even when localStorage failed',
    loaded.length === 1 && loaded[0].id === 'game-2' && idbMeta.fallbackDirty === false,
    `got ${loaded.map((g) => g.id).join(',')}, dirty=${idbMeta.fallbackDirty}`
  );

  __setSqliteTestHooks(null);
  __setIdbMetaTestHooks(null);

  if (failures > 0) {
    console.error(`${failures} storage check(s) failed`);
    process.exit(1);
  }
  console.log('All storage & backup recovery checks passed');
}

void main();
