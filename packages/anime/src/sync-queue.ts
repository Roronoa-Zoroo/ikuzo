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
  /** MyAnimeList did not have this show (yet) when it was last tried. */
  notListed?: boolean;
}

/**
 * Folds a new change into the pending one for the same show:
 * - save + save sends the union of the fields.
 * - Otherwise the new change replaces it: a removal needs no fields, and a show added again is not removed.
 */
export const mergeOp = (previous: SyncOp | undefined, next: SyncOp): SyncOp =>
  previous?.kind === "save" && next.kind === "save"
    ? { ...next, change: { ...previous.change, ...next.change } }
    : next;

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
