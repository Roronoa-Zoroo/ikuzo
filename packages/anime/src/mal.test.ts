import { afterEach, describe, expect, it, vi } from "vitest";

import { createAniListProvider } from "./anilist";
import { createMalProvider } from "./mal";

const ANILIST_HOST = "graphql.anilist.co";
const NOT_FOUND = { data: null, errors: [{ message: "Not Found." }] };

const mal = createMalProvider({ anilist: createAniListProvider(), clientId: "test" });

/** Answers MyAnimeList's official API with `official`, and AniList with `aniList` or else a 404. */
const stubFetch = (official: unknown, aniList?: unknown) => {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      urls.push(url);
      if (new URL(url).host !== ANILIST_HOST) {
        return await Promise.resolve(Response.json(official));
      }
      return await Promise.resolve(
        aniList === undefined ? Response.json(NOT_FOUND, { status: 404 }) : Response.json({ data: { Media: aniList } })
      );
    })
  );
  return urls;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("MyAnimeList shows", () => {
  it("take their songs from the official API", async () => {
    const urls = stubFetch({
      ending_themes: [{ text: '"TAIDADA" by ZUTOMAYO' }],
      opening_themes: [{ text: '#01: "We Are!" by Hiroshi Kitadani (eps 1-47)' }],
    });
    expect(await mal.getThemes?.(21)).toEqual({
      endings: ['"TAIDADA" by ZUTOMAYO'],
      openings: ['01: "We Are!" by Hiroshi Kitadani (eps 1-47)'],
    });
    expect(urls).toHaveLength(1);
  });

  it("have MyAnimeList's list counts and AniList's scores, or only the counts", async () => {
    const official = { statistics: { status: { completed: "5", watching: "3" } } };
    const stats = { scoreDistribution: [{ amount: 7, score: 100 }], statusDistribution: [] };
    stubFetch(official, { stats });
    const both = await mal.getStats(21);
    expect(both.scores).toEqual([{ score: 10, votes: 7 }]);
    expect(both.statuses.slice(0, 2)).toEqual([
      { count: 3, label: "Watching" },
      { count: 5, label: "Completed" },
    ]);

    stubFetch(official);
    expect(await mal.getStats(21)).toMatchObject({ scores: [], statuses: both.statuses });
  });

  it("have no reviews when AniList does not have the show", async () => {
    stubFetch({});
    expect(await mal.getReviews(21)).toEqual({ hasNextPage: false, items: [], page: 1 });
  });

  it("have characters whose biography is readable text without spoilers", async () => {
    stubFetch({
      alternative_name: "Mugiwara, Straw Hat",
      animeography: [{ node: { id: 21, main_picture: { large: "op.jpg" }, title: "One Piece" }, role: "Main" }],
      biography:
        "Age: 17<br />\r\nLuffy&#039;s fruit: [spoiler]a\r\nsecret[/spoiler]<br />\r\n<br />\r\n<br />\r\nCaptain",
      first_name: "Luffy",
      id: 40,
      last_name: "Monkey D.",
    });
    expect(await mal.getCharacter(40)).toMatchObject({
      about: "Age: 17\nLuffy's fruit: (spoiler)\n\nCaptain",
      appearances: [{ anime: { id: 21, image: "op.jpg", title: "One Piece" }, role: "Main" }],
      name: "Luffy Monkey D.",
      nicknames: ["Mugiwara", "Straw Hat"],
    });
  });
});
