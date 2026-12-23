import type { ListChange, RemoteEntry, TrackerId } from "@ikuzo/anime/trackers";
import type { AnimeSummary } from "@ikuzo/anime/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LibraryEntry } from "./library-types";

/*
 * The sync engine with everything around it replaced: the phone's list, the storage, the sign-in
 * page and the two services. Each test gets a fresh copy of the engine.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const fakes = vi.hoisted(() => {
  const state = {
    accounts: {} as Record<string, { list?: unknown[]; remove: unknown; save: unknown }>,
    entries: [] as unknown[],
    signIns: new Map<string, unknown>(),
    writes: 0,
  };
  return state;
});

vi.mock("./kv", () => ({
  kv: {
    getItem: async () => await Promise.resolve(null),
    removeItem: async () => {
      await Promise.resolve();
    },
    setItem: async () => {
      fakes.writes += 1;
      await Promise.resolve();
    },
  },
}));
vi.mock("./secrets", () => ({
  clearSession: async (tracker: string) => {
    await Promise.resolve();
    fakes.signIns.delete(tracker);
  },
  getSession: async (tracker: string) => await Promise.resolve(fakes.signIns.get(tracker)),
  setSession: async (tracker: string, session: unknown) => {
    await Promise.resolve();
    fakes.signIns.set(tracker, session);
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
  openAuthSessionAsync: async () =>
    await Promise.resolve({ type: "success", url: "ikuzo://auth#access_token=token&expires_in=31536000" }),
}));

const service = (tracker: TrackerId) => ({
  list: async () => {
    const answer = fakes.accounts[tracker]?.list;
    await Promise.resolve();
    if (answer === undefined) {
      throw new Error("fetch failed");
    }
    return answer;
  },
  profile: async () => await Promise.resolve({ id: 1, name: "me" }),
  remove: fakes.accounts[tracker]?.remove,
  save: fakes.accounts[tracker]?.save,
});
vi.mock("@ikuzo/anime/anilist-account", async (original) => ({
  ...(await original<object>()),
  createAniListAccount: () => service("anilist"),
}));
vi.mock("@ikuzo/anime/mal-account", async (original) => ({
  ...(await original<object>()),
  createMalAccount: () => service("mal"),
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

const addAccount = (tracker: TrackerId, list?: RemoteEntry[]) => {
  const save = vi.fn<Save>(async () => {
    await Promise.resolve();
  });
  const remove = vi.fn<Remove>(async () => {
    await Promise.resolve();
  });
  fakes.accounts[tracker] = { list, remove, save };
  fakes.signIns.set(tracker, { accessToken: "token", expiresAt: Date.now() + 300 * DAY_MS });
  return { remove, save };
};

/** A fresh engine, signed in to `trackers` (the first is the main account). */
const start = async (...trackers: TrackerId[]) => {
  vi.resetModules();
  const [sync, accounts, events, store, auth, http] = await Promise.all([
    import("./sync"),
    import("./accounts"),
    import("./library-events"),
    import("./store"),
    // The engine compares error classes, so tests need the ones it loaded.
    import("@ikuzo/anime/auth-error"),
    import("@ikuzo/anime/errors"),
  ]);
  const { getState } = accounts.useAccounts;
  for (const tracker of trackers) {
    getState().setProfile(tracker, { id: 1, name: "me" });
  }
  getState().setMain(trackers[0]);
  sync.startSyncWatcher();
  fakes.writes = 0;
  return {
    ...auth,
    ...http,
    applyPull: vi.mocked(store.library.applyPull),
    edit: events.emitLibraryChange,
    state: getState,
    sync,
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  fakes.accounts = {};
  fakes.entries = [];
  fakes.signIns.clear();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("sending changes", () => {
  it("sends the changed field to the main account and every field to the copy", async () => {
    const anilist = addAccount("anilist");
    const mal = addAccount("mal");
    const { edit, state } = await start("anilist", "mal");
    edit({ change: { progress: 3 }, entry: entry(1, { progress: 3 }), isNew: false, kind: "save" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(anilist.save).toHaveBeenCalledExactlyOnceWith(1, { progress: 3 });
    expect(mal.save).toHaveBeenCalledExactlyOnceWith(1, { progress: 3, score: 0, status: "watching" });
    expect(state().queue).toEqual([]);
  });

  it("sends nothing without an account", async () => {
    const { edit, state } = await start();
    edit({ change: { progress: 3 }, entry: entry(1), isNew: false, kind: "save" });
    expect(state().queue).toEqual([]);
  });

  it("keeps changes while there is no connection and sends them later", async () => {
    const { save } = addAccount("anilist");
    save.mockRejectedValueOnce(new Error("fetch failed"));
    const { edit, state } = await start("anilist");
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
    const { save } = addAccount("anilist");
    const { edit, HttpError, state } = await start("anilist");
    save.mockRejectedValueOnce(new HttpError(404, "https://example.org", ""));
    edit({ change: { progress: 3 }, entry: entry(1), isNew: false, kind: "save" });
    edit({ change: { progress: 4 }, entry: entry(2), isNew: false, kind: "save" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(state().queue).toEqual([]);
    expect(state().lastError).toContain("Could not update Show 1");
  });

  it("keeps changes for an expired sign-in until the user connects again", async () => {
    const { save } = addAccount("anilist");
    const { AuthError, edit, state } = await start("anilist");
    save.mockRejectedValueOnce(new AuthError("AniList"));
    edit({ change: { progress: 3 }, entry: entry(1), isNew: false, kind: "save" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state().needsSignIn).toEqual(["anilist"]);
    expect(state().queue).toHaveLength(1);
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe("removing shows", () => {
  it("waits, so Undo can still cancel it", async () => {
    const { remove, save } = addAccount("anilist");
    const { edit, state } = await start("anilist");
    edit({ entry: entry(1), kind: "remove" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(remove).not.toHaveBeenCalled();
    edit({ entry: entry(1), kind: "restore" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(remove).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(state().queue).toEqual([]);
  });

  it("adds the show back when the removal was already sent", async () => {
    const { remove, save } = addAccount("anilist");
    const { edit } = await start("anilist");
    edit({ entry: entry(1), kind: "remove" });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(remove).toHaveBeenCalledExactlyOnceWith(1);
    edit({ entry: entry(1), kind: "restore" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledExactlyOnceWith(1, { progress: 1, score: 0, status: "watching" });
  });

  it("holds many removals at once until they are confirmed", async () => {
    const { remove } = addAccount("anilist");
    const { edit, sync } = await start("anilist");
    for (const id of [1, 2, 3, 4, 5, 6]) {
      edit({ entry: entry(id), kind: "remove" });
    }
    await vi.advanceTimersByTimeAsync(60_000);
    expect(remove).not.toHaveBeenCalled();
    sync.approveHeldRemovals("anilist");
    await vi.advanceTimersByTimeAsync(1000);
    expect(remove).toHaveBeenCalledTimes(6);
  });
});

describe("reading the account's list", () => {
  it("adds, updates and removes shows to match it", async () => {
    addAccount("anilist", [remote(1, { progress: 5 }), remote(3)]);
    fakes.entries = [entry(1), entry(2)];
    const { applyPull, sync } = await start("anilist");
    await expect(sync.pull()).resolves.toEqual({ added: 1, heldRemovals: 0, removed: 1, updated: 1 });
    expect(applyPull.mock.lastCall?.[0]).toMatchObject({ deletes: ["anilist:2"], inserts: [{ key: "anilist:3" }] });
  });

  it("does not undo a change that is still on its way", async () => {
    const { save } = addAccount("anilist", [remote(1)]);
    save.mockRejectedValue(new Error("fetch failed"));
    fakes.entries = [entry(1, { progress: 4 })];
    const { edit, sync } = await start("anilist");
    edit({ change: { progress: 4 }, entry: entry(1, { progress: 4 }), isNew: false, kind: "save" });
    await expect(sync.pull()).resolves.toMatchObject({ removed: 0, updated: 0 });
  });

  it("asks before a nearly empty answer empties the phone's list", async () => {
    addAccount("anilist", [remote(1)]);
    fakes.entries = Array.from({ length: 20 }, (_, index) => entry(index + 1));
    const { applyPull, state, sync } = await start("anilist");
    await expect(sync.pull()).resolves.toMatchObject({ heldRemovals: 19, removed: 0 });
    expect(applyPull.mock.lastCall?.[0].deletes).toEqual([]);
    expect(state().heldDeletes?.keys).toHaveLength(19);
  });

  it("leaves the phone's list alone when the download fails", async () => {
    addAccount("anilist");
    fakes.entries = [entry(1)];
    const { applyPull, state, sync } = await start("anilist");
    applyPull.mockClear();
    await sync.pullQuietly();
    expect(applyPull).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ lastError: "AniList: fetch failed", syncing: false });
  });
});

describe("connecting accounts", () => {
  it("syncs nothing until the user has chosen what happens to the phone's list", async () => {
    const { save } = addAccount("anilist", [remote(2)]);
    fakes.entries = [entry(1)];
    const { applyPull, edit, state, sync } = await start();
    applyPull.mockClear();
    await expect(sync.connect("anilist")).resolves.toEqual({
      counts: { accountShows: 1, localShows: 1, toUpload: 1 },
      kind: "choose",
    });
    edit({ change: { progress: 3 }, entry: entry(1), isNew: false, kind: "save" });
    await sync.pullQuietly();
    await vi.advanceTimersByTimeAsync(5000);
    expect(applyPull).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(state().awaitingChoice).toBe("anilist");
  });

  it("uploads only what the account does not have", async () => {
    const { save } = addAccount("anilist", [remote(2)]);
    fakes.entries = [entry(1), entry(2)];
    const { state, sync } = await start("anilist");
    state().setAwaitingChoice("anilist");
    await sync.uploadLocalList();
    expect(save).toHaveBeenCalledExactlyOnceWith(1, { progress: 1, score: 0, status: "watching" });
    expect(state().awaitingChoice).toBeUndefined();
  });

  it("keeps the choice open when the account's list cannot be read", async () => {
    addAccount("anilist");
    fakes.entries = [entry(1)];
    const { state, sync } = await start("anilist");
    state().setAwaitingChoice("anilist");
    await expect(sync.uploadLocalList()).rejects.toThrow("fetch failed");
    expect(state().awaitingChoice).toBe("anilist");
  });

  it("copies 1,000 shows without saving the queue after each one", async () => {
    addAccount("anilist");
    const { save } = addAccount("mal");
    fakes.entries = Array.from({ length: 1000 }, (_, index) => entry(index + 1));
    const { state, sync } = await start("anilist", "mal");
    expect(sync.copyListTo("mal")).toBe(1000);
    expect(state().queue).toHaveLength(1000);
    expect(fakes.writes).toBe(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(save).toHaveBeenCalledTimes(1000);
    expect(state().queue).toEqual([]);
    expect(fakes.writes).toBeLessThan(5);
  });

  it("forgets unsent changes on sign-out, and the other account takes over", async () => {
    addAccount("anilist", []);
    addAccount("mal", [remote(1)]);
    fakes.entries = [entry(1)];
    const { edit, state, sync } = await start("anilist", "mal");
    edit({ change: { progress: 3 }, entry: entry(1), isNew: false, kind: "save" });
    await sync.disconnect("anilist");
    expect(state().main).toBe("mal");
    expect(state().queue.filter((op) => op.tracker === "anilist")).toEqual([]);
    expect(fakes.signIns.has("anilist")).toBe(false);
  });
});
