// SQLite (sql.js WASM, self-hosted) primary store with IndexedDB fallback.
// The SQLite database file is persisted as a blob in IndexedDB so the PWA
// stays fully offline; if sql.js fails to load, callers fall back to the
// plain IndexedDB store in storageDb.ts.

import type { Database } from 'sql.js';
import type { SavedGameRecord } from './storage';
import { idbLoadSavedGames } from './storageDb';
import type { PlanGuessRecord } from './tutorStore';
import { loadWasmEngine } from './wasmBridge';

interface RustStatement {
  sql: string;
  params: string[];
}

/** Statements come from Rust (chess-store) when WASM is available. */
async function rustStatement(
  op: string,
  payload: unknown,
  fallback: RustStatement
): Promise<RustStatement> {
  try {
    const wasm = await loadWasmEngine();
    if (wasm?.store_statement_json) {
      return JSON.parse(
        wasm.store_statement_json(op, JSON.stringify(payload ?? {}))
      ) as RustStatement;
    }
  } catch {
    // fall through to local statement
  }
  return fallback;
}

const BLOB_DB = 'kingcraft_sqlite_blob';
const BLOB_STORE = 'dbfile';
const BLOB_KEY = 'kingcraft.sqlite3';

let dbPromise: Promise<Database | null> | null = null;
let persistTimer: number | null = null;

function openBlobDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const req = indexedDB.open(BLOB_DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(BLOB_STORE)) {
          req.result.createObjectStore(BLOB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function loadBlob(): Promise<Uint8Array | null> {
  const idb = await openBlobDb();
  if (!idb) return null;
  return new Promise((resolve) => {
    try {
      const req = idb.transaction(BLOB_STORE, 'readonly').objectStore(BLOB_STORE).get(BLOB_KEY);
      req.onsuccess = () =>
        resolve(req.result instanceof Uint8Array ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveBlob(bytes: Uint8Array): Promise<void> {
  const idb = await openBlobDb();
  if (!idb) throw new Error('sqlite blob store unavailable');
  await new Promise<void>((resolve, reject) => {
    try {
      const tx = idb.transaction(BLOB_STORE, 'readwrite');
      tx.objectStore(BLOB_STORE).put(bytes, BLOB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('sqlite blob write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('sqlite blob write aborted'));
    } catch (err) {
      reject(err instanceof Error ? err : new Error('sqlite blob write failed'));
    }
  });
}

/** Awaited durable flush: resolves only after the DB blob is persisted. */
export async function flushSqlitePersist(db: Database): Promise<void> {
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  await saveBlob(db.export());
}

function schedulePersist(db: Database): void {
  if (persistTimer !== null) window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    void saveBlob(db.export()).catch(() => {
      // Debounced background flush; awaited flushes surface errors to callers.
    });
  }, 250);
}

async function initDb(): Promise<Database | null> {
  try {
    const { default: initSqlJs } = await import('sql.js');
    const SQL = await initSqlJs({ locateFile: () => `${import.meta.env.BASE_URL}sql-wasm.wasm` });
    const blob = await loadBlob();
    const db = blob ? new SQL.Database(blob) : new SQL.Database();
    const schema = await rustStatement('schema', {}, {
      sql: `CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, played_at TEXT NOT NULL, level_id TEXT, result TEXT, json TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS idx_games_played_at ON games(played_at DESC);
            CREATE TABLE IF NOT EXISTS analysis_cache (game_id TEXT PRIMARY KEY, updated_at TEXT NOT NULL, json TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);`,
      params: [],
    });
    db.run(schema.sql);
    schedulePersist(db);
    // One-time migration from the plain IndexedDB store.
    const countRow = db.exec('SELECT COUNT(*) FROM games')[0]?.values[0]?.[0];
    if (countRow === 0) {
      const legacy = await idbLoadSavedGames().catch(() => []);
      if (legacy.length > 0) {
        db.run('BEGIN');
        for (const rec of legacy) await insertGame(db, rec);
        db.run('COMMIT');
        schedulePersist(db);
      }
    }
    return db;
  } catch {
    return null;
  }
}

export function getSqliteDb(): Promise<Database | null> {
  if (!dbPromise) dbPromise = initDb();
  return dbPromise;
}

export async function sqliteAvailable(): Promise<boolean> {
  return (await getSqliteDb()) !== null;
}

async function insertGame(db: Database, rec: SavedGameRecord): Promise<void> {
  const statement = await rustStatement('save_game', rec, {
    sql: 'INSERT OR REPLACE INTO games (id, played_at, level_id, result, json) VALUES (?, ?, ?, ?, ?)',
    params: [rec.id, rec.playedAt, rec.levelId, rec.result, JSON.stringify(rec)],
  });
  db.run(statement.sql, statement.params);
}

function readGames(db: Database): SavedGameRecord[] {
  const rows = db.exec('SELECT json FROM games ORDER BY played_at DESC')[0]?.values ?? [];
  const games: SavedGameRecord[] = [];
  for (const row of rows) {
    try {
      games.push(JSON.parse(row[0] as string) as SavedGameRecord);
    } catch {
      // skip corrupt row
    }
  }
  return games;
}

export async function sqliteLoadSavedGames(): Promise<SavedGameRecord[]> {
  const db = await getSqliteDb();
  if (!db) throw new Error('sqlite unavailable');
  return readGames(db);
}

export async function sqliteSaveGameRecord(
  record: SavedGameRecord
): Promise<SavedGameRecord[]> {
  const db = await getSqliteDb();
  if (!db) throw new Error('sqlite unavailable');
  await insertGame(db, record);
  await flushSqlitePersist(db);
  return readGames(db);
}

export async function sqliteSaveManyGameRecords(
  records: SavedGameRecord[]
): Promise<SavedGameRecord[]> {
  const db = await getSqliteDb();
  if (!db) throw new Error('sqlite unavailable');
  db.run('BEGIN');
  try {
    for (const rec of records) await insertGame(db, rec);
    db.run('COMMIT');
  } catch (err) {
    try { db.run('ROLLBACK'); } catch { /* already rolled back */ }
    throw err;
  }
  await flushSqlitePersist(db);
  return readGames(db);
}

export async function sqliteUpdateSavedGamePlanGuess(
  gameId: string,
  guess: PlanGuessRecord
): Promise<SavedGameRecord[]> {
  const db = await getSqliteDb();
  if (!db) throw new Error('sqlite unavailable');
  const games = readGames(db);
  const rec = games.find((g) => g.id === gameId);
  if (rec) {
    await insertGame(db, { ...rec, planGuess: guess });
    await flushSqlitePersist(db);
  }
  return readGames(db);
}

export async function sqliteDeleteSavedGame(gameId: string): Promise<SavedGameRecord[]> {
  const db = await getSqliteDb();
  if (!db) throw new Error('sqlite unavailable');
  db.run('DELETE FROM games WHERE id = ?', [gameId]);
  await flushSqlitePersist(db);
  return readGames(db);
}

export async function sqliteClearSavedGames(): Promise<void> {
  const db = await getSqliteDb();
  if (!db) throw new Error('sqlite unavailable');
  db.run('DELETE FROM games');
  await flushSqlitePersist(db);
}

export async function sqliteGetSavedGamesCount(): Promise<number> {
  const db = await getSqliteDb();
  if (!db) throw new Error('sqlite unavailable');
  return Number(db.exec('SELECT COUNT(*) FROM games')[0]?.values[0]?.[0] ?? 0);
}

export async function sqliteGetAnalysisCache<T = unknown>(
  gameId: string
): Promise<T | null> {
  const db = await getSqliteDb();
  if (!db) throw new Error('sqlite unavailable');
  const stmt = db.prepare('SELECT json FROM analysis_cache WHERE game_id = ?');
  stmt.bind([gameId]);
  let result: T | null = null;
  if (stmt.step()) {
    try {
      result = JSON.parse(stmt.getAsObject().json as string) as T;
    } catch {
      result = null;
    }
  }
  stmt.free();
  return result;
}

export async function sqlitePutAnalysisCache<T = unknown>(
  gameId: string,
  payload: T
): Promise<void> {
  const db = await getSqliteDb();
  if (!db) throw new Error('sqlite unavailable');
  db.run(
    'INSERT OR REPLACE INTO analysis_cache (game_id, updated_at, json) VALUES (?, ?, ?)',
    [gameId, new Date().toISOString(), JSON.stringify(payload)]
  );
  await flushSqlitePersist(db);
}

/** Downloadable .sqlite3 file of the whole database. */
export async function exportSqliteFile(): Promise<Uint8Array | null> {
  const db = await getSqliteDb();
  return db ? db.export() : null;
}
