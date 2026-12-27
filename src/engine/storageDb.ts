import type { SavedGameRecord } from './storage';
import type { PlanGuessRecord } from './tutorStore';

const DB_NAME = 'kingcraft_offline_db';
const DB_VERSION = 1;
const STORE_GAMES = 'games';
const STORE_ANALYSIS = 'analysisCache';
const LEGACY_LOCAL_STORAGE_KEY = 'kingcraft_local_games_v1';
const MIGRATION_FLAG_KEY = 'kingcraft_idb_migrated_v1';

export interface AnalysisCacheEntry<T = unknown> {
  gameId: string;
  updatedAt: string;
  payload: T;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let migrationDone = false;

function isValidGameRecord(item: unknown): item is SavedGameRecord {
  if (!item || typeof item !== 'object') return false;
  const rec = item as Partial<SavedGameRecord>;
  return (
    typeof rec.id === 'string' &&
    typeof rec.pgn === 'string' &&
    typeof rec.result === 'string'
  );
}

function readLegacyLocalStorage(): SavedGameRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidGameRecord);
  } catch {
    return [];
  }
}

function writeLegacyLocalStorage(games: SavedGameRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LEGACY_LOCAL_STORAGE_KEY, JSON.stringify(games.slice(0, 50)));
  } catch {
    // Ignore storage quota errors in restricted/private environments
  }
}

function sortNewestFirst(games: SavedGameRecord[]): SavedGameRecord[] {
  return [...games].sort((a, b) => (b.playedAt || '').localeCompare(a.playedAt || ''));
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }

    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_GAMES)) {
          const store = db.createObjectStore(STORE_GAMES, { keyPath: 'id' });
          store.createIndex('playedAt', 'playedAt', { unique: false });
          store.createIndex('levelId', 'levelId', { unique: false });
          store.createIndex('result', 'result', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_ANALYSIS)) {
          db.createObjectStore(STORE_ANALYSIS, { keyPath: 'gameId' });
        }
      };

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

async function ensureLegacyMigration(db: IDBDatabase): Promise<void> {
  if (migrationDone) return;
  migrationDone = true;

  try {
    const alreadyMigrated =
      typeof window !== 'undefined' && window.localStorage.getItem(MIGRATION_FLAG_KEY) === '1';
    if (alreadyMigrated) return;

    const legacyGames = readLegacyLocalStorage();
    if (legacyGames.length > 0) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_GAMES, 'readwrite');
        const store = tx.objectStore(STORE_GAMES);
        for (const rec of legacyGames) {
          store.put(rec);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    }

    if (typeof window !== 'undefined') {
      window.localStorage.setItem(MIGRATION_FLAG_KEY, '1');
    }
  } catch {
    // Non-fatal; fallback stays intact
  }
}

async function getReadyDb(): Promise<IDBDatabase | null> {
  const db = await openDatabase();
  if (!db) return null;
  await ensureLegacyMigration(db);
  return db;
}

export async function idbLoadSavedGames(): Promise<SavedGameRecord[]> {
  const db = await getReadyDb();
  if (!db) return sortNewestFirst(readLegacyLocalStorage());

  return new Promise<SavedGameRecord[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_GAMES, 'readonly');
      const req = tx.objectStore(STORE_GAMES).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? req.result.filter(isValidGameRecord) : [];
        resolve(sortNewestFirst(list));
      };
      req.onerror = () => resolve(sortNewestFirst(readLegacyLocalStorage()));
    } catch {
      resolve(sortNewestFirst(readLegacyLocalStorage()));
    }
  });
}

export async function idbSaveGameRecord(record: SavedGameRecord): Promise<SavedGameRecord[]> {
  const db = await getReadyDb();
  if (!db) {
    const existing = readLegacyLocalStorage();
    const next = sortNewestFirst([record, ...existing.filter((g) => g.id !== record.id)]);
    writeLegacyLocalStorage(next);
    return next;
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_GAMES, 'readwrite');
      tx.objectStore(STORE_GAMES).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });

  return idbLoadSavedGames();
}

