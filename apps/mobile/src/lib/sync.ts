import { planPull, planUpload } from "@ikuzo/anime/account-sync";
import type { PendingChange } from "@ikuzo/anime/account-sync";
import { AuthError } from "@ikuzo/anime/auth-error";
import { HttpError } from "@ikuzo/anime/errors";
import { completeIds } from "@ikuzo/anime/ids";
import {
  createMalAccount,
  exchangeMalCode,
  malAuthorizeUrl,
  parseMalRedirect,
  refreshMalSession,
} from "@ikuzo/anime/mal-account";
import { holdBulkRemovals as holdRemovals } from "@ikuzo/anime/sync-queue";
import type { ListChange, RemoteEntry, TrackerAccount, TrackerSession } from "@ikuzo/anime/trackers";
import { getRandomBytes } from "expo-crypto";
import * as WebBrowser from "expo-web-browser";

import { isConnected, useAccount } from "./account";
import type { SyncOp } from "./account";
import { saveUndoSnapshot } from "./backup";
import { onLibraryChange } from "./library-events";
import type { LibraryChange } from "./library-events";
import type { LibraryEntry } from "./library-types";
import { clearSession, getSession, setSession } from "./secrets";
import { getEntries, library } from "./store";
import { MAL_CLIENT_ID, MAL_REDIRECT } from "./trackers-config";

/*
 * Sync model: a connected MyAnimeList account owns the list.
 * - Edits in Ikuzo are written locally at once and queued for the account.
 * - A pull makes the library equal the account's list. Changes still queued, or sent while the list
 *   was downloading, are laid over it so a pull never undoes them.
 * - Without an account the list lives only on the phone and nothing syncs.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const FLUSH_DELAY_MS = 1500;
/** Removals wait this long before they are sent, so Undo can still cancel them. */
export const UNDO_WINDOW_MS = 10_000;
/** More removals than this at once are held until the user confirms them. */
const BULK_REMOVE_LIMIT = 5;
/**
 * A pull that would remove more than this many shows (and this share of the list) from Ikuzo
 * waits for the user's OK: it is more likely an API hiccup or another account than real removals.
 */
const BULK_LOCAL_DELETE_MIN = 5;
const BULK_LOCAL_DELETE_SHARE = 0.25;
const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 15 * 60 * 1000;
/** Coming back to the app syncs again when the last sync is older than this. */
export const FOREGROUND_SYNC_AFTER_MS = 15 * 60 * 1000;
const VERIFIER_BYTES = 48;
const STATE_BYTES = 16;
const HEX = 16;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_CLIENT_ERROR = 400;
const HTTP_SERVER_ERROR = 500;
const HTTP_UNAUTHORIZED = 401;

/**
 * Changes sent to the account recently. A pull whose download started before one was sent
 * may not show it yet, so it is laid over the list until a later pull has seen it.
 */
let recentlySent: { change: PendingChange; at: number }[] = [];

let flushing = false;
let flushAgain = false;
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
/** The message of the last failed send, so it can be cleared once sending works again. */
let sendError: string | undefined;

const randomHex = (bytes: number): string =>
  Array.from(getRandomBytes(bytes), (byte) => byte.toString(HEX).padStart(2, "0")).join("");

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// ── Sessions ────────────────────────────────────────────────────────────────

/** One renewal at a time: MyAnimeList issues a new refresh token each time and the old one stops working. */
let refreshing: Promise<TrackerSession> | undefined;

const refresh = async (refreshToken: string): Promise<TrackerSession> => {
  refreshing ??= (async () => {
    try {
      // A caller that read the session before the previous renewal finished would hold a
      // refresh token MAL has already replaced; the stored session is the renewed one.
      const stored = await getSession();
      if (stored !== undefined && stored.refreshToken !== refreshToken && stored.expiresAt - Date.now() >= DAY_MS) {
        return stored;
      }
      const refreshed = await refreshMalSession(MAL_CLIENT_ID, refreshToken);
      await setSession(refreshed);
      return refreshed;
    } finally {
      refreshing = undefined;
    }
  })();
  return await refreshing;
};

