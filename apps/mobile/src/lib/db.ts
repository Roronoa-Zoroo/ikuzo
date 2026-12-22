import type { AnimeSummary } from "@ikuzo/anime/types";
import { createCollection } from "@tanstack/react-db";

import { kv } from "./kv";
import { DEFAULT_SETTINGS, WATCH_STATUSES } from "./library-types";
import type {
  FavoriteCharacter,
  LegacyNote,
  LibraryEntry,
  Note,
  SavedAnime,
  SettingsRow,
  WatchStatus,
} from "./library-types";
import { persistedOptions } from "./persistence";

/** The user's library, stored with TanStack DB (SQLite on the phone). */
export const entriesCollection = createCollection(persistedOptions<LibraryEntry>("library-entries", (e) => e.key));
export const bookmarksCollection = createCollection(persistedOptions<SavedAnime>("library-bookmarks", (b) => b.key));
export const favoriteShowsCollection = createCollection(
  persistedOptions<SavedAnime>("library-favorite-shows", (f) => f.key)
);
export const favoriteCharactersCollection = createCollection(
  persistedOptions<FavoriteCharacter>("library-favorite-characters", (f) => f.key)
);
export const settingsCollection = createCollection(persistedOptions<SettingsRow>("settings", (s) => s.id));
export const notesCollection = createCollection(persistedOptions<Note>("library-notes", (n) => n.id));

export const SETTINGS_ID = "settings";

const ALL = [
  entriesCollection,
  bookmarksCollection,
  favoriteShowsCollection,
  favoriteCharactersCollection,
  settingsCollection,
  notesCollection,
] as const;

/** Adds the indexed id fields to an entry whose show snapshot changed. */
export const withIdFields = (entry: LibraryEntry): LibraryEntry => ({
  ...entry,
  anilistId: entry.anime.ids.anilist,
  malId: entry.anime.ids.mal,
});

// ── Legacy data (versions before TanStack DB kept everything in one zustand blob) ──

const LEGACY_KEY = "ikuzo-library";
const MIGRATED_KEY = "ikuzo-db-migrated";