export async function idbSaveManyGameRecords(
  records: SavedGameRecord[]
): Promise<SavedGameRecord[]> {
  const valid = records.filter(isValidGameRecord);
  if (valid.length === 0) return idbLoadSavedGames();

  const db = await getReadyDb();
  if (!db) {
    const existing = readLegacyLocalStorage();
    const map = new Map<string, SavedGameRecord>();
    for (const g of existing) map.set(g.id, g);
    for (const g of valid) map.set(g.id, g);
    const next = sortNewestFirst(Array.from(map.values()));
    writeLegacyLocalStorage(next);
    return next;
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_GAMES, 'readwrite');
      const store = tx.objectStore(STORE_GAMES);
      for (const rec of valid) {
        store.put(rec);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });

  return idbLoadSavedGames();
}

export async function idbUpdateSavedGamePlanGuess(
  gameId: string,
  guess: PlanGuessRecord
): Promise<SavedGameRecord[]> {
  const db = await getReadyDb();
  if (!db) {
    const existing = readLegacyLocalStorage();
    const next = existing.map((g) => (g.id === gameId ? { ...g, planGuess: guess } : g));
    writeLegacyLocalStorage(next);
    return sortNewestFirst(next);
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_GAMES, 'readwrite');
      const store = tx.objectStore(STORE_GAMES);
      const getReq = store.get(gameId);
      getReq.onsuccess = () => {
        const existing = getReq.result;
        if (isValidGameRecord(existing)) {
          store.put({ ...existing, planGuess: guess });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });

  return idbLoadSavedGames();
}

export async function idbDeleteSavedGame(gameId: string): Promise<SavedGameRecord[]> {
  const db = await getReadyDb();
  if (!db) {
    const next = readLegacyLocalStorage().filter((g) => g.id !== gameId);
    writeLegacyLocalStorage(next);
    return sortNewestFirst(next);
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_GAMES, STORE_ANALYSIS], 'readwrite');
      tx.objectStore(STORE_GAMES).delete(gameId);
      tx.objectStore(STORE_ANALYSIS).delete(gameId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });

  return idbLoadSavedGames();
}

export async function idbClearSavedGames(): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }

  const db = await getReadyDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_GAMES, STORE_ANALYSIS], 'readwrite');
      tx.objectStore(STORE_GAMES).clear();
      tx.objectStore(STORE_ANALYSIS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function idbGetSavedGamesCount(): Promise<number> {
  const db = await getReadyDb();
  if (!db) return readLegacyLocalStorage().length;

  return new Promise<number>((resolve) => {
    try {
      const tx = db.transaction(STORE_GAMES, 'readonly');
      const req = tx.objectStore(STORE_GAMES).count();
      req.onsuccess = () => resolve(typeof req.result === 'number' ? req.result : 0);
      req.onerror = () => resolve(readLegacyLocalStorage().length);
    } catch {
      resolve(readLegacyLocalStorage().length);
    }
  });
}

export async function idbGetAnalysisCache<T = unknown>(gameId: string): Promise<T | null> {
  const db = await getReadyDb();
  if (!db) return null;

  return new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_ANALYSIS, 'readonly');
      const req = tx.objectStore(STORE_ANALYSIS).get(gameId);
      req.onsuccess = () => {
        const entry = req.result as AnalysisCacheEntry<T> | undefined;
        resolve(entry ? entry.payload : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbPutAnalysisCache<T = unknown>(
  gameId: string,
  payload: T
): Promise<void> {
  const db = await getReadyDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_ANALYSIS, 'readwrite');
      const entry: AnalysisCacheEntry<T> = {
        gameId,
        updatedAt: new Date().toISOString(),
        payload,
      };
      tx.objectStore(STORE_ANALYSIS).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
