import { enqueueOps } from "@ikuzo/anime/sync-queue";
import type { SyncOp } from "@ikuzo/anime/sync-queue";
import type { TrackerProfile } from "@ikuzo/anime/trackers";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { createAccountStorage } from "./account-storage";
import { forgetAniListSession } from "./secrets";

export type { SyncOp } from "@ikuzo/anime/sync-queue";

/** The MyAnimeList account and what still has to be sent to it. */
export interface AccountState {
  /** The signed-in account; undefined without one. Its token is kept separately in secure storage. */
  profile?: TrackerProfile;
  queue: SyncOp[];
  lastSyncAt?: number;
  lastError?: string;
  /** The token was rejected; queued changes are kept until the user signs in again. */
  needsSignIn: boolean;
  syncing: boolean;
  /**
   * Keys of shows a sync found missing from the account, when there were suspiciously many: they
   * stay in Ikuzo until the user confirms (an account switch or an API hiccup must not empty the list).
   */
  heldDeletes?: string[];
  /**
   * The account was connected while the phone had its own list, and the user has not yet chosen
   * between uploading it and using the account's list. Nothing syncs until they do.
   */
  awaitingChoice: boolean;
}

interface AccountActions {
  setProfile: (profile: TrackerProfile | undefined) => void;
  /** Adds changes to the queue in one go, so a whole list is saved to the phone once. */
  enqueue: (ops: readonly SyncOp[]) => void;
  setQueue: (update: (queue: SyncOp[]) => SyncOp[]) => void;
  setStatus: (status: Partial<Pick<AccountState, "lastSyncAt" | "lastError" | "syncing">>) => void;
  setNeedsSignIn: (needsSignIn: boolean) => void;
  setHeldDeletes: (keys: string[] | undefined) => void;
  setAwaitingChoice: (awaitingChoice: boolean) => void;
}

/** What versions up to v0.1.74 saved: they could connect AniList too, instead of or next to MyAnimeList. */
interface TwoAccounts {
  awaitingChoice?: string;
  heldDeletes?: { tracker: string; keys: string[] };
  lastSyncAt?: number;
  main?: string;
  needsSignIn?: string[];
  profiles?: { anilist?: TrackerProfile; mal?: TrackerProfile };
  /** Many removals at once were held until the user confirmed them. */
  queue?: (SyncOp & { held?: string; tracker: string })[];
}

/** Keeps the MyAnimeList account. An AniList one is let go; the list on the phone stays as it is. */
const keepMal = ({ profiles, queue, ...saved }: TwoAccounts): Partial<AccountState> => {
  if (profiles?.mal === undefined) {
    return {};
  }
  // MyAnimeList only received copies and may hold a part of the list. The user decides what happens
  // to the phone's list, as when connecting an account.
  const wasCopy = profiles.anilist !== undefined && saved.main !== "mal";
  return {
    awaitingChoice: wasCopy || saved.awaitingChoice === "mal",
    heldDeletes: wasCopy ? undefined : saved.heldDeletes?.keys,
    lastSyncAt: wasCopy ? undefined : saved.lastSyncAt,
    needsSignIn: saved.needsSignIn?.includes("mal") ?? false,
    profile: profiles.mal,
    // Removals nobody confirmed are not sent: those shows come back with the next sync.
    queue: (queue ?? [])
      .filter(({ held, tracker }) => tracker === "mal" && held === undefined)
      .map(({ tracker: _tracker, ...op }) => op),
  };
};

const storage = createAccountStorage<Partial<AccountState> & Pick<AccountState, "queue">>();

/** Writes what is still waiting to be saved. Called when the app leaves the screen. */
export const saveAccountNow = storage.saveNow;

export const useAccount = create<AccountState & AccountActions>()(
  persist(
    (set) => ({
      awaitingChoice: false,
      enqueue: (ops) => {
        set((state) => ({ queue: enqueueOps(state.queue, ops) }));
      },
      needsSignIn: false,
      queue: [],
      setAwaitingChoice: (awaitingChoice) => {
        set({ awaitingChoice });
      },
      setHeldDeletes: (heldDeletes) => {
        set({ heldDeletes });
      },
      setNeedsSignIn: (needsSignIn) => {
        set({ needsSignIn });
      },
      setProfile: (profile) => {
        set({ profile });
      },
      setQueue: (update) => {
        set((state) => ({ queue: update(state.queue) }));
      },
      setStatus: (status) => {
        set(status);
      },
      syncing: false,
    }),
    {
      migrate: async (saved) => {
        await forgetAniListSession();
        // Only version 0 comes through here.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        return { queue: [], ...keepMal(saved as TwoAccounts) };
      },
      name: "ikuzo-accounts",
      partialize: ({ awaitingChoice, heldDeletes, lastError, lastSyncAt, needsSignIn, profile, queue }) => ({
        awaitingChoice,
        heldDeletes,
        lastError,
        lastSyncAt,
        needsSignIn,
        profile,
        queue,
      }),
      storage,
      version: 1,
    }
  )
);

/** Whether an account owns the list. Without one the list lives on the phone only. */
export const isConnected = (): boolean => useAccount.getState().profile !== undefined;
