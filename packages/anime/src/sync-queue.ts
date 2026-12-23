import type { ListChange } from "./trackers";
import type { ExternalIds } from "./types";

/** One change made in Ikuzo that still has to reach the account. */
export interface SyncOp {
  /** Library entry key. There is at most one op per key; newer changes merge into it. */
  key: string;
  kind: "save" | "remove";
  ids: ExternalIds;
  /** Fields to send (save only). A show new to the account gets all of them. */
  change?: ListChange;
  /** Title for messages ("Could not update Frieren on MyAnimeList"). */
  title: string;
  at: number;
  /** Not sent before this time (removals wait, so Undo can cancel them). */
  notBefore?: number;
  /** One of many removals at once: waits for the user's OK in Settings. */
  held?: boolean;
  /** The user confirmed this held change; it is not held again. */
  approved?: boolean;
  /** MyAnimeList did not have this show (yet) when it was last tried. */
  notListed?: boolean;
}

/**
 * Folds a new change into the pending one for the same show:
 * - save + save sends the union of the fields.
 * - anything + remove is a removal (still held if the pending removal was).
 * - remove + save (added again) replaces the removal.
 */
export const mergeOp = (previous: SyncOp | undefined, next: SyncOp): SyncOp => {
  if (previous === undefined) {
    return next;
  }
  if (next.kind === "remove") {
    return {
      ...next,
      approved: previous.kind === "remove" ? previous.approved : undefined,
      held: previous.kind === "remove" ? previous.held : next.held,
    };
  }
  if (previous.kind === "remove") {
    return next;
  }
  return {
    ...next,
    approved: previous.approved,
    change: { ...previous.change, ...next.change },
    held: previous.held,
  };
};

/** Adds `ops` to `queue`, each merged with any pending op for the same show. */
export const enqueueOps = (queue: readonly SyncOp[], ops: readonly SyncOp[]): SyncOp[] => {
  const byKey = new Map(queue.map((op) => [op.key, op]));
  for (const op of ops) {
    const merged = mergeOp(byKey.get(op.key), op);
    // Removed first, so a changed show moves to the end of the queue.
    byKey.delete(op.key);
    byKey.set(op.key, merged);
  }
  return [...byKey.values()];
};

/**
 * Holds removals when there are more than `limit` at once, so a mistake (or a bug) can never
 * empty someone's list on MyAnimeList without them confirming it.
 */
export const holdBulkRemovals = (queue: readonly SyncOp[], limit: number): SyncOp[] => {
  const unconfirmed = (op: SyncOp): boolean => op.kind === "remove" && op.held !== true && op.approved !== true;
  return queue.filter(unconfirmed).length > limit
    ? queue.map((op) => (unconfirmed(op) ? { ...op, held: true } : op))
    : [...queue];
};