/** A token that still works. Tokens last about a month and are renewed in their last day. */
const liveSession = async (): Promise<TrackerSession> => {
  const session = await getSession();
  if (session === undefined) {
    throw new AuthError("MyAnimeList");
  }
  if (session.expiresAt - Date.now() >= DAY_MS) {
    return session;
  }
  if (session.refreshToken !== undefined) {
    try {
      return await refresh(session.refreshToken);
    } catch (error) {
      // Renewal starts a day early: when it fails (no network), the current token still works.
      if (error instanceof AuthError || session.expiresAt <= Date.now()) {
        throw error;
      }
      return session;
    }
  }
  if (session.expiresAt <= Date.now()) {
    throw new AuthError("MyAnimeList");
  }
  return session;
};

const signedInAccount = async (): Promise<TrackerAccount> => {
  const session = await liveSession();
  return createMalAccount(MAL_CLIENT_ID, session.accessToken);
};

// ── Outgoing changes ────────────────────────────────────────────────────────

/**
 * Keep the change for later on network trouble, rate limits and expired sign-ins
 * (it goes out once the user reconnects); drop it only when MyAnimeList refuses it outright.
 */
const isRetryable = (error: unknown): boolean => {
  if (error instanceof HttpError) {
    return (
      error.status === HTTP_TOO_MANY_REQUESTS ||
      error.status === HTTP_UNAUTHORIZED ||
      error.status >= HTTP_SERVER_ERROR ||
      error.status < HTTP_CLIENT_ERROR
    );
  }
  return true;
};

/** Sends one op. Returns false when MyAnimeList does not have the show. */
const sendOp = async (op: SyncOp): Promise<boolean> => {
  // Shows added from AniList may not know their MyAnimeList id: the cross-database map may.
  const { mal } = op.ids.mal === undefined ? await completeIds(op.ids) : op.ids;
  if (mal === undefined) {
    return false;
  }
  const account = await signedInAccount();
  await (op.kind === "remove" ? account.remove(mal) : account.save(mal, op.change ?? {}));
  return true;
};

const scheduleFlush = (delay: number): void => {
  if (flushTimer !== undefined) {
    clearTimeout(flushTimer);
  }
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    // flush() and scheduleFlush() call each other (retries), so one has to come first.
    // oxlint-disable-next-line no-use-before-define
    void flush();
  }, delay);
};

/** Holds removals when there are suspiciously many at once (see holdBulkRemovals). */
const holdBulkRemovals = (): void => {
  useAccount.getState().setQueue((queue) => holdRemovals(queue, BULK_REMOVE_LIMIT));
};

const isSame = (a: SyncOp, b: SyncOp): boolean => a.key === b.key && a.at === b.at;

const removeOp = (op: SyncOp): void => {
  useAccount.getState().setQueue((queue) => queue.filter((item) => !isSame(item, op)));
};

/**
 * MyAnimeList does not have this show, often because it was only just announced. The change stays in
 * the queue, which also keeps the show in Ikuzo when a sync does not find it on the account, and is
 * tried again once a day.
 */
const postponeOp = (op: SyncOp): void => {
  const later = { ...op, notBefore: Date.now() + DAY_MS, notListed: true };
  useAccount.getState().setQueue((queue) => queue.map((item) => (isSame(item, op) ? later : item)));
};

const toPending = (op: SyncOp): PendingChange => ({ change: op.change, ids: op.ids, key: op.key, kind: op.kind });

/** Shows a sending problem in Settings, and clears it once sending works again. */
const reportSend = (error: string | undefined, willRetry: boolean): void => {
  const { lastError, setStatus } = useAccount.getState();
  if (error !== undefined) {
    setStatus({ lastError: error });
  } else if (sendError !== undefined && lastError === sendError) {
    setStatus({ lastError: undefined });
  }
  // Only problems a later attempt solves: a refused change stays on screen until the next sync.
  sendError = willRetry ? error : undefined;
};

