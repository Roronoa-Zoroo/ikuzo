import { readEnv } from "./env";

/*
 * MyAnimeList client ID of the official Ikuzo app. It is a public identifier (no
 * secret is used: sign-in uses PKCE), so it ships inside every build anyway.
 * Forks should register their own client.
 */
export const MAL_CLIENT_ID = readEnv(process.env.EXPO_PUBLIC_MAL_CLIENT_ID, "1713c8cabf956e2f3942c454d2956328");

/** Must match the redirect URL registered with MyAnimeList. */
export const MAL_REDIRECT = "ikuzo://auth/mal";
