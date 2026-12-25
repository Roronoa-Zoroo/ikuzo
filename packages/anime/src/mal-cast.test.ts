import { afterEach, describe, expect, it, vi } from "vitest";

import { createAniListProvider } from "./anilist";
import { createMalProvider } from "./mal";

const ANILIST_HOST = "graphql.anilist.co";

const voiceActor = { id: 95_011, image: { large: "va.png" }, languageV2: "Japanese", name: { full: "Mayumi Tanaka" } };

/** AniList's cast for a show, as two aliased pages; Zoro is on both, as ties in the sort can do. */
const aniListCast = {
  data: {
    Media: {
      page1: {
        edges: [
          {
            node: { id: 40, image: { large: "luffy.png" }, name: { full: "Luffy Monkey" } },
            role: "MAIN",
            voiceActors: [voiceActor],
          },
          {
            node: { id: 62, image: { large: "zoro.png" }, name: { full: "Zoro Roronoa" } },
            role: "MAIN",
            voiceActors: [],
          },
        ],
      },
      page2: {
        edges: [
          {
            node: { id: 62, image: { large: "zoro.png" }, name: { full: "Zoro Roronoa" } },
            role: "MAIN",
            voiceActors: [],
          },
          { node: { id: 4, name: { full: "Koby" } }, role: "SUPPORTING", voiceActors: [] },
        ],
      },
      page3: { edges: [] },
      page4: { edges: [] },
    },
  },
};

/** MyAnimeList's /anime/{id}/characters response (only the fields Ikuzo reads). */
const malCast = {
  data: [
    {
      node: { first_name: "Luffy", id: 40, last_name: "Monkey D.", main_picture: { medium: "luffy.jpg" } },
      role: "Main",
    },
  ],
};

const malProvider = () => createMalProvider({ anilist: createAniListProvider(), clientId: "test" });

/** Answers AniList with `aniList` (or a 404) and MyAnimeList with its cast, recording each request's host. */
const stubFetch = (aniList: unknown) => {
  const hosts: string[] = [];
  const bodies: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const { host } = new URL(url);
      hosts.push(host);
      if (host === ANILIST_HOST) {
        bodies.push(typeof init?.body === "string" ? init.body : "");
        return await Promise.resolve(
          aniList === undefined
            ? Response.json({ data: null, errors: [{ message: "Not Found." }] }, { status: 404 })
            : Response.json(aniList)
        );
      }
      return await Promise.resolve(Response.json(malCast));
    })
  );
  return { bodies, hosts };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("MyAnimeList casts", () => {
  it("come from AniList in one request, matched by the MyAnimeList id", async () => {
    const { bodies, hosts } = stubFetch(aniListCast);
    const cast = await malProvider().getCharacters(21);
    expect(hosts).toEqual([ANILIST_HOST]);
    expect(bodies[0]).toContain("Media(idMal: $idMal, type: ANIME)");
    expect(JSON.parse(bodies[0] ?? "{}")).toMatchObject({ variables: { idMal: 21 } });
    expect(cast).toEqual([
      {
        id: 40,
        image: "luffy.png",
        name: "Luffy Monkey",
        role: "Main",
        source: "anilist",
        voiceActors: [{ id: 95_011, image: "va.png", language: "Japanese", name: "Mayumi Tanaka" }],
      },
      { id: 62, image: "zoro.png", name: "Zoro Roronoa", role: "Main", source: "anilist", voiceActors: [] },
      { id: 4, image: undefined, name: "Koby", role: "Supporting", source: "anilist", voiceActors: [] },
    ]);
  });

  it("come from MyAnimeList when AniList does not have the show", async () => {
    const { hosts } = stubFetch(undefined);
    const cast = await malProvider().getCharacters(21);
    expect(hosts).toEqual([ANILIST_HOST, "api.myanimelist.net"]);
    expect(cast).toEqual([
      {
        id: 40,
        image: "luffy.jpg",
        name: "Luffy Monkey D.",
        role: "Main",
        voiceActors: [],
      },
    ]);
  });
});
