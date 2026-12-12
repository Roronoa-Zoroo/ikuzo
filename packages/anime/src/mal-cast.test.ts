import { afterEach, describe, expect, it, vi } from "vitest";

import { createAniListProvider } from "./anilist";
import { createJikanProvider } from "./jikan";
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

/** Jikan's /anime/{id}/characters response (only the fields Ikuzo reads). */
const jikanCast = {
  data: [
    {
      character: { images: { jpg: { image_url: "luffy.jpg" } }, mal_id: 40, name: "Monkey D., Luffy" },
      role: "Main",
      voice_actors: [{ language: "Japanese", person: { images: {}, mal_id: 1, name: "Tanaka, Mayumi" } }],
    },
  ],
};

const malProvider = () =>
  createMalProvider({ anilist: createAniListProvider(), clientId: "test", jikan: createJikanProvider() });

/** Answers AniList with `aniList` (or a 404) and Jikan with its cast, recording each request's host. */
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
      return await Promise.resolve(Response.json(jikanCast));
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

  it("come from Jikan when AniList does not have the show", async () => {
    const { hosts } = stubFetch(undefined);
    const cast = await malProvider().getCharacters(21);
    expect(hosts).toEqual([ANILIST_HOST, "api.jikan.moe"]);
    expect(cast).toEqual([
      {
        id: 40,
        image: "luffy.jpg",
        name: "Monkey D., Luffy",
        role: "Main",
        voiceActors: [{ id: 1, image: undefined, language: "Japanese", name: "Tanaka, Mayumi" }],
      },
    ]);
  });
});
