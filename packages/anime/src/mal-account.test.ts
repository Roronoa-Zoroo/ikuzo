import { afterEach, expect, it, vi } from "vitest";

import { refreshMalSession } from "./mal-account";

const DAY_SECONDS = 24 * 60 * 60;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("renews the sign-in weeks before the refresh token expires with it", async () => {
  vi.useFakeTimers({ now: 0 });
  vi.stubGlobal(
    "fetch",
    async () =>
      await Promise.resolve(
        Response.json({ access_token: "access", expires_in: 28 * DAY_SECONDS, refresh_token: "refresh" })
      )
  );
  expect(await refreshMalSession("client", "old")).toEqual({
    accessToken: "access",
    expiresAt: 28 * DAY_SECONDS * 1000,
    refreshToken: "refresh",
    renewAt: 7 * DAY_SECONDS * 1000,
  });
});
