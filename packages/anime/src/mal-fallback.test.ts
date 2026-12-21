import { describe, expect, it, vi } from "vitest";

import { createAniListProvider } from "./anilist";
import { HttpError } from "./errors";
import { createJikanProvider } from "./jikan";
import { createMalProvider } from "./mal";

const STATS = { scores: [{ score: 10, votes: 5 }], statuses: [] };

describe("MyAnimeList stats through Jikan", () => {
  it("skips Jikan for a while when it is down, but not when one show is missing there", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => {
        await Promise.resolve();
        return Response.json({ id: 1, statistics: { status: { watching: "3" } }, title: "Show" });
      })
    );
    const getStats = vi.fn<(id: number) => Promise<typeof STATS>>().mockResolvedValue(STATS);
    const jikan = { ...createJikanProvider(), getStats };
    const mal = createMalProvider({ anilist: createAniListProvider(), clientId: "id", jikan });

    getStats.mockRejectedValueOnce(new HttpError(404, "https://api.jikan.moe"));
    expect(await mal.getStats(1)).toMatchObject({ scores: [] });
    expect(await mal.getStats(2)).toEqual(STATS);

    getStats.mockRejectedValueOnce(new HttpError(503, "https://api.jikan.moe"));
    expect(await mal.getStats(3)).toMatchObject({ scores: [] });
    expect(await mal.getStats(4)).toMatchObject({ scores: [] });
    expect(getStats).toHaveBeenCalledTimes(3);
    vi.unstubAllGlobals();
  });
});
