import { afterEach, describe, expect, it, vi } from "vitest";

import { getAniZipEpisodes } from "./anizip";

const show = {
  episodes: {
    "1": { airdate: "2023-09-29", length: 30, title: { en: "The Journey`s End", ja: "冒険の終わり" } },
    "10": { airdate: "2023-11-10", length: 25, title: { "x-jat": "Tsuyoi Mahoutsukai" } },
    "2": { airdate: "", title: { en: null, ja: "" } },
    S1: { title: { en: "A special" } },
  },
  mappings: { anidb_id: 17_617 },
};

const answer = (body: unknown, status = 200) => {
  const fetched = vi.fn<(url: string) => Promise<Response>>(
    async () => await Promise.resolve(Response.json(body, { status }))
  );
  vi.stubGlobal("fetch", fetched);
  return fetched;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getAniZipEpisodes", () => {
  it("lists the regular episodes in order, in one request", async () => {
    const fetched = answer(show);
    const list = await getAniZipEpisodes({ anilist: 154_587, mal: 52_991 });
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(fetched.mock.calls[0]?.[0]).toBe("https://api.ani.zip/mappings?anilist_id=154587");
    expect(list?.anidbId).toBe(17_617);
    expect(list?.episodes).toEqual([
      {
        airDate: "2023-09-29",
        key: "1",
        lengthMinutes: 30,
        number: "1",
        title: "The Journey's End",
        titleNative: "冒険の終わり",
      },
      {
        airDate: undefined,
        key: "2",
        lengthMinutes: undefined,
        number: "2",
        title: undefined,
        titleNative: undefined,
      },
      {
        airDate: "2023-11-10",
        key: "10",
        lengthMinutes: 25,
        number: "10",
        title: "Tsuyoi Mahoutsukai",
        titleNative: undefined,
      },
    ]);
  });

  it("finds a show by its MyAnimeList id when that is all there is", async () => {
    const fetched = answer(show);
    await getAniZipEpisodes({ mal: 52_991 });
    expect(fetched.mock.calls[0]?.[0]).toBe("https://api.ani.zip/mappings?mal_id=52991");
  });

  it("has nothing for a show it does not know, and says when it is broken", async () => {
    answer({ error: "Not found" }, 404);
    expect(await getAniZipEpisodes({ mal: 1 })).toBeUndefined();
    answer({ episodes: {}, mappings: { anidb_id: 1 } });
    expect(await getAniZipEpisodes({ mal: 1 })).toBeUndefined();
    answer({}, 503);
    await expect(getAniZipEpisodes({ mal: 1 })).rejects.toThrow("503");
  });
});