/** Sends queued changes that are due, until one fails. */
export const flush = async (): Promise<void> => {
  if (flushing) {
    flushAgain = true;
    return;
  }
  flushing = true;
  let lastError: string | undefined;
  let nextDue: number | undefined;
  let retry = false;
  try {
    holdBulkRemovals();
    const { needsSignIn, queue, setNeedsSignIn } = useAccount.getState();
    const now = Date.now();
    const sendable = isConnected() && !needsSignIn ? queue.filter((op) => op.held !== true) : [];
    for (const op of sendable.toSorted((a, b) => a.at - b.at)) {
      if (op.notBefore !== undefined && op.notBefore > now) {
        nextDue = Math.min(nextDue ?? op.notBefore, op.notBefore);
        continue;
      }
      try {
        // Changes go out one at a time and in order, so the account ends up with the latest one.
        // oxlint-disable-next-line no-await-in-loop
        const sent = await sendOp(op);
        if (sent) {
          recentlySent.push({ at: Date.now(), change: toPending(op) });
        }
        if (sent || op.kind === "remove") {
          removeOp(op);
        } else {
          postponeOp(op);
        }
      } catch (error) {
        if (error instanceof AuthError) {
          setNeedsSignIn(true);
          lastError = error.message;
          break;
        }
        if (isRetryable(error)) {
          lastError = `MyAnimeList: ${errorMessage(error)}`;
          retry = true;
          break;
        }
        lastError = `Could not update ${op.title} on MyAnimeList: ${errorMessage(error)}`;
        removeOp(op);
      }
    }
  } finally {
    flushing = false;
    reportSend(lastError, retry);
  }
  failures = retry ? failures + 1 : 0;
  if (flushAgain) {
    flushAgain = false;
    scheduleFlush(0);
  } else if (retry) {
    scheduleFlush(Math.min(RETRY_BASE_MS * 2 ** (failures - 1), RETRY_MAX_MS));
  } else if (nextDue !== undefined) {
    scheduleFlush(Math.max(0, nextDue - Date.now()) + 50);
  }
};

const fullChange = (entry: LibraryEntry): ListChange => ({
  progress: entry.progress,
  score: entry.score,
  status: entry.status,
});

const saveOp = (entry: LibraryEntry, change: ListChange, at: number): SyncOp => ({
  at,
  change,
  ids: entry.anime.ids,
  key: entry.key,
  kind: "save",
  title: entry.anime.title,
});

/** Queues a change made in Ikuzo for the account. */
const queueChange = (change: LibraryChange): void => {
  const { awaitingChoice, enqueue } = useAccount.getState();
  if (!isConnected() || awaitingChoice) {
    // No account (the list lives on the phone only), or the user has not chosen yet what happens
    // to the phone's list: changes stay local, and the choice decides what reaches the account.
    return;
  }
  const { entry } = change;
  const now = Date.now();
  // Undo after a delete sends every field too: it replaces the removal when that is still waiting,
  // and adds the show back when it already went out.
  enqueue([
    change.kind === "remove"
      ? {
          at: now,
          ids: entry.anime.ids,
          key: entry.key,
          kind: "remove",
          notBefore: now + UNDO_WINDOW_MS,
          title: entry.anime.title,
        }
      : saveOp(entry, change.kind === "restore" || change.isNew ? fullChange(entry) : change.change, now),
  ]);
  scheduleFlush(FLUSH_DELAY_MS);
};

/** Sends every list change made in Ikuzo to the connected account. */
export const startSyncWatcher = (): (() => void) => onLibraryChange(queueChange);

/** Sends the held removals. */
export const approveHeldRemovals = (): void => {
  useAccount
    .getState()
    .setQueue((queue) =>
      queue.map((op) => (op.held === true ? { ...op, approved: true, held: undefined, notBefore: undefined } : op))
    );
  void flush();
};

/** Cancels held removals: the shows stay on the account and come back into Ikuzo with a sync. */
export const discardHeldRemovals = (): void => {
  useAccount.getState().setQueue((queue) => queue.filter((op) => op.held !== true));
  // oxlint-disable-next-line no-use-before-define
  void pullQuietly();
};

// ── Incoming list ───────────────────────────────────────────────────────────

export interface PullSummary {
  added: number;
  updated: number;
  removed: number;
  /** Shows missing from the account that wait for the user's OK before they leave Ikuzo. */
  heldRemovals: number;
}

const EMPTY_SUMMARY: PullSummary = { added: 0, heldRemovals: 0, removed: 0, updated: 0 };

