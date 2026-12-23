import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createPageStore } from "./page-store";
import type { PageDatabase } from "./page-store";

const DAY_MS = 24 * 60 * 60 * 1000;

const openNodeDatabase = async (): Promise<PageDatabase> => {
  const db = new DatabaseSync(":memory:");
  await Promise.resolve();
  return {
    execAsync: async (sql) => {
      await Promise.resolve();
      db.exec(sql);
    },
    getFirstAsync: async <T>(sql: string, ...params: (string | number)[]) => {
      await Promise.resolve();
      // The caller names the columns it selects, as with expo-sqlite.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      return (db.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    runAsync: async (sql, ...params) => {
      await Promise.resolve();
      return db.prepare(sql).run(...params);
    },
  };
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

it("gives back what was saved, and the newest copy of it", async () => {
  const store = createPageStore(openNodeDatabase);
  await store.setItem("a", "old");
  await store.setItem("a", "new");
  await expect(store.getItem("a")).resolves.toBe("new");
  await store.removeItem("a");
  await expect(store.getItem("a")).resolves.toBeNull();
});

it("makes room by dropping the pages not opened for longest", async () => {
  const store = createPageStore(openNodeDatabase);
  for (const key of ["first", "second", "third"]) {
    // oxlint-disable-next-line no-await-in-loop
    await store.setItem(key, "x".repeat(100));
    vi.advanceTimersByTime(DAY_MS);
  }
  vi.advanceTimersByTime(DAY_MS);
  // Opened again, so it counts as recent.
  await store.getItem("first");
  await store.prune(250);
  await expect(store.getItem("second")).resolves.toBeNull();
  await expect(store.getItem("first")).resolves.toHaveLength(100);
  await expect(store.getItem("third")).resolves.toHaveLength(100);
});

it("keeps a newer page over one moved from the old storage", async () => {
  const store = createPageStore(openNodeDatabase);
  await store.setItem("a", "new");
  await store.adopt("a", "old");
  await store.adopt("b", "old");
  await expect(store.getItem("a")).resolves.toBe("new");
  await expect(store.getItem("b")).resolves.toBe("old");
});

it("treats broken storage as empty, and tries it again later", async () => {
  const open = vi.fn(openNodeDatabase).mockRejectedValueOnce(new Error("disk full"));
  const store = createPageStore(open);
  await expect(store.getItem("a")).resolves.toBeNull();
  await store.setItem("a", "saved");
  await expect(store.getItem("a")).resolves.toBe("saved");
});
