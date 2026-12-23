import { openDatabaseAsync } from "expo-sqlite";
import Storage from "expo-sqlite/kv-store";

import { createPageStore } from "./page-store";

/**
 * Pages saved for offline use have a file of their own, which Android's cloud backup leaves out
 * (plugins/with-backup-rules.ts): above 25 MB Android stops backing up an app, and the list matters more.
 */
const store = createPageStore(async () => await openDatabaseAsync("ikuzo-pages.db"));

/** Room for the pages of about 400 popular shows with their casts. */
const MAX_SIZE = 50_000_000;

/** Up to v0.1.74 pages were kept between the settings, in expo-sqlite's key-value file. */
const OLD_FILE = "ExpoSQLiteStorage";
const OLD_KEYS = ["ikuzo-page-", "anidb:anime:"];
/** Free space in the old file worth giving back, in SQLite's pages of 4 KB. */
const WORTH_SHRINKING = 250;

/** Old pages may still be waiting to be moved. */
let moving = true;

const moveOldPages = async (): Promise<void> => {
  const keys = await Storage.getAllKeys();
  for (const key of keys.filter((name) => OLD_KEYS.some((prefix) => name.startsWith(prefix)))) {
    // One at a time, so what the user is doing meanwhile does not wait for it.
    // oxlint-disable-next-line no-await-in-loop
    const value = await Storage.getItem(key);
    if (value !== null) {
      // oxlint-disable-next-line no-await-in-loop
      await store.adopt(key, value);
    }
    // oxlint-disable-next-line no-await-in-loop
    await Storage.removeItem(key);
  }
  moving = false;
  // Deleting leaves the file as large as it was, and the backup counts files.
  const old = await openDatabaseAsync(OLD_FILE);
  const free = await old.getFirstAsync<{ freelist_count: number }>("PRAGMA freelist_count");
  if ((free?.freelist_count ?? 0) > WORTH_SHRINKING) {
    await old.execAsync("VACUUM");
  }
};

/** Storage for saved pages (see pages.web.ts for the browser). */
export const pages = {
  getItem: async (key: string): Promise<string | null> =>
    (await store.getItem(key)) ?? (moving ? await Storage.getItem(key) : null),
  removeItem: async (key: string): Promise<void> => {
    await store.removeItem(key);
    if (moving) {
      await Storage.removeItem(key);
    }
  },
  setItem: store.setItem,
};

/** Housekeeping, for a quiet moment after the app has started. */
export const tidyPages = async (): Promise<void> => {
  try {
    await moveOldPages();
    await store.prune(MAX_SIZE);
  } catch {
    // Tried again the next time the app starts.
  }
};