/** The account's list, with sign-in problems recorded for Settings. */
const downloadList = async (): Promise<RemoteEntry[]> => {
  const { setNeedsSignIn } = useAccount.getState();
  try {
    const account = await signedInAccount();
    const list = await account.list();
    setNeedsSignIn(false);
    return list;
  } catch (error) {
    if (error instanceof AuthError) {
      setNeedsSignIn(true);
    }
    throw error;
  }
};

/** Changes the account may not show yet: queued ones and ones sent since `since`. */
const pendingChanges = (since: number): PendingChange[] => [
  ...recentlySent.filter((item) => item.at >= since).map((item) => item.change),
  ...useAccount.getState().queue.map(toPending),
];

const pullOnce = async ({ allowBulkRemoval = false } = {}): Promise<PullSummary> => {
  const { awaitingChoice, setHeldDeletes, setStatus } = useAccount.getState();
  if (!isConnected() || awaitingChoice) {
    return EMPTY_SUMMARY;
  }
  setStatus({ lastError: undefined, syncing: true });
  const startedAt = Date.now();
  try {
    const list = await downloadList();
    const local = getEntries();
    const plan = planPull(local, list, pendingChanges(startedAt), Date.now());
    const suspicious =
      plan.deletes.length > BULK_LOCAL_DELETE_MIN && plan.deletes.length > local.length * BULK_LOCAL_DELETE_SHARE;
    const holdDeletes = suspicious && !allowBulkRemoval;
    await library.applyPull({ ...plan, deletes: holdDeletes ? [] : plan.deletes });
    setHeldDeletes(holdDeletes ? plan.deletes : undefined);
    // This pull saw everything sent before it started.
    recentlySent = recentlySent.filter((item) => item.at >= startedAt);
    setStatus({ lastSyncAt: Date.now() });
    return {
      added: plan.inserts.length,
      heldRemovals: holdDeletes ? plan.deletes.length : 0,
      removed: holdDeletes ? 0 : plan.deletes.length,
      updated: plan.updates.length,
    };
  } catch (error) {
    setStatus({
      lastError: error instanceof AuthError ? error.message : `MyAnimeList: ${errorMessage(error)}`,
    });
    throw error;
  } finally {
    setStatus({ syncing: false });
    // Also sends (or holds) changes queued earlier.
    await flush();
  }
};

/** The sync that is running or last ran; the next one waits for it. */
let lastPull: Promise<unknown> = Promise.resolve();

/**
 * Makes the library equal the account's list (keeping changes still on their way). Syncs
 * never overlap: one asked for while another runs starts when it is done.
 */
export const pull = async (options: { allowBulkRemoval?: boolean } = {}): Promise<PullSummary> => {
  const previous = lastPull;
  const run = (async () => {
    try {
      await previous;
    } catch {
      // The earlier sync's error was already reported to its caller.
    }
    return await pullOnce(options);
  })();
  lastPull = run;
  return await run;
};

/** Background sync (app start, pull-to-refresh, back to the app): errors are stored for Settings to show. */
export const pullQuietly = async (): Promise<void> => {
  try {
    await pull();
  } catch {
    // pullOnce stored the error for Settings.
  }
};

/** Pulls when the last sync is old, and sends anything still waiting. */
export const syncOnForeground = (): void => {
  const { lastSyncAt, syncing } = useAccount.getState();
  if (!syncing && (lastSyncAt === undefined || Date.now() - lastSyncAt > FOREGROUND_SYNC_AFTER_MS)) {
    void pullQuietly();
  } else {
    void flush();
  }
};

/** Removes the held shows from Ikuzo too (the account no longer has them). */
export const approveHeldDeletes = async (): Promise<void> => {
  const { heldDeletes, setHeldDeletes } = useAccount.getState();
  if (heldDeletes !== undefined) {
    await saveUndoSnapshot();
    await library.removeLocally(heldDeletes);
    setHeldDeletes(undefined);
  }
};

/** Keeps the held shows in Ikuzo for now; the next sync asks again if they are still missing. */
export const dismissHeldDeletes = (): void => {
  useAccount.getState().setHeldDeletes(undefined);
};

// ── Connecting an account ───────────────────────────────────────────────────

