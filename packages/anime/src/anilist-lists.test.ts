import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAniListProvider } from "./anilist";
import { parseJson } from "./http";

interface Sent {
  query: string;
  variables: Record<string, unknown>;
}

let sent: Sent[] = [];

const page = (id: number) => ({
  media: [{ id, title: { romaji: `Show ${id}` } }],
  pageInfo: { currentPage: 1, hasNextPage: true },
});

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    await Promise.resolve();
    const request = parseJson<Sent>(init.body);
    sent.push(request);
    const lists = [...request.query.matchAll(/list(?<index>\d+): Page/gu)].map((match) => Number(match.groups?.index));
    return Response.json({ data: Object.fromEntries(lists.map((index) => [`list${index}`, page(index + 1)])) });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AniList lists", () => {
  it("fetches lists asked for together in one request and gives each its own shows", async () => {
    const anilist = createAniListProvider();
    const rows = Promise.all([
      anilist.seasonal(2026, "fall"),
      anilist.browse("airing"),
      anilist.browse("popular"),
      anilist.browse("upcoming"),
      anilist.browse("top"),
      anilist.browse("movies"),
    ]);
    await vi.runAllTimersAsync();
    const lists = await rows;
    expect(sent).toHaveLength(1);
    expect(lists.map((list) => list.items[0]?.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(sent[0]?.variables).toMatchObject({ season0: "FALL", seasonYear0: 2026, status1: "RELEASING" });
    expect(sent[0]?.variables).toMatchObject({ format5: "MOVIE", page5: 1, perPage5: 25 });
  });

  it("sends a search on its own, so it can be cancelled", async () => {
    const anilist = createAniListProvider();
    const both = Promise.all([anilist.browse("top"), anilist.search({ query: "frieren" })]);
    await vi.runAllTimersAsync();
    await both;
    expect(sent).toHaveLength(2);
  });
});
