import { afterEach, describe, expect, it, vi } from "vitest";

import { createAniListProvider } from "./anilist";
import { createJikanProvider } from "./jikan";
import type { SearchParams } from "./types";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** What a search sends to AniList: { query, variables }. */
const anilistRequest = async (params: SearchParams): Promise<unknown> => {
  let sent: unknown;
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (_url, init) => {
      sent = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      await Promise.resolve();
      return Response.json({ data: { Page: { media: [], pageInfo: { currentPage: 1, hasNextPage: false } } } });
    })
  );
  await createAniListProvider().search(params);
  return sent;
};

/** The query a search sends to Jikan. */
const jikanQuery = async (params: SearchParams): Promise<URLSearchParams> => {
  let query = new URLSearchParams();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      query = new URL(url).searchParams;
      return await Promise.resolve(Response.json({ data: [], pagination: { has_next_page: false } }));
    })
  );
  await createJikanProvider().search(params);
  return query;
};

describe("search by score", () => {
  it("asks for the highest first", async () => {
    const request = await anilistRequest({ sort: "score" });
    expect(request).toMatchObject({ variables: { sort: ["SCORE_DESC"] } });
    expect(request).not.toHaveProperty("variables.scoreAbove");
    const query = await jikanQuery({ sort: "score" });
    expect([query.get("order_by"), query.get("sort"), query.get("min_score")]).toEqual(["score", "desc", null]);
  });

  it("leaves out shows without a score when the lowest come first", async () => {
    const request = await anilistRequest({ reversed: true, sort: "score" });
    expect(request).toMatchObject({ variables: { scoreAbove: 0, sort: ["SCORE"] } });
    const query = await jikanQuery({ reversed: true, sort: "score" });
    expect([query.get("order_by"), query.get("sort"), query.get("min_score")]).toEqual(["score", "asc", "1"]);
  });
});

describe("the other sorts", () => {
  it("turn round too", async () => {
    const title = await anilistRequest({ reversed: true, sort: "title" });
    expect(title).toMatchObject({ variables: { sort: ["TITLE_ROMAJI_DESC"] } });
    const popularity = await anilistRequest({ reversed: true, sort: "popularity" });
    expect(popularity).toMatchObject({ variables: { sort: ["POPULARITY"] } });
    const oldest = await anilistRequest({ reversed: true, sort: "start_date" });
    expect(oldest).toMatchObject({ variables: { sort: ["START_DATE"], startAfter: 10_000_000 } });
    const query = await jikanQuery({ reversed: true, sort: "title" });
    expect(query.get("sort")).toBe("desc");
  });
});