const signIn = async (): Promise<TrackerSession | undefined> => {
  const codeVerifier = randomHex(VERIFIER_BYTES);
  const state = randomHex(STATE_BYTES);
  const request = { clientId: MAL_CLIENT_ID, codeVerifier, redirectUri: MAL_REDIRECT };
  const result = await WebBrowser.openAuthSessionAsync(malAuthorizeUrl({ ...request, state }), MAL_REDIRECT);
  if (result.type !== "success") {
    return undefined;
  }
  return await exchangeMalCode({ ...request, code: parseMalRedirect(result.url, state) });
};

/** How the phone's list and the account's compare. */
export interface ListCounts {
  localShows: number;
  accountShows: number;
  toUpload: number;
}

/** What connecting the account found, for the screen to ask the right question. */
export type ConnectResult =
  | { kind: "cancelled" }
  /** The phone's list was empty, or already this account's: the account's list is shown now. */
  | { kind: "synced"; summary: PullSummary }
  /** The phone has its own list: upload it or replace it with the account's? */
  | { kind: "choose"; counts?: ListCounts };

/**
 * Signs in. What happens to a list already on the phone is the user's choice (uploadLocalList or
 * replaceWithAccountList).
 */
export const connect = async (): Promise<ConnectResult> => {
  const session = await signIn();
  if (session === undefined) {
    return { kind: "cancelled" };
  }
  // Profile first: a session is only stored for an account that answers.
  const profile = await createMalAccount(MAL_CLIENT_ID, session.accessToken).profile();
  await setSession(session);
  const account = useAccount.getState();
  const isNew = account.profile?.id !== profile.id;
  if (isNew) {
    // Changes meant for another account are not sent to this one.
    account.setQueue(() => []);
    account.setHeldDeletes(undefined);
    recentlySent = [];
  }
  const local = getEntries();
  // Signing in again does not answer a choice that is still open.
  const mustChoose = local.length > 0 && (account.awaitingChoice || isNew);
  // Before the account counts as connected, so no sync can touch the phone's list before the choice.
  account.setAwaitingChoice(mustChoose);
  account.setProfile(profile);
  account.setNeedsSignIn(false);
  account.setStatus({ lastError: undefined });
  if (!mustChoose) {
    return { kind: "synced", summary: await pull() };
  }
  try {
    const list = await downloadList();
    return {
      counts: { accountShows: list.length, localShows: local.length, toUpload: planUpload(local, list).length },
      kind: "choose",
    };
  } catch {
    // Signed in, but the list did not arrive: the choice is the same, only without the numbers.
    return { kind: "choose" };
  }
};

/** Adds the phone's shows that the account does not have to it, then shows the account's list. */
export const uploadLocalList = async (): Promise<PullSummary> => {
  const { enqueue, setAwaitingChoice } = useAccount.getState();
  // The choice stays open until the account's list is here. If the download fails, nothing syncs:
  // a later sync would otherwise remove the shows that were never uploaded.
  const missing = planUpload(getEntries(), await downloadList());
  const now = Date.now();
  enqueue(missing.map((entry) => saveOp(entry, fullChange(entry), now)));
  setAwaitingChoice(false);
  // Queued additions stay in the library while they upload; everything else follows the account.
  return await pull({ allowBulkRemoval: true });
};

/** Replaces the phone's list with the account's list (the old one can be restored for a day). */
export const replaceWithAccountList = async (): Promise<PullSummary> => {
  const { setAwaitingChoice } = useAccount.getState();
  await saveUndoSnapshot();
  setAwaitingChoice(false);
  try {
    return await pull({ allowBulkRemoval: true });
  } catch (error) {
    // The list was not replaced, so the choice is open again.
    setAwaitingChoice(true);
    throw error;
  }
};

/** Signs out and drops unsent changes. The list stays on the phone. */
export const disconnect = async (): Promise<void> => {
  await clearSession();
  const { setAwaitingChoice, setHeldDeletes, setNeedsSignIn, setProfile, setQueue, setStatus } = useAccount.getState();
  setProfile(undefined);
  setAwaitingChoice(false);
  setHeldDeletes(undefined);
  setNeedsSignIn(false);
  setQueue(() => []);
  setStatus({ lastError: undefined, lastSyncAt: undefined });
  recentlySent = [];
};
