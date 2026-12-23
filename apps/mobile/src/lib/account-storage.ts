import { parseJson } from "@ikuzo/anime/http";
import type { SyncOp } from "@ikuzo/anime/sync-queue";
import type { PersistStorage, StorageValue } from "zustand/middleware";

import { kv } from "./kv";

/** How long a sent change may stay in the saved queue. */
const SAVE_DELAY_MS = 15_000;

interface Saved {
  queue: SyncOp[];
}

const exceptQueue = (state: object) => Object.entries(state).filter(([name]) => name !== "queue");

const sameExceptQueue = (a: object, b: object): boolean => {
  const before = new Map(exceptQueue(a));
  return exceptQueue(b).every(([name, value]) => before.get(name) === value);
};

/** Changes were sent, and nothing else happened. */
const onlySent = (before: Saved, after: Saved): boolean => {
  const left = new Set(after.queue);
  const gone = before.queue.filter((op) => !left.has(op));
  return gone.length === before.queue.length - after.queue.length && gone.every((op) => op.kind === "save");
};

/**
 * Saves the account (and the queue of changes) as one piece of text. Uploading a long list to the
 * account sends its shows one by one, and writing the whole queue again after each would add up to
 * hundreds of megabytes. A show that was sent may therefore stay in the saved copy for a few
 * seconds: if the app is closed right then, it is sent once more, which changes nothing. Everything
 * else is saved at once.
 */
export const createAccountStorage = <S extends Saved>(
  store: Pick<typeof kv, "getItem" | "removeItem" | "setItem"> = kv
): PersistStorage<S> & { saveNow: () => void } => {
  let latest: { name: string; value: StorageValue<S> } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const write = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (latest !== undefined) {
      void store.setItem(latest.name, JSON.stringify(latest.value));
    }
  };

  return {
    getItem: async (name) => {
      const text = await store.getItem(name);
      return text === null ? null : parseJson<StorageValue<S>>(text);
    },
    removeItem: async (name) => {
      latest = undefined;
      clearTimeout(timer);
      timer = undefined;
      await store.removeItem(name);
    },
    saveNow: () => {
      if (timer !== undefined) {
        write();
      }
    },
    setItem: (name, value) => {
      const before = latest?.value.state;
      latest = { name, value };
      if (before !== undefined && sameExceptQueue(before, value.state)) {
        if (before.queue === value.state.queue) {
          return;
        }
        if (onlySent(before, value.state)) {
          timer ??= setTimeout(write, SAVE_DELAY_MS);
          return;
        }
      }
      write();
    },
  };
};
