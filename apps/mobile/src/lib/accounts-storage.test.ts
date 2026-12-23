import type { SyncOp } from "@ikuzo/anime/sync-queue";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createAccountsStorage } from "./accounts-storage";

vi.mock("./kv", () => ({ kv: {} }));

const op = (key: string, kind: SyncOp["kind"] = "save"): SyncOp => ({
  at: 1,
  ids: {},
  key,
  kind,
  title: key,
  tracker: "anilist",
});

const setup = () => {
  const saved = new Map<string, string>();
  const setItem = vi.fn(async (name: string, text: string) => {
    await Promise.resolve();
    saved.set(name, text);
  });
  const storage = createAccountsStorage<{ lastError?: string; queue: SyncOp[] }>({
    getItem: async (name) => await Promise.resolve(saved.get(name) ?? null),
    removeItem: async (name) => {
      await Promise.resolve();
      saved.delete(name);
    },
    setItem,
  });
  const save = (state: { lastError?: string; queue: SyncOp[] }) => {
    storage.setItem("accounts", { state, version: 0 });
  };
  return { save, setItem, storage };
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

it("saves a new change at once, and shows that were sent together a little later", async () => {
  const { save, setItem, storage } = setup();
  const [a, b, c] = [op("a"), op("b"), op("c")];
  save({ queue: [a, b, c] });
  expect(setItem).toHaveBeenCalledTimes(1);
  save({ queue: [b, c] });
  save({ queue: [c] });
  expect(setItem).toHaveBeenCalledTimes(1);
  await vi.runAllTimersAsync();
  expect(setItem).toHaveBeenCalledTimes(2);
  await expect(storage.getItem("accounts")).resolves.toEqual({ state: { queue: [c] }, version: 0 });
});

it("never makes a new change, a sent removal or anything else wait", () => {
  const { save, setItem } = setup();
  const [a, b, removal] = [op("a"), op("b"), op("c", "remove")];
  save({ queue: [a, removal] });
  save({ queue: [a, removal, b] });
  expect(setItem).toHaveBeenCalledTimes(2);
  save({ queue: [a, b] });
  expect(setItem).toHaveBeenCalledTimes(3);
  save({ lastError: "Offline", queue: [a, b] });
  expect(setItem).toHaveBeenCalledTimes(4);
  // A changed show replaces its earlier change: the queue is as long as before, but not the same.
  save({ lastError: "Offline", queue: [a, op("b")] });
  expect(setItem).toHaveBeenCalledTimes(5);
});

it("does not write what is already saved, and saves the rest when the app leaves the screen", () => {
  const { save, setItem, storage } = setup();
  const queue = [op("a"), op("b")];
  save({ queue });
  save({ queue });
  storage.saveNow();
  expect(setItem).toHaveBeenCalledTimes(1);
  save({ queue: queue.slice(1) });
  storage.saveNow();
  expect(setItem).toHaveBeenCalledTimes(2);
});
