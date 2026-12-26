import type { AnimeSummary } from "./types";

export type ListStatus = "watching" | "planned" | "onHold" | "completed" | "dropped";

export interface ListUpdate {
  status: ListStatus;
  progress: number;
  /** 0 = no score, otherwise 1–10 */
  score: number;
}

/** Only the fields that changed: the service keeps whatever is not sent (a rewatch, tags). */
export type ListChange = Partial<ListUpdate>;

export interface RemoteEntry extends ListUpdate {
  anime: AnimeSummary;
  /** Epoch milliseconds of the last change on the service */
  updatedAt: number;
}

export interface TrackerProfile {
  id: number;
  name: string;
  avatar?: string;
}

export interface TrackerSession {
  accessToken: string;
  /** Epoch milliseconds */
  expiresAt: number;
  /** When to renew it (epoch milliseconds). Missing in sessions saved up to v0.1.100: renew those at once. */
  renewAt?: number;
  refreshToken?: string;
}

/** What a signed-in (or public, read-only) list connection can do. */
export interface TrackerAccount {
  profile: () => Promise<TrackerProfile>;
  /** The whole anime list. Without a session only public lists of `userName` can be read. */
  list: (userName?: string) => Promise<RemoteEntry[]>;
  /** Adds the show to the list, or changes only the given fields of an existing entry. */
  save: (animeId: number, change: ListChange) => Promise<void>;
  remove: (animeId: number) => Promise<void>;
}