interface LegacyState {
  entries?: Record<string, Omit<LibraryEntry, "malId" | "anilistId">>;
  bookmarks?: Record<string, { anime: AnimeSummary; addedAt: number }>;
  favoriteShows?: Record<string, { anime: AnimeSummary; addedAt: number }>;
  favoriteCharacters?: Record<string, FavoriteCharacter>;
  settings?: Partial<SettingsRow>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const isStatus = (value: unknown): value is WatchStatus =>
  typeof value === "string" && (WATCH_STATUSES as readonly string[]).includes(value);

const isAnime = (value: unknown): value is AnimeSummary =>
  isRecord(value) &&
  (value.source === "mal" || value.source === "anilist") &&
  typeof value.id === "number" &&
  typeof value.title === "string" &&
  isRecord(value.ids);

const toStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** A show from untrusted JSON: its lists always exist, because search and Stats loop over them. */
const parseAnime = (value: unknown): AnimeSummary | undefined =>
  isAnime(value)
    ? {
        ...value,
        episodes: typeof value.episodes === "number" ? value.episodes : null,
        genres: toStrings(value.genres),
        synonyms: toStrings(value.synonyms),
      }
    : undefined;

const toNumber = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const isLegacyNote = (note: unknown): note is LegacyNote =>
  isRecord(note) && typeof note.id === "string" && typeof note.text === "string";

const toNotes = (value: unknown): LegacyNote[] => (Array.isArray(value) ? value.filter(isLegacyNote) : []);

/** A note of an older version (stored in its entry) as a row of the notes collection. */
export const noteFromEntry = (entry: LibraryEntry, note: LegacyNote): Note => ({
  anilistId: entry.anime.ids.anilist,
  createdAt: typeof note.createdAt === "number" ? note.createdAt : Date.now(),
  episode: typeof note.episode === "number" ? note.episode : undefined,
  id: note.id,
  malId: entry.anime.ids.mal,
  showKey: entry.key,
  text: note.text,
});

export const parseNote = (key: string, value: unknown): Note | undefined =>
  isLegacyNote(value) && isRecord(value) && typeof value.showKey === "string"
    ? {
        anilistId: typeof value.anilistId === "number" ? value.anilistId : undefined,
        createdAt: typeof value.createdAt === "number" ? value.createdAt : Date.now(),
        episode: typeof value.episode === "number" ? value.episode : undefined,
        id: key,
        malId: typeof value.malId === "number" ? value.malId : undefined,
        showKey: value.showKey,
        text: value.text,
      }
    : undefined;

/**
 * Reads a library entry from untrusted JSON (old storage, backups). Anything malformed is
 * dropped instead of crashing the app or poisoning the database.
 */
export const parseEntry = (key: string, value: unknown): LibraryEntry | undefined => {
  if (!isRecord(value) || !isStatus(value.status)) {
    return undefined;
  }
  const anime = parseAnime(value.anime);
  if (anime === undefined) {
    return undefined;
  }
  const now = Date.now();
  return withIdFields({
    addedAt: toNumber(value.addedAt, now),
    anime,
    key: typeof value.key === "string" ? value.key : key,
    notes: toNotes(value.notes),
    notify: value.notify === true,
    progress: Math.max(0, Math.round(toNumber(value.progress, 0))),
    score: Math.min(10, Math.max(0, Math.round(toNumber(value.score, 0)))),
    status: value.status,
    updatedAt: toNumber(value.updatedAt, now),
  });
};

export const parseSaved = (key: string, value: unknown): SavedAnime | undefined => {
  const anime = isRecord(value) ? parseAnime(value.anime) : undefined;
  return isRecord(value) && anime !== undefined
    ? { addedAt: toNumber(value.addedAt, Date.now()), anime, key }
    : undefined;
};

export const parseCharacter = (key: string, value: unknown): FavoriteCharacter | undefined =>
  isRecord(value) &&
  (value.source === "mal" || value.source === "anilist") &&
  typeof value.id === "number" &&
  typeof value.name === "string"
    ? {
        addedAt: toNumber(value.addedAt, Date.now()),
        id: value.id,
        image: typeof value.image === "string" ? value.image : undefined,
        key,
        name: value.name,
        source: value.source,
      }
    : undefined;

export const parseSettings = (value: unknown): SettingsRow => {
  const settings = isRecord(value) ? value : {};
  return {
    calendarHideUpcoming: settings.calendarHideUpcoming === true,
    homeSort:
      settings.homeSort === "title" ||
      settings.homeSort === "rating" ||
      settings.homeSort === "score" ||
      settings.homeSort === "start"
        ? settings.homeSort
        : DEFAULT_SETTINGS.homeSort,
    homeSortReversed: settings.homeSortReversed === true,
    id: SETTINGS_ID,
    source: settings.source === "mal" ? "mal" : DEFAULT_SETTINGS.source,
    titleLanguage: settings.titleLanguage === "english" ? "english" : DEFAULT_SETTINGS.titleLanguage,
  };
};

/** Parses every value of a stored record, dropping invalid rows and repeated keys (first one wins). */
export const parseRecord = <T extends { key: string } | { id: string }>(
  record: unknown,
  parse: (key: string, value: unknown) => T | undefined
): T[] => {
  if (!isRecord(record)) {
    return [];
  }
  const rows = new Map<string, T>();
  for (const [key, value] of Object.entries(record)) {
    const parsed = parse(key, value);
    if (parsed !== undefined) {
      const rowKey = "key" in parsed ? parsed.key : parsed.id;
      if (!rows.has(rowKey)) {
        rows.set(rowKey, parsed);
      }
    }
  }
  return [...rows.values()];
};

interface Insertable<T> {
  has: (key: string) => boolean;
  insert: (rows: T[]) => { when: (state: "settled") => Promise<unknown> };
}

const byKey = (row: { key: string }): string => row.key;

/** Inserts the rows that are not stored yet and waits until they are on disk. */
const insertMissing = async <T>(collection: Insertable<T>, rows: T[], keyOf: (row: T) => string): Promise<void> => {
  const missing = rows.filter((row) => !collection.has(keyOf(row)));
  if (missing.length > 0) {
    await collection.insert(missing).when("settled");
  }
};

/**
 * Copies the library of older versions into TanStack DB. It is safe to run again: only rows
 * that are not stored yet are added, so an interrupted migration finishes on the next launch
 * without overwriting anything changed since. The old copy is left in place as a fallback.
 */
const migrateLegacy = async (): Promise<void> => {
  if ((await kv.getItem(MIGRATED_KEY)) !== null) {
    return;
  }
  const raw = await kv.getItem(LEGACY_KEY);
  if (raw !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Unreadable old data: start empty but keep the old copy (the flag below is not set).
      return;
    }
    const state: LegacyState = isRecord(parsed) && isRecord(parsed.state) ? parsed.state : {};
    await insertMissing(entriesCollection, parseRecord(state.entries, parseEntry), byKey);
    await insertMissing(bookmarksCollection, parseRecord(state.bookmarks, parseSaved), byKey);
    await insertMissing(favoriteShowsCollection, parseRecord(state.favoriteShows, parseSaved), byKey);
    await insertMissing(favoriteCharactersCollection, parseRecord(state.favoriteCharacters, parseCharacter), byKey);
    await insertMissing(settingsCollection, [parseSettings(state.settings)], (row) => row.id);
  }
  await kv.setItem(MIGRATED_KEY, String(Date.now()));
};

/**
 * Moves notes kept inside library entries (older versions, old backups) into the notes
 * collection. Safe to run on every launch: notes already moved are skipped.
 */
export const moveNotesOutOfEntries = async (): Promise<void> => {
  const holders = entriesCollection.toArray.filter((entry) => (entry.notes?.length ?? 0) > 0);
  if (holders.length === 0) {
    return;
  }
  const notes = holders.flatMap((entry) => (entry.notes ?? []).map((note) => noteFromEntry(entry, note)));
  await insertMissing(notesCollection, notes, (note) => note.id);
  await entriesCollection
    .update(
      holders.map((entry) => entry.key),
      (drafts) => {
        for (const draft of drafts) {
          draft.notes = [];
        }
      }
    )
    .when("settled");
};

let ready: Promise<void> | undefined;

/** Loads every collection from disk (and migrates old data) before the app reads the library. */
export const whenLibraryReady = async (): Promise<void> => {
  ready ??= (async () => {
    await Promise.all(
      ALL.map(async (collection) => {
        await collection.preload();
      })
    );
    await migrateLegacy();
    await moveNotesOutOfEntries();
  })();
  await ready;
};
