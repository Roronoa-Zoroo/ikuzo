import type { TrackerSession } from "@ikuzo/anime/trackers";

import { parseSession } from "./session";

/** Browsers have no keychain; the web build keeps the token in localStorage. */
const KEY = "ikuzo.session.mal";
const ANILIST_KEY = "ikuzo.session.anilist";

export const getSession = async (): Promise<TrackerSession | undefined> => {
  await Promise.resolve();
  return parseSession(globalThis.localStorage.getItem(KEY));
};

export const setSession = async (session: TrackerSession): Promise<void> => {
  await Promise.resolve();
  globalThis.localStorage.setItem(KEY, JSON.stringify(session));
};

export const clearSession = async (): Promise<void> => {
  await Promise.resolve();
  globalThis.localStorage.removeItem(KEY);
};

export const forgetAniListSession = async (): Promise<void> => {
  await Promise.resolve();
  globalThis.localStorage.removeItem(ANILIST_KEY);
};
