import type { TrackerSession } from "@ikuzo/anime/trackers";
import * as SecureStore from "expo-secure-store";

import { parseSession } from "./session";

/** The sign-in token lives in the Android Keystore / iOS Keychain, never in the library store. */
const KEY = "ikuzo.session.mal";
/** Versions up to v0.1.74 could sign in to AniList too. */
const ANILIST_KEY = "ikuzo.session.anilist";

export const getSession = async (): Promise<TrackerSession | undefined> =>
  parseSession(await SecureStore.getItemAsync(KEY));

export const setSession = async (session: TrackerSession): Promise<void> => {
  await SecureStore.setItemAsync(KEY, JSON.stringify(session));
};

export const clearSession = async (): Promise<void> => {
  await SecureStore.deleteItemAsync(KEY);
};

export const forgetAniListSession = async (): Promise<void> => {
  try {
    await SecureStore.deleteItemAsync(ANILIST_KEY);
  } catch {
    // Nothing reads it any more; the account that is kept matters more.
  }
};
