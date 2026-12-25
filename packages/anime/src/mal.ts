import type { AniListClient } from "./anilist";
import { HttpError } from "./errors";
import { createRateLimiter, fetchWithRetry, readJson, RequestCancelledError } from "./http";
import type { RequestOptions } from "./http";
import { malNodeToSummary } from "./mal-account";
import type { MalNode } from "./mal-account";
import type {
  AnimeDetail,
  AnimeProvider,
  AnimeStats,
  AnimeSummary,
  BrowseList,
  CharacterRole,
  Paged,
  RelationGroup,
  SearchParams,
} from "./types";

/**
 * MyAnimeList data from the official API (api.myanimelist.net) with only the app's client ID. It
 * has no reviews, score distribution, schedule or search with filters: those come from AniList,
 * which finds shows by their MyAnimeList id. So do casts, as AniList knows the voice actors.
 *
 * The songs and characters used here work, but are missing from the API's documentation.
 */
const API = "https://api.myanimelist.net/v2";
const REQUEST_INTERVAL_MS = 350;
const PAGE_SIZE = 25;
const MIN_QUERY_LENGTH = 3;
const RANDOM_POOL = 2000;

const SUMMARY_FIELDS = [
  "alternative_titles",
  "media_type",
  "status",
  "num_episodes",
  "start_date",
  "end_date",
  "start_season",
  "mean",
  "num_list_users",
  "genres",
  "broadcast",
  "average_episode_duration",
  "nsfw",
].join(",");

const DETAIL_FIELDS = [
  SUMMARY_FIELDS,
  "synopsis",
  "rank",
  "popularity",
  "rating",
  "source",
  "studios",
  "related_anime",
  "recommendations",
  "statistics",
].join(",");

const RANKINGS: Record<BrowseList, string> = {
  airing: "airing",
  movies: "movie",
  popular: "bypopularity",
  top: "all",
  upcoming: "upcoming",
};

const RATINGS: Record<string, string> = {
  g: "G - All Ages",
  pg: "PG - Children",
  pg_13: "PG-13 - Teens 13 or older",
  r: "R - 17+ (violence & profanity)",
  "r+": "R+ - Mild Nudity",
  rx: "Rx - Hentai",
};

interface MalDetailNode extends MalNode {
  synopsis?: string;
  rank?: number;
  popularity?: number;
  rating?: string;
  source?: string;
  studios?: { name: string }[];
  related_anime?: { node: MalNode; relation_type_formatted: string }[];
  recommendations?: { node: MalNode }[];
  statistics?: { status?: Record<string, string | number> };
}

interface MalPage {
  data: { node: MalNode }[];
  paging?: { next?: string };
}

const titleCase = (value: string): string =>
  value
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

const toRelations = (related: MalDetailNode["related_anime"]): RelationGroup[] => {
  const groups = new Map<string, RelationGroup>();
  for (const item of related ?? []) {
    const group = groups.get(item.relation_type_formatted) ?? { items: [], relation: item.relation_type_formatted };
    group.items.push({ id: item.node.id, image: item.node.main_picture?.large, kind: "anime", title: item.node.title });
    groups.set(item.relation_type_formatted, group);
  }
  return [...groups.values()];
};

const toDetail = (node: MalDetailNode): AnimeDetail => ({
  ...malNodeToSummary(node),
  externalLinks: [],
  popularity: node.popularity,
  rank: node.rank,
  rating: node.rating === undefined ? undefined : (RATINGS[node.rating] ?? node.rating.toUpperCase()),
  relations: toRelations(node.related_anime),
  sourceMaterial: node.source === undefined ? undefined : titleCase(node.source),
  studios: (node.studios ?? []).map((studio) => studio.name),
  synopsis: node.synopsis,
  url: `https://myanimelist.net/anime/${node.id}`,
});

const STATUS_LABELS: [string, string][] = [
  ["watching", "Watching"],
  ["completed", "Completed"],
  ["on_hold", "On hold"],
  ["dropped", "Dropped"],
  ["plan_to_watch", "Plan to watch"],
];

