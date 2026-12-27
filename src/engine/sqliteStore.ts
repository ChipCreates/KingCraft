// SQLite (sql.js WASM, self-hosted) primary store with IndexedDB fallback.
// The SQLite database file is persisted as a blob in IndexedDB so the PWA
// stays fully offline; if sql.js fails to load, callers fall back to the
// plain IndexedDB store in storageDb.ts.
//
// Durability & recovery contract:
// - `SqliteUnavailableError` means sql.js could not initialize (fallback allowed).
// - `SqlitePersistError` means SQLite IS authoritative, a mutation ran, and
//   durable blob persistence failed: the in-memory SQLite database is restored
//   to its pre-mutation snapshot so memory and durable storage never diverge,
//   and the error is surfaced (never silently diverted to a split-brain fallback).
// - If mutations ever ran in fallback mode while SQLite was unavailable, a
//   reconciliation flag ensures the next SQLite startup mirrors the fallback
//   archive before becoming authoritative again.

import type { Database } from 'sql.js';
import type { SavedGameRecord } from './storage';
import { idbLoadSavedGames } from './storageDb';
import type { PlanGuessRecord } from './tutorStore';
import { loadWasmEngine } from './wasmBridge';

type SqlJsStatic = Awaited<ReturnType<typeof import('sql.js')['default']>>;

export class SqliteUnavailableError extends Error {
  constructor(message = 'sqlite unavailable') {
    super(message);
    this.name = 'SqliteUnavailableError';
  }
}

export class SqlitePersistError extends Error {
  constructor(message = 'sqlite durable persist failed') {
    super(message);
    this.name = 'SqlitePersistError';
  }
}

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
const FALLBACK_DIRTY_KEY = 'kingcraft_sqlite_fallback_dirty_v1';

export interface SqliteTestHooks {
  loadBlob?: () => Promise<Uint8Array | null>;
  saveBlob?: (bytes: Uint8Array) => Promise<void>;
  initSqlJs?: () => Promise<SqlJsStatic>;
  loadFallbackGames?: () => Promise<SavedGameRecord[]>;
}

let testHooks: SqliteTestHooks | null = null;
let fallbackDirtyMemory = false;

let sqlModule: SqlJsStatic | null = null;
let dbPromise: Promise<Database | null> | null = null;
let persistTimer: number | null = null;

/** Mark that mutations ran in IndexedDB fallback mode while SQLite was unavailable. */
export function markSqliteFallbackDirty(): void {
  fallbackDirtyMemory = true;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(FALLBACK_DIRTY_KEY, '1');
    } catch {
      // ignore
    }
  }
}

function isFallbackDirty(): boolean {
  if (fallbackDirtyMemory) return true;
  if (typeof window !== 'undefined') {
    try {
      return window.localStorage.getItem(FALLBACK_DIRTY_KEY) === '1';
    } catch {
      return false;
    }
  }
  return false;
}

function clearFallbackDirty(): void {
  fallbackDirtyMemory = false;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(FALLBACK_DIRTY_KEY);
    } catch {
      // ignore
    }
  }
}

/** Test-only hook to inject simulated blob persistence, reload, or sql.js init. */
export function __setSqliteTestHooks(hooks: SqliteTestHooks | null): void {
  testHooks = hooks;
}

/** Test-only helper: closes the in-memory DB and clears cached init state to simulate a full reload. */
export async function __resetSqliteForReload(): Promise<void> {
  if (persistTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (dbPromise) {
    const existing = await dbPromise.catch(() => null);
    try {
      existing?.close();
    } catch {
      // ignore
    }
  }
  dbPromise = null;
}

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
  if (testHooks?.loadBlob) return testHooks.loadBlob();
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
  if (testHooks?.saveBlob) {
    await testHooks.saveBlob(bytes);
    return;
  }
  const idb = await openBlobDb();
  if (!idb) throw new SqlitePersistError('sqlite blob store unavailable');
  await new Promise<void>((resolve, reject) => {
    try {
      const tx = idb.transaction(BLOB_STORE, 'readwrite');
      tx.objectStore(BLOB_STORE).put(bytes, BLOB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(new SqlitePersistError(tx.error?.message ?? 'sqlite blob write failed'));
      tx.onabort = () => reject(new SqlitePersistError(tx.error?.message ?? 'sqlite blob write aborted'));
    } catch (err) {
      reject(new SqlitePersistError(err instanceof Error ? err.message : 'sqlite blob write failed'));
    }
  });
}

/** Awaited durable flush: resolves only after the DB blob is persisted. */
export async function flushSqlitePersist(db: Database): Promise<void> {
  if (persistTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    await saveBlob(db.export());
  } catch (err) {
    if (err instanceof SqlitePersistError) throw err;
    throw new SqlitePersistError(err instanceof Error ? err.message : 'sqlite blob write failed');
  }
}

function schedulePersist(db: Database): void {
  if (typeof window === 'undefined') return;
  if (persistTimer !== null) window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    void saveBlob(db.export()).catch(() => {
      // Debounced background flush; awaited flushes surface errors to callers.
    });
  }, 250);
}

