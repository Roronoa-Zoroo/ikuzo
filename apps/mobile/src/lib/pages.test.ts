import { DatabaseSync } from "node:sqlite";

import { beforeEach, expect, it, vi } from "vitest";

/** expo-sqlite's files, kept in memory by Node's SQLite. */
const files = vi.hoisted(() => new Map<string, DatabaseSync>());

const OLD_FILE = "ExpoSQLiteStorage";

const fileOf = (name: string): DatabaseSync => {
  const file = files.get(name) ?? new DatabaseSync(":memory:");
  files.set(name, file);
  return file;
};

vi.mock("expo-sqlite", () => ({
  openDatabaseAsync: async (name: string) => {
    await Promise.resolve();
    const file = fileOf(name);
    return {
      execAsync: async (sql: string) => {
        await Promise.resolve();
        file.exec(sql);
      },
      getFirstAsync: async (sql: string, ...params: string[]) => {
        await Promise.resolve();
        return file.prepare(sql).get(...params) ?? null;
      },
      runAsync: async (sql: string, ...params: string[]) => {
        await Promise.resolve();
        return file.prepare(sql).run(...params);
      },
    };
  },
}));
vi.mock("expo-sqlite/kv-store", () => ({
  default: {
    getAllKeys: async () => {
      await Promise.resolve();
      return fileOf(OLD_FILE)
        .prepare("SELECT key FROM storage")
        .all()
        .map(({ key }) => key);
    },
    getItem: async (key: string) => {
      await Promise.resolve();
      return fileOf(OLD_FILE).prepare("SELECT value FROM storage WHERE key = ?").get(key)?.value ?? null;
    },
    removeItem: async (key: string) => {
      await Promise.resolve();
      fileOf(OLD_FILE).prepare("DELETE FROM storage WHERE key = ?").run(key);
    },
  },
}));

const freePages = () => fileOf(OLD_FILE).prepare("PRAGMA freelist_count").get()?.freelist_count;

beforeEach(() => {
  files.clear();
  vi.resetModules();
  const old = fileOf(OLD_FILE);
  old.exec("CREATE TABLE storage (key TEXT PRIMARY KEY NOT NULL, value TEXT)");
  const put = old.prepare("INSERT INTO storage (key, value) VALUES (?, ?)");
  put.run("ikuzo-accounts", "accounts");
  for (let id = 1; id <= 20; id += 1) {
    put.run(`ikuzo-page-["characters","anilist",${id}]`, `${id}`.padEnd(120_000, "x"));
  }
});

it("moves pages saved by earlier versions, and shrinks the file they were in", async () => {
  const { pages, tidyPages } = await import("./pages");
  const key = 'ikuzo-page-["characters","anilist",7]';
  // Also before they are moved, a few seconds after the app starts.
  await expect(pages.getItem(key)).resolves.toHaveLength(120_000);
  await tidyPages();
  await expect(pages.getItem(key)).resolves.toHaveLength(120_000);
  const left = fileOf(OLD_FILE).prepare("SELECT key FROM storage").all();
  expect(left).toEqual([{ key: "ikuzo-accounts" }]);
  expect(freePages()).toBe(0);
  expect(fileOf("ikuzo-pages.db").prepare("SELECT COUNT(*) AS count FROM pages").get()).toEqual({ count: 20 });
});
