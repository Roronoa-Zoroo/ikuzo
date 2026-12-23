/** The part of an expo-sqlite database the page store uses (tests run it on Node's SQLite). */
export interface PageDatabase {
  execAsync: (sql: string) => Promise<void>;
  getFirstAsync: <T>(sql: string, ...params: (string | number)[]) => Promise<T | null>;
  runAsync: (sql: string, ...params: (string | number)[]) => Promise<unknown>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// `value` comes last: SQLite then reads the size and date of a page without reading the page.
const SCHEMA = `
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS pages (
    key TEXT PRIMARY KEY NOT NULL, size INTEGER NOT NULL, used_at INTEGER NOT NULL, value TEXT NOT NULL
  );
`;
const PUT = "INSERT OR REPLACE INTO pages (key, size, used_at, value) VALUES (?, ?, ?, ?)";
const ADOPT = "INSERT OR IGNORE INTO pages (key, size, used_at, value) VALUES (?, ?, ?, ?)";
/** Keeps the pages used last, as many as fit. */
const PRUNE = `
  DELETE FROM pages WHERE key IN (
    SELECT key FROM (SELECT key, SUM(size) OVER (ORDER BY used_at DESC, key) AS total FROM pages) WHERE total > ?
  )`;

/**
 * Pages saved for offline use, up to a total size; the ones not opened for longest make room.
 * It is only a cache: when storage fails, a page simply counts as not saved.
 */
export const createPageStore = (open: () => Promise<PageDatabase>) => {
  let opening: Promise<PageDatabase> | undefined;

  const database = async (): Promise<PageDatabase> => {
    opening ??= (async () => {
      const db = await open();
      await db.execAsync(SCHEMA);
      return db;
    })();
    try {
      return await opening;
    } catch (error) {
      opening = undefined;
      throw error;
    }
  };

  const run = async (sql: string, ...params: (string | number)[]): Promise<void> => {
    const db = await database();
    await db.runAsync(sql, ...params);
  };

  return {
    /** Takes over a page saved elsewhere, unless there is a newer copy here. */
    adopt: async (key: string, value: string): Promise<void> => {
      await run(ADOPT, key, value.length, Date.now(), value);
    },
    getItem: async (key: string): Promise<string | null> => {
      try {
        const db = await database();
        const row = await db.getFirstAsync<{ value: string }>("SELECT value FROM pages WHERE key = ?", key);
        if (row === null) {
          return null;
        }
        // Once a day is precise enough, and saves a write each time a page opens.
        const now = Date.now();
        void run("UPDATE pages SET used_at = ? WHERE key = ? AND used_at < ?", now, key, now - DAY_MS).catch(() => {
          // The page only looks less recent than it is.
        });
        return row.value;
      } catch {
        return null;
      }
    },
    /** Removes the pages not used for longest until the rest fits in `maxSize` characters. */
    prune: async (maxSize: number): Promise<void> => {
      await run(PRUNE, maxSize);
    },
    removeItem: async (key: string): Promise<void> => {
      try {
        await run("DELETE FROM pages WHERE key = ?", key);
      } catch {
        // It is replaced or pruned later.
      }
    },
    setItem: async (key: string, value: string): Promise<void> => {
      try {
        await run(PUT, key, value.length, Date.now(), value);
      } catch {
        // Not saved for offline use; the page itself is on screen.
      }
    },
  };
};
