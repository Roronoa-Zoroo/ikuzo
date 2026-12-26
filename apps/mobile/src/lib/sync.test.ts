import type { ListChange, RemoteEntry } from "@ikuzo/anime/trackers";
import type { AnimeSummary } from "@ikuzo/anime/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LibraryEntry } from "./library-types";

/*
 * The sync engine with everything around it replaced: the phone's list, the storage, the sign-in
 * page and MyAnimeList. Each test gets a fresh copy of the engine.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const fakes = vi.hoisted(() => ({
  account: {} as { id?: number; list?: unknown[]; remove?: unknown; save?: unknown },
  entries: [] as unknown[],
  /** What the storage holds when the app starts. */
  saved: null as string | null,
  session: undefined as unknown,
  writes: [] as string[],
}));

vi.mock("./kv", () => ({
  kv: {
    getItem: async () => await Promise.resolve(fakes.saved),
    removeItem: async () => {
      await Promise.resolve();
    },
    setItem: async (_name: string, text: string) => {
      fakes.writes.push(text);
      await Promise.resolve();
    },
  },
}));
const forgetAniListSession = vi.hoisted(() =>
  vi.fn(async () => {
    await Promise.resolve();
  })
);
const refreshMalSession = vi.hoisted(() => vi.fn<(clientId: string, refreshToken: string) => Promise<unknown>>());
vi.mock("./secrets", () => ({
  clearSession: async () => {
    await Promise.resolve();
    fakes.session = undefined;
  },
  forgetAniListSession,
  getSession: async () => await Promise.resolve(fakes.session),
  setSession: async (session: unknown) => {
    await Promise.resolve();
    fakes.session = session;
  },
}));
vi.mock("./backup", () => ({
  saveUndoSnapshot: async () => {
    await Promise.resolve();
  },
}));
vi.mock("./store", () => ({
  getEntries: () => fakes.entries,
  library: {
    applyPull: vi.fn(async () => {
      await Promise.resolve();
    }),
    removeLocally: vi.fn(async () => {
      await Promise.resolve();
    }),
  },
}));
vi.mock("expo-crypto", () => ({ getRandomBytes: (count: number) => new Uint8Array(count) }));
vi.mock("expo-web-browser", () => ({
  openAuthSessionAsync: async () => await Promise.resolve({ type: "success", url: "ikuzo://auth/mal?code=code" }),
}));
vi.mock("@ikuzo/anime/mal-account", async (original) => ({
  ...(await original<object>()),
  createMalAccount: () => ({
    list: async () => {
      await Promise.resolve();
      if (fakes.account.list === undefined) {
        throw new Error("fetch failed");
      }
      return fakes.account.list;
    },
    profile: async () => await Promise.resolve({ id: fakes.account.id, name: "me" }),
    remove: fakes.account.remove,
    save: fakes.account.save,
  }),
  exchangeMalCode: async () => await Promise.resolve({ accessToken: "token", expiresAt: Number.MAX_SAFE_INTEGER }),
  parseMalRedirect: () => "code",
  refreshMalSession,
}));

const anime = (id: number): AnimeSummary => ({
  episodes: 12,
  format: "TV",
  genres: [],
  id,
  ids: { anilist: id, mal: id },
  source: "anilist",
  status: "finished",
  synonyms: [],
  title: `Show ${id}`,
});

const entry = (id: number, change: ListChange = {}): LibraryEntry => ({
  addedAt: 0,
  anime: anime(id),
  key: `anilist:${id}`,
  notify: false,
  progress: 1,
  score: 0,
  status: "watching",
  updatedAt: 0,
  ...change,
});

const remote = (id: number, change: ListChange = {}): RemoteEntry => ({
  anime: anime(id),
  progress: 1,
  score: 0,
  status: "watching",
  updatedAt: 0,
  ...change,
});

type Save = (id: number, change: ListChange) => Promise<void>;
type Remove = (id: number) => Promise<void>;

/** The account as MyAnimeList has it. Without a list, downloading it fails. */
const setAccount = (list?: RemoteEntry[]) => {
  const save = vi.fn<Save>(async () => {
    await Promise.resolve();
  });
  const remove = vi.fn<Remove>(async () => {
    await Promise.resolve();
  });
  fakes.account = { id: 1, list, remove, save };
  return { remove, save };
};