async function initDb(): Promise<Database | null> {
  try {
    const SQL = testHooks?.initSqlJs
      ? await testHooks.initSqlJs()
      : await (async () => {
          const { default: initSqlJs } = await import('sql.js');
          const baseUrl =
            typeof import.meta !== 'undefined' &&
            (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL
              ? (import.meta as { env?: { BASE_URL?: string } }).env!.BASE_URL!
              : '/';
          return initSqlJs({ locateFile: () => `${baseUrl}sql-wasm.wasm` });
        })();
    sqlModule = SQL;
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

    const loadFallback = testHooks?.loadFallbackGames ?? idbLoadSavedGames;
    const dirty = isFallbackDirty();
    const countRow = Number(db.exec('SELECT COUNT(*) FROM games')[0]?.values[0]?.[0] ?? 0);

    if (dirty) {
      // Reconcile from authoritative fallback archive before SQLite resumes authority.
      const fallbackGames = await loadFallback();
      db.run('BEGIN');
      try {
        db.run('DELETE FROM games');
        for (const rec of fallbackGames) await insertGame(db, rec);
        db.run('COMMIT');
      } catch (err) {
        try { db.run('ROLLBACK'); } catch { /* already rolled back */ }
        throw err;
      }
      await flushSqlitePersist(db);
      clearFallbackDirty();
    } else if (countRow === 0) {
      // One-time migration from the plain IndexedDB store.
      const legacy = await loadFallback().catch(() => []);
      if (legacy.length > 0) {
        db.run('BEGIN');
        try {
          for (const rec of legacy) await insertGame(db, rec);
          db.run('COMMIT');
        } catch (err) {
          try { db.run('ROLLBACK'); } catch { /* already rolled back */ }
          throw err;
        }
        await flushSqlitePersist(db).catch(() => {
          schedulePersist(db);
        });
      }
    } else if (!blob) {
      schedulePersist(db);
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

async function requireDb(): Promise<Database> {
  const db = await getSqliteDb();
  if (!db) throw new SqliteUnavailableError();
  return db;
}

/**
 * Executes a SQLite mutation and durably persists the resulting database blob.
 * If either the SQL mutation or the durable blob write fails, the in-memory
 * SQLite database is restored to its exact pre-mutation snapshot so memory and
 * persisted storage never diverge.
 */
async function runDurableMutation<T>(
  mutate: (db: Database) => Promise<T> | T
): Promise<T> {
  const db = await requireDb();
  const priorBytes = db.export();
  let result: T;
  try {
    result = await mutate(db);
    await flushSqlitePersist(db);
    return result;
  } catch (err) {
    // Restore exact prior in-memory database state so failed mutations
    // cannot leave memory out of sync with the persisted blob.
    if (sqlModule) {
      try {
        const restored = new sqlModule.Database(priorBytes);
        try { db.close(); } catch { /* ignore */ }
        dbPromise = Promise.resolve(restored);
      } catch {
        // If restoration somehow fails, drop cached dbPromise so next call reloads blob.
        dbPromise = null;
      }
    } else {
      dbPromise = null;
    }
    throw err;
  }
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
  const db = await requireDb();
  return readGames(db);
}

export async function sqliteSaveGameRecord(
  record: SavedGameRecord
): Promise<SavedGameRecord[]> {
  return runDurableMutation(async (db) => {
    await insertGame(db, record);
    return readGames(db);
  });
}

export async function sqliteSaveManyGameRecords(
  records: SavedGameRecord[]
): Promise<SavedGameRecord[]> {
  return runDurableMutation(async (db) => {
    db.run('BEGIN');
    try {
      for (const rec of records) await insertGame(db, rec);
      db.run('COMMIT');
    } catch (err) {
      try { db.run('ROLLBACK'); } catch { /* already rolled back */ }
      throw err;
    }
    return readGames(db);
  });
}

export async function sqliteReplaceAllGameRecords(
  records: SavedGameRecord[]
): Promise<SavedGameRecord[]> {
  return runDurableMutation(async (db) => {
    db.run('BEGIN');
    try {
      db.run('DELETE FROM games');
      for (const rec of records) await insertGame(db, rec);
      db.run('COMMIT');
    } catch (err) {
      try { db.run('ROLLBACK'); } catch { /* already rolled back */ }
      throw err;
    }
    return readGames(db);
  });
}

export async function sqliteUpdateSavedGamePlanGuess(
  gameId: string,
  guess: PlanGuessRecord
): Promise<SavedGameRecord[]> {
  return runDurableMutation(async (db) => {
    const games = readGames(db);
    const rec = games.find((g) => g.id === gameId);
    if (rec) {
      await insertGame(db, { ...rec, planGuess: guess });
    }
    return readGames(db);
  });
}

export async function sqliteDeleteSavedGame(gameId: string): Promise<SavedGameRecord[]> {
  return runDurableMutation((db) => {
    db.run('DELETE FROM games WHERE id = ?', [gameId]);
    db.run('DELETE FROM analysis_cache WHERE game_id = ?', [gameId]);
    return readGames(db);
  });
}

export async function sqliteClearSavedGames(): Promise<void> {
  await runDurableMutation((db) => {
    db.run('DELETE FROM games');
    db.run('DELETE FROM analysis_cache');
  });
}

export async function sqliteGetSavedGamesCount(): Promise<number> {
  const db = await requireDb();
  return Number(db.exec('SELECT COUNT(*) FROM games')[0]?.values[0]?.[0] ?? 0);
}

export async function sqliteGetAnalysisCache<T = unknown>(
  gameId: string
): Promise<T | null> {
  const db = await requireDb();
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
  await runDurableMutation((db) => {
    db.run(
      'INSERT OR REPLACE INTO analysis_cache (game_id, updated_at, json) VALUES (?, ?, ?)',
      [gameId, new Date().toISOString(), JSON.stringify(payload)]
    );
  });
}

/** Downloadable .sqlite3 file of the whole database. */
export async function exportSqliteFile(): Promise<Uint8Array | null> {
  const db = await getSqliteDb();
  return db ? db.export() : null;
}