const HTTP_NOT_FOUND = 404;
/** Most characters the official API lists in one request. */
const CAST_SIZE = 100;
const LINE_BREAK = /<br\s*\/?>/giu;
const SPOILER = /\[spoiler\][\s\S]*?\[\/spoiler\]/giu;
const EXTRA_BLANK_LINES = /\n\s*\n\s*\n/gu;
/** The entities MyAnimeList's texts use. */
const ENTITIES: Record<string, string> = { "&#039;": "'", "&amp;": "&", "&gt;": ">", "&lt;": "<", "&quot;": '"' };
const ENTITY = /&(?:#039|amp|gt|lt|quot);/gu;
/** Songs are numbered "#01:". */
const NUMBER_SIGN = /^#(?=\w+:)/u;

interface MalCharacter {
  id: number;
  first_name?: string;
  last_name?: string;
  main_picture?: { medium?: string };
}

const toCharacterName = (character: MalCharacter): string =>
  [character.first_name, character.last_name].filter(Boolean).join(" ");

/** A character's biography as plain text, with each spoiler replaced by "(spoiler)" as in AniList's. */
const toBiography = (html = ""): string | undefined => {
  const text = html
    .replaceAll("\r\n", "")
    .replaceAll(SPOILER, "(spoiler)")
    .replaceAll(LINE_BREAK, "\n")
    .replaceAll(ENTITY, (entity) => ENTITIES[entity] ?? entity)
    .replaceAll(EXTRA_BLANK_LINES, "\n\n")
    .trim();
  return text === "" ? undefined : text;
};

const toSongs = (songs: { text: string }[] = []): string[] => songs.map((song) => song.text.replace(NUMBER_SIGN, ""));

/** What AniList knows about a show, or `nothing` when it does not have the show. */
const fromAniList = async <T>(answer: Promise<T>, nothing: T): Promise<T> => {
  try {
    return await answer;
  } catch (error) {
    if (error instanceof HttpError && error.status === HTTP_NOT_FOUND) {
      return nothing;
    }
    throw error;
  }
};

export interface MalProviderOptions {
  clientId: string;
  /** AniList, for what the official API lacks. */
  anilist: AniListClient;
}

export const createMalProvider = ({ clientId, anilist }: MalProviderOptions): AnimeProvider => {
  const limit = createRateLimiter(REQUEST_INTERVAL_MS);

  const get = async <T>(
    path: string,
    params: Record<string, string | number>,
    options: RequestOptions = {}
  ): Promise<T> => {
    const query = new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)]));
    return await limit(async () => {
      const response = await fetchWithRetry(`${API}${path}?${query.toString()}`, {
        headers: { "X-MAL-CLIENT-ID": clientId },
        signal: options.signal,
      });
      return await readJson<T>(response);
    }, options);
  };

  const page = async (
    path: string,
    params: Record<string, string | number>,
    pageNumber: number,
    options?: RequestOptions
  ): Promise<Paged<AnimeSummary>> => {
    const offset = (pageNumber - 1) * PAGE_SIZE;
    const result = await get<MalPage>(
      path,
      { ...params, fields: SUMMARY_FIELDS, limit: PAGE_SIZE, nsfw: "false", offset },
      options
    );
    return {
      hasNextPage: result.paging?.next !== undefined,
      items: result.data.map((item) => malNodeToSummary(item.node)).filter((anime) => anime.isAdult !== true),
      page: pageNumber,
    };
  };

  const detail = async (id: number, options?: RequestOptions): Promise<MalDetailNode> =>
    await get<MalDetailNode>(`/anime/${id}`, { fields: DETAIL_FIELDS }, options);

  return {
    async browse(list, pageNumber = 1) {
      return await page("/anime/ranking", { ranking_type: RANKINGS[list] }, pageNumber);
    },

    genres: anilist.genres,

    async getAnime(id, options) {
      // A show page is what someone just opened: ahead of everything else that waits.
      return toDetail(await detail(id, { priority: "first", ...options }));
    },

    async getCharacter(id) {
      const character = await get<
        MalCharacter & {
          alternative_name?: string;
          biography?: string;
          num_favorites?: number;
          animeography?: { node: MalNode; role: string }[];
        }
      >(`/characters/${id}`, {
        fields: "first_name,last_name,alternative_name,biography,main_picture,num_favorites,animeography",
      });
      return {
        about: toBiography(character.biography),
        appearances: (character.animeography ?? []).map(({ node, role }) => ({
          anime: { id: node.id, image: node.main_picture?.large ?? node.main_picture?.medium, title: node.title },
          role,
        })),
        favorites: character.num_favorites,
        id: character.id,
        image: character.main_picture?.medium,
        name: toCharacterName(character),
        nicknames:
          character.alternative_name === undefined ? [] : character.alternative_name.split(", ").filter(Boolean),
        source: "mal",
        url: `https://myanimelist.net/character/${character.id}`,
        voiceActors: [],
      };
    },

    async getCharacters(id, options) {
      try {
        const cast = await anilist.castByMalId(id, options);
        if (cast.length > 0) {
          return cast.map((character): CharacterRole => ({ ...character, source: "anilist" }));
        }
      } catch (error) {
        if (error instanceof RequestCancelledError) {
          throw error;
        }
        // Not on AniList, or AniList unreachable: the official API has the characters, without voices.
      }
      const { data } = await get<{ data: { node: MalCharacter; role: string }[] }>(
        `/anime/${id}/characters`,
        { fields: "id,first_name,last_name,main_picture,role", limit: CAST_SIZE },
        options
      );
      return data.map(({ node, role }): CharacterRole => ({
        id: node.id,
        image: node.main_picture?.medium,
        name: toCharacterName(node),
        role,
        voiceActors: [],
      }));
    },

    async getRecommendations(id, options) {
      const node = await detail(id, options);
      return (node.recommendations ?? []).map((item) => malNodeToSummary(item.node));
    },

    async getReviews(id, pageNumber = 1, options = {}) {
      return await fromAniList(anilist.reviewsByMalId(id, pageNumber, options), {
        hasNextPage: false,
        items: [],
        page: pageNumber,
      });
    },

    async getStats(id, options) {
      const [node, { scores }] = await Promise.all([
        get<MalDetailNode>(`/anime/${id}`, { fields: "statistics" }, options),
        // The list counts are worth showing without the scores.
        anilist.statsByMalId(id, options).catch((error: unknown): AnimeStats => {
          if (error instanceof RequestCancelledError) {
            throw error;
          }
          return { scores: [], statuses: [] };
        }),
      ]);
      const counts = node.statistics?.status ?? {};
      return {
        scores,
        statuses: STATUS_LABELS.map(([key, label]) => ({ count: Number(counts[key] ?? 0), label })),
      };
    },

    async getThemes(id) {
      const node = await get<{ opening_themes?: { text: string }[]; ending_themes?: { text: string }[] }>(
        `/anime/${id}`,
        { fields: "opening_themes,ending_themes" }
      );
      return { endings: toSongs(node.ending_themes), openings: toSongs(node.opening_themes) };
    },

    async random() {
      const offset = Math.floor(Math.random() * RANDOM_POOL);
      const result = await get<MalPage>("/anime/ranking", {
        fields: SUMMARY_FIELDS,
        limit: 1,
        offset,
        ranking_type: "bypopularity",
      });
      const [first] = result.data;
      if (first === undefined) {
        throw new Error("Could not find a random anime, please try again");
      }
      return malNodeToSummary(first.node);
    },

    // AniList has exact air times for the week; its shows carry their MAL ids.
    schedule: anilist.schedule,

    async search(params: SearchParams, options) {
      const queryText = params.query?.trim() ?? "";
      const hasFilters =
        params.format !== undefined ||
        params.status !== undefined ||
        params.year !== undefined ||
        (params.genres?.length ?? 0) > 0;
      // The official API only searches by title (3+ characters).
      if (hasFilters || queryText.length < MIN_QUERY_LENGTH) {
        return await anilist.search(params, options);
      }
      return await page("/anime", { q: queryText }, params.page ?? 1, options);
    },

    async seasonal(year, season, pageNumber = 1) {
      return await page(`/anime/season/${year}/${season}`, { sort: "anime_num_list_users" }, pageNumber);
    },

    source: "mal",
  };
};