/** A fresh engine, as after starting the app. */
const start = async ({ connected = true } = {}) => {
  vi.resetModules();
  const [sync, account, events, store, auth, http] = await Promise.all([
    import("./sync"),
    import("./account"),
    import("./library-events"),
    import("./store"),
    // The engine compares error classes, so tests need the ones it loaded.
    import("@ikuzo/anime/auth-error"),
    import("@ikuzo/anime/errors"),
  ]);
  await vi.waitFor(() => {
    expect(account.useAccount.persist.hasHydrated()).toBe(true);
  });
  const { getState } = account.useAccount;
  if (connected) {
    fakes.session = { accessToken: "token", expiresAt: Date.now() + 300 * DAY_MS };
    getState().setProfile({ id: 1, name: "me" });
  }
  sync.startSyncWatcher();
  fakes.writes = [];
  const applyPull = vi.mocked(store.library.applyPull);
  applyPull.mockClear();
  return { ...auth, ...http, applyPull, edit: events.emitLibraryChange, state: getState, sync };
};

beforeEach(() => {
  vi.useFakeTimers();
  setAccount();
  fakes.entries = [];
  fakes.saved = null;
  fakes.session = undefined;
});

afterEach(() => {
  vi.clearAllTimers();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("sending changes", () => {
  it("sends only the changed field, and every field of a new show", async () => {
    const { save } = setAccount();
    const { edit, state } = await start();
    edit({ change: { progress: 3 }, entry: entry(1, { progress: 3 }), isNew: false, kind: "save" });
    edit({ change: {}, entry: entry(2), isNew: true, kind: "save" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(save.mock.calls).toEqual([
      [1, { progress: 3 }],
      [2, { progress: 1, score: 0, status: "watching" }],
    ]);
    expect(state().queue).toEqual([]);
  });

  it("sends nothing without an account", async () => {
    const { edit, state } = await start({ connected: false });
    edit({ change: { progress: 3 }, entry: entry(1), isNew: false, kind: "save" });
    expect(state().queue).toEqual([]);
  });

  it("keeps changes while there is no connection and sends them later", async () => {
    const { save } = setAccount();
    save.mockRejectedValueOnce(new Error("fetch failed"));
    const { edit, state } = await start();
    edit({ change: { progress: 3 }, entry: entry(1), isNew: false, kind: "save" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(state().queue).toHaveLength(1);
    expect(state().lastError).toContain("fetch failed");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(state().queue).toEqual([]);
    expect(state().lastError).toBeUndefined();
  });

  it("drops a change the service refuses, and carries on with the next", async () => {
    const { save } = setAccount();
    const { edit, HttpError, state } = await start();
    save.mockRejectedValueOnce(new HttpError(404, "https://example.org", ""));
    edit({ change: { progress: 3 }, entry: entry(1), isNew: false, kind: "save" });
    edit({ change: { progress: 4 }, entry: entry(2), isNew: false, kind: "save" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(state().queue).toEqual([]);
    expect(state().lastError).toContain("Could not update Show 1");
  });

  it("keeps changes for an expired sign-in until the user connects again", async () => {
    const { save } = setAccount();
    const { AuthError, edit, state } = await start();
    save.mockRejectedValueOnce(new AuthError("MyAnimeList"));
    edit({ change: { progress: 3 }, entry: entry(1), isNew: false, kind: "save" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state().needsSignIn).toBe(true);
    expect(state().queue).toHaveLength(1);
    expect(save).toHaveBeenCalledTimes(1);
  });
});

const signedIn = (session: object) => {
  fakes.session = { accessToken: "old", expiresAt: Date.now() + 20 * DAY_MS, refreshToken: "first", ...session };
  refreshMalSession.mockReset();
  refreshMalSession.mockResolvedValue({
    accessToken: "new",
    expiresAt: Date.now() + 31 * DAY_MS,
    refreshToken: "second",
    renewAt: Date.now() + 7 * DAY_MS,
  });
};

describe("staying signed in", () => {
  it("renews weeks before the sign-in expires, once", async () => {
    setAccount([]);
    const { sync } = await start();
    signedIn({ renewAt: Date.now() - 1 });
    await sync.pull();
    await sync.pull();
    expect(refreshMalSession).toHaveBeenCalledExactlyOnceWith(expect.any(String), "first");
    expect(fakes.session).toMatchObject({ accessToken: "new", refreshToken: "second" });
  });

  it("renews a sign-in saved by an older version at once", async () => {
    setAccount([]);
    const { sync } = await start();
    signedIn({});
    await sync.pull();
    expect(refreshMalSession).toHaveBeenCalledTimes(1);
  });

  it("leaves a fresh sign-in alone", async () => {
    setAccount([]);
    const { sync } = await start();
    signedIn({ renewAt: Date.now() + DAY_MS });
    await sync.pull();
    expect(refreshMalSession).not.toHaveBeenCalled();
  });

  it("carries on with the current token when renewing fails, and does not try every time", async () => {
    setAccount([]);
    const { state, sync } = await start();
    signedIn({});
    refreshMalSession.mockRejectedValue(new Error("refused"));
    await sync.pull();
    await sync.pull();
    expect(refreshMalSession).toHaveBeenCalledTimes(1);
    expect(state().needsSignIn).toBe(false);
  });

  it("asks to sign in again when an expired sign-in cannot be renewed", async () => {
    setAccount([]);
    const { state, sync } = await start();
    signedIn({ expiresAt: Date.now() - 1 });
    // The engine is loaded afresh for every test, and so is its AuthError.
    const { AuthError: FreshAuthError } = await import("@ikuzo/anime/auth-error");
    refreshMalSession.mockRejectedValue(new FreshAuthError("MyAnimeList"));
    await sync.pullQuietly();
    expect(state().needsSignIn).toBe(true);
  });
});

describe("removing shows", () => {
  it("waits, so Undo can still cancel it", async () => {
    const { remove, save } = setAccount();
    const { edit, state } = await start();
    // A change that was not sent yet is not lost by deleting the show and undoing that.
    edit({ change: { progress: 7 }, entry: entry(1, { progress: 7 }), isNew: false, kind: "save" });
    edit({ entry: entry(1, { progress: 7 }), kind: "remove" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(remove).not.toHaveBeenCalled();
    edit({ entry: entry(1, { progress: 7 }), kind: "restore" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(remove).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledExactlyOnceWith(1, { progress: 7, score: 0, status: "watching" });
    expect(state().queue).toEqual([]);
  });

  it("adds the show back when the removal was already sent", async () => {
    const { remove, save } = setAccount();
    const { edit } = await start();
    edit({ entry: entry(1), kind: "remove" });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(remove).toHaveBeenCalledExactlyOnceWith(1);
    edit({ entry: entry(1), kind: "restore" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledExactlyOnceWith(1, { progress: 1, score: 0, status: "watching" });
  });

  it("sends many removals without asking again", async () => {
    const { remove } = setAccount();
    const { edit, state } = await start();
    for (const id of [1, 2, 3, 4, 5, 6, 7]) {
      edit({ entry: entry(id), kind: "remove" });
    }
    await vi.advanceTimersByTimeAsync(20_000);
    expect(remove).toHaveBeenCalledTimes(7);
    expect(state().queue).toEqual([]);
  });
});

describe("reading the account's list", () => {
  it("adds, updates and removes shows to match it", async () => {
    setAccount([remote(1, { progress: 5 }), remote(3)]);
    fakes.entries = [entry(1), entry(2)];
    const { applyPull, sync } = await start();
    await expect(sync.pull()).resolves.toEqual({ added: 1, heldRemovals: 0, removed: 1, updated: 1 });
    expect(applyPull.mock.lastCall?.[0]).toMatchObject({ deletes: ["anilist:2"], inserts: [{ key: "anilist:3" }] });
  });

  it("does not undo a change that is still on its way", async () => {
    const { save } = setAccount([remote(1)]);
    save.mockRejectedValue(new Error("fetch failed"));
    fakes.entries = [entry(1, { progress: 4 })];
    const { edit, sync } = await start();
    edit({ change: { progress: 4 }, entry: entry(1, { progress: 4 }), isNew: false, kind: "save" });
    await expect(sync.pull()).resolves.toMatchObject({ removed: 0, updated: 0 });
  });

  it("asks before a nearly empty answer empties the phone's list", async () => {
    setAccount([remote(1)]);
    fakes.entries = Array.from({ length: 20 }, (_, index) => entry(index + 1));
    const { applyPull, state, sync } = await start();
    await expect(sync.pull()).resolves.toMatchObject({ heldRemovals: 19, removed: 0 });
    expect(applyPull.mock.lastCall?.[0].deletes).toEqual([]);
    expect(state().heldDeletes).toHaveLength(19);
  });

  it("leaves the phone's list alone when the download fails", async () => {
    setAccount();
    fakes.entries = [entry(1)];
    const { applyPull, state, sync } = await start();
    await sync.pullQuietly();
    expect(applyPull).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ lastError: "MyAnimeList: fetch failed", syncing: false });
  });
});

describe("shows MyAnimeList does not have", () => {
  const announced: LibraryEntry = { ...entry(2), anime: { ...anime(2), ids: { anilist: 2 } } };

  it("stay on the phone, and are sent once it has them", async () => {
    const { save } = setAccount([remote(1)]);
    const answers = vi.fn(async () => await Promise.resolve(Response.json(null)));
    vi.stubGlobal("fetch", answers);
    fakes.entries = [entry(1), announced];
    const { applyPull, edit, state, sync } = await start();
    edit({ change: {}, entry: announced, isNew: true, kind: "save" });
    edit({ change: { progress: 3 }, entry: entry(1), isNew: false, kind: "save" });
    await vi.advanceTimersByTimeAsync(20_000);
    // The others do not wait for it.
    expect(save).toHaveBeenCalledExactlyOnceWith(1, { progress: 3 });
    expect(state().queue).toMatchObject([{ key: "anilist:2", notListed: true }]);
    await sync.pull();
    expect(applyPull.mock.lastCall?.[0].deletes).toEqual([]);
    expect(answers).toHaveBeenCalledTimes(1);

    answers.mockImplementation(async () => await Promise.resolve(Response.json({ myanimelist: 22 })));
    await vi.advanceTimersByTimeAsync(DAY_MS + 1000);
    expect(save).toHaveBeenLastCalledWith(22, { progress: 1, score: 0, status: "watching" });
    expect(state().queue).toEqual([]);
  });

  it("can be removed", async () => {
    const { remove } = setAccount([]);
    vi.stubGlobal("fetch", async () => await Promise.resolve(Response.json(null)));
    const { edit, state } = await start();
    edit({ entry: announced, kind: "remove" });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(remove).not.toHaveBeenCalled();
    expect(state().queue).toEqual([]);
  });
});

describe("connecting an account", () => {
  it("shows the account's list at once when the phone has none", async () => {
    setAccount([remote(1), remote(2)]);
    const { state, sync } = await start({ connected: false });
    await expect(sync.connect()).resolves.toMatchObject({ kind: "synced", summary: { added: 2 } });
    expect(state()).toMatchObject({ awaitingChoice: false, profile: { id: 1 } });
  });

  it("syncs nothing until the user has chosen what happens to the phone's list", async () => {
    const { save } = setAccount([remote(2)]);
    fakes.entries = [entry(1)];
    const { applyPull, edit, state, sync } = await start({ connected: false });
    await expect(sync.connect()).resolves.toEqual({
      counts: { accountShows: 1, localShows: 1, toUpload: 1 },
      kind: "choose",
    });
    edit({ change: { progress: 3 }, entry: entry(1), isNew: false, kind: "save" });
    await sync.pullQuietly();
    await vi.advanceTimersByTimeAsync(5000);
    expect(applyPull).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(state().awaitingChoice).toBe(true);
  });

  it("does not send one account's changes to another", async () => {
    const { save } = setAccount([]);
    fakes.entries = [entry(1)];
    const { edit, state, sync } = await start();
    edit({ change: { progress: 3 }, entry: entry(1), isNew: false, kind: "save" });
    fakes.account.id = 2;
    await expect(sync.connect()).resolves.toMatchObject({ kind: "choose" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ awaitingChoice: true, profile: { id: 2 }, queue: [] });
  });

  it("uploads only what the account does not have", async () => {
    const { save } = setAccount([remote(2)]);
    fakes.entries = [entry(1), entry(2)];
    const { state, sync } = await start();
    state().setAwaitingChoice(true);
    await sync.uploadLocalList();
    expect(save).toHaveBeenCalledExactlyOnceWith(1, { progress: 1, score: 0, status: "watching" });
    expect(state().awaitingChoice).toBe(false);
  });

  it("keeps the choice open when the account's list cannot be read", async () => {
    fakes.entries = [entry(1)];
    const { state, sync } = await start();
    state().setAwaitingChoice(true);
    await expect(sync.uploadLocalList()).rejects.toThrow("fetch failed");
    expect(state().awaitingChoice).toBe(true);
    await expect(sync.replaceWithAccountList()).rejects.toThrow("fetch failed");
    expect(state().awaitingChoice).toBe(true);
  });

  it("uploads 1,000 shows without saving the queue after each one", async () => {
    const { save } = setAccount([]);
    fakes.entries = Array.from({ length: 1000 }, (_, index) => entry(index + 1));
    const { state, sync } = await start();
    await sync.uploadLocalList();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(save).toHaveBeenCalledTimes(1000);
    expect(state().queue).toEqual([]);
    expect(fakes.writes.length).toBeLessThan(10);
  });

  it("keeps the phone's list on sign-out, and forgets unsent changes", async () => {
    setAccount([]);
    fakes.entries = [entry(1)];
    const { applyPull, edit, state, sync } = await start();
    edit({ change: { progress: 3 }, entry: entry(1), isNew: false, kind: "save" });
    await sync.disconnect();
    await sync.pullQuietly();
    expect(applyPull).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ profile: undefined, queue: [] });
    expect(fakes.session).toBeUndefined();
  });
});

const ME = { id: 1, name: "me" };
const savedOp = (tracker: string) => ({
  at: 1,
  change: { progress: 3 },
  ids: { mal: 1 },
  key: "anilist:1",
  kind: "save",
  title: "Show 1",
  tracker,
});
const update = async (state: object) => {
  fakes.saved = JSON.stringify({ state: { needsSignIn: [], queue: [], ...state }, version: 0 });
  fakes.entries = [entry(1)];
  fakes.session = { accessToken: "token", expiresAt: Date.now() + 300 * DAY_MS };
  forgetAniListSession.mockClear();
  return await start({ connected: false });
};

describe("updating from a version that could connect AniList", () => {
  it("keeps a MyAnimeList account and its unsent changes", async () => {
    const { remove, save } = setAccount([remote(1)]);
    const { state, sync } = await update({
      lastSyncAt: 5,
      main: "mal",
      profiles: { mal: ME },
      queue: [savedOp("mal"), { ...savedOp("mal"), held: "bulk-remove", key: "mal:9", kind: "remove" }],
    });
    expect(state()).toMatchObject({ awaitingChoice: false, lastSyncAt: 5, needsSignIn: false, profile: ME });
    expect(state().queue).toEqual([expect.not.objectContaining({ tracker: "mal" })]);
    // A removal that was waiting for the user is not sent.
    await sync.pull();
    expect(save).toHaveBeenCalledExactlyOnceWith(1, { progress: 3 });
    expect(remove).not.toHaveBeenCalled();
  });

  it("lets an AniList account go and keeps the phone's list", async () => {
    setAccount([]);
    const { applyPull, state, sync } = await update({
      main: "anilist",
      profiles: { anilist: ME },
      queue: [savedOp("anilist")],
    });
    expect(state()).toMatchObject({ awaitingChoice: false, queue: [] });
    expect(state().profile).toBeUndefined();
    expect(forgetAniListSession).toHaveBeenCalledTimes(1);
    await sync.pullQuietly();
    expect(applyPull).not.toHaveBeenCalled();
  });

  it("asks what to do with the list when MyAnimeList only received copies", async () => {
    setAccount([]);
    const { applyPull, state, sync } = await update({
      lastSyncAt: 5,
      main: "anilist",
      profiles: { anilist: ME, mal: ME },
      queue: [savedOp("anilist"), savedOp("mal")],
    });
    expect(state()).toMatchObject({ awaitingChoice: true, lastSyncAt: undefined, profile: ME });
    expect(state().queue).toHaveLength(1);
    await sync.pullQuietly();
    expect(applyPull).not.toHaveBeenCalled();
  });
});
