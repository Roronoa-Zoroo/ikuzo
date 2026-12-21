import { afterEach, describe, expect, it, vi } from "vitest";

import { createAniListAccount } from "./anilist-account";

const answer = (collection: unknown) => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => {
      await Promise.resolve();
      return Response.json({ data: { MediaListCollection: collection } });
    })
  );
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AniList account list", () => {
  it("reads an account without any lists as an empty list", async () => {
    answer({ lists: [] });
    expect(await createAniListAccount("token").list("someone")).toEqual([]);
  });

  it("fails instead of reporting an empty list when AniList sends no collection", async () => {
    answer(null);
    await expect(createAniListAccount("token").list("someone")).rejects.toThrow("AniList did not send your list");
  });
});
