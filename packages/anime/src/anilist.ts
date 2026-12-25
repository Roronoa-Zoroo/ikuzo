import { createRateLimiter, fetchWithRetry, readJson } from "./http";
import type { RequestOptions } from "./http";
import type {
  Episode,
  AiringStatus,
  AnimeDetail,
  AnimeProvider,
  AnimeStats,
  AnimeSummary,
  BrowseList,
  CharacterRole,
  MediaFormat,
  NextEpisode,
  Paged,
  Person,
  Review,
  Season,
} from "./types";

const ENDPOINT = "https://graphql.anilist.co";
/** AniList allows 90 requests/minute (temporarily 30 when degraded). */
const REQUEST_INTERVAL_MS = 700;
const PER_PAGE = 25;
const MS_PER_SECOND = 1000;
const SECONDS_PER_DAY = 86_400;
const DAYS_PER_WEEK = 7;
const SCORE_SCALE = 10;
const RANDOM_POOL_PAGES = 400;
const HTML_TAG = /<[^>]+>/gu;
const LINE_BREAK = /<br\s*\/?>/giu;
/* AniList markdown, used by descriptions and reviews. */
const SPOILER = /~![\s\S]*?!~/gu;
const MEDIA_EMBED = /\b(?:img\d*%?|youtube|webm)\([^)]*\)/giu;
const LINK = /\[(?<label>[^\]]*)\]\([^)]*\)/gu;
const CENTERED = /~~~(?<text>[\s\S]*?)~~~/gu;
const STRONG = /(?<mark>(?:\*\*|__)+)(?<text>\S(?:[\s\S]*?\S)?)\k<mark>/gu;
const STRIKETHROUGH = /~~(?<text>\S(?:[\s\S]*?\S)?)~~/gu;
/** _italic_ or *italic*, but not the underscore inside a word like snake_case. */
const EMPHASIS = /(?<before>^|[^\w*])(?<mark>[*_])(?<text>\S(?:[^\n]*?\S)?)\k<mark>(?=[^\w*]|$)/gmu;
const HEADING = /^#{1,6}\s+/gmu;
/** Bold marks left without a partner, which AniList shows as plain text but readers don't need. */
const STRAY_STRONG = /(?:\*\*|__)+/gu;
const TRAILING_SPACE = /[ \t]+$/gmu;
const REPEATED_SPACES = /[ \t]{2,}/gu;
const EXTRA_BLANK_LINES = /\n{3,}/gu;

// ── GraphQL ───────────────────────────────────────────────────────────────

const SUMMARY_FIELDS = `
  id idMal isAdult
  title { romaji english native }
  synonyms
  coverImage { extraLarge large }
  bannerImage
  format episodes status duration
  startDate { year month day }
  endDate { year month day }
  season seasonYear
  averageScore popularity genres
  nextAiringEpisode { episode airingAt }
`;

const DETAIL_FIELDS = `
  ${SUMMARY_FIELDS}
  siteUrl description(asHtml: false) source favourites
  studios(isMain: true) { nodes { name } }
  rankings { rank type allTime }
  trailer { id site }
  externalLinks { site url }
  relations { edges { relationType node { id type title { romaji } coverImage { large } } } }
`;

const DETAIL_QUERY = `query ($id: Int) { Media(id: $id, type: ANIME) { ${DETAIL_FIELDS} } }`;

const DETAILS_QUERY = `query ($ids: [Int], $perPage: Int) {
  Page(perPage: $perPage) { media(type: ANIME, id_in: $ids) { ${DETAIL_FIELDS} } } }`;

/** What a list of shows can be narrowed down by: AniList's argument for it, and that argument's type. */
const LIST_ARGUMENTS = {
  format: ["format", "MediaFormat"],
  genres: ["genre_in", "[String]"],
  idIn: ["id_in", "[Int]"],
  idMalIn: ["idMal_in", "[Int]"],
  search: ["search", "String"],
  season: ["season", "MediaSeason"],
  seasonYear: ["seasonYear", "Int"],
  sort: ["sort", "[MediaSort]"],
  status: ["status", "MediaStatus"],
} as const;

type ListVariables = Partial<Record<keyof typeof LIST_ARGUMENTS | "page" | "perPage", unknown>>;

const listAlias = (index: number): string => `list${index}`;

/** One request for several lists. Every variable carries the number of its list; unset ones are left out. */
const listsQuery = (count: number): string => {
  const indexes = Array.from({ length: count }, (_, index) => index);
  const variables = indexes.flatMap((index) => [
    `$page${index}: Int, $perPage${index}: Int`,
    ...Object.entries(LIST_ARGUMENTS).map(([name, [, type]]) => `$${name}${index}: ${type}`),
  ]);
  const lists = indexes.map((index) => {
    const filters = Object.entries(LIST_ARGUMENTS).map(([name, [argument]]) => `${argument}: $${name}${index}`);
    return `${listAlias(index)}: Page(page: $page${index}, perPage: $perPage${index}) {
      pageInfo { hasNextPage currentPage }
      media(type: ANIME, isAdult: false, ${filters.join(", ")}) { ...summary }
    }`;
  });
  return `query (${variables.join(", ")}) { ${lists.join(" ")} } fragment summary on Media { ${SUMMARY_FIELDS} }`;
};

interface FuzzyDate {
  year?: number | null;
  month?: number | null;
  day?: number | null;
}

interface AniListMedia {
  id: number;
  idMal?: number | null;
  isAdult?: boolean;
  title: { romaji?: string | null; english?: string | null; native?: string | null };
  synonyms?: string[];
  coverImage?: { extraLarge?: string | null; large?: string | null };
  bannerImage?: string | null;
  format?: string | null;
  episodes?: number | null;
  status?: string | null;
  duration?: number | null;
  startDate?: FuzzyDate;
  endDate?: FuzzyDate;
  season?: string | null;
  seasonYear?: number | null;
  averageScore?: number | null;
  popularity?: number | null;
  genres?: string[];
  nextAiringEpisode?: { episode: number; airingAt: number } | null;
}

interface AniListDetail extends AniListMedia {
  siteUrl: string;
  description?: string | null;
  source?: string | null;
  favourites?: number | null;
  studios?: { nodes: { name: string }[] };
  rankings?: { rank: number; type: string; allTime: boolean }[];
  trailer?: { id: string; site: string } | null;
  externalLinks?: { site: string; url: string }[];
  relations?: {
    edges: {
      relationType: string;
      node: { id: number; type: string; title: { romaji: string }; coverImage?: { large?: string } };
    }[];
  };
}

interface AniListPage {
  pageInfo: { hasNextPage: boolean; currentPage: number };
  media: AniListMedia[];
}

// ── Mapping helpers ───────────────────────────────────────────────────────

const FORMATS: Record<string, MediaFormat> = {
  MOVIE: "Movie",
  MUSIC: "Music",
  ONA: "ONA",
  OVA: "OVA",
  SPECIAL: "Special",
  TV: "TV",
  TV_SHORT: "TV Short",
};

const FORMATS_REVERSE: Partial<Record<MediaFormat, string>> = {
  Movie: "MOVIE",
  Music: "MUSIC",
  ONA: "ONA",
  OVA: "OVA",
  Special: "SPECIAL",
  TV: "TV",
  "TV Short": "TV_SHORT",
};

const STATUSES: Record<string, AiringStatus> = {
  CANCELLED: "cancelled",
  FINISHED: "finished",
  HIATUS: "hiatus",
  NOT_YET_RELEASED: "upcoming",
  RELEASING: "airing",
};

const STATUSES_REVERSE: Partial<Record<AiringStatus, string>> = {
  airing: "RELEASING",
  cancelled: "CANCELLED",
  finished: "FINISHED",
  hiatus: "HIATUS",
  upcoming: "NOT_YET_RELEASED",
};

const pad = (value: number): string => String(value).padStart(2, "0");

const toDate = (date?: FuzzyDate): string | undefined => {
  const year = date?.year ?? 0;
  const month = date?.month ?? 0;
  const day = date?.day ?? 0;
  if (year === 0) {
    return undefined;
  }
  if (month === 0) {
    return String(year);
  }
  return day === 0 ? `${year}-${pad(month)}` : `${year}-${pad(month)}-${pad(day)}`;
};

const toSeason = (value?: string | null): Season | undefined => {
  const lower = value?.toLowerCase();
  return lower === "winter" || lower === "spring" || lower === "summer" || lower === "fall" ? lower : undefined;
};

const toNextEpisode = (next: AniListMedia["nextAiringEpisode"]): NextEpisode | undefined =>
  next === null || next === undefined ? undefined : { airingAt: next.airingAt * MS_PER_SECOND, episode: next.episode };

/** AniList descriptions contain light HTML; the apps render plain text. */
export const stripHtml = (html?: string | null): string | undefined => {
  const text = html?.replaceAll(LINE_BREAK, "\n").replaceAll(HTML_TAG, "").trim() ?? "";
  return text === "" ? undefined : text;
};

/**
 * AniList descriptions and reviews are markdown mixed with light HTML: bold labels, links, embedded
 * images and ~!spoilers!~. The apps show plain text, so the formatting goes and each spoiler is
 * replaced by "(spoiler)" rather than shown.
 */
export const markdownToText = (markdown?: string | null): string | undefined => {
  const text = markdown
    ?.replaceAll(SPOILER, "(spoiler)")
    .replaceAll(MEDIA_EMBED, "")
    .replaceAll(LINK, "$<label>")
    .replaceAll(CENTERED, "$<text>")
    .replaceAll(STRONG, "$<text>")
    .replaceAll(STRIKETHROUGH, "$<text>")
    .replaceAll(EMPHASIS, "$<before>$<text>")
    .replaceAll(HEADING, "")
    .replaceAll(STRAY_STRONG, "");
  return stripHtml(text)
    ?.replaceAll(TRAILING_SPACE, "")
    .replaceAll(REPEATED_SPACES, " ")
    .replaceAll(EXTRA_BLANK_LINES, "\n\n");
};

const toScore = (averageScore?: number | null): number | undefined =>
  averageScore === null || averageScore === undefined || averageScore === 0 ? undefined : averageScore / SCORE_SCALE;

const toTitle = (media: AniListMedia): string =>
  media.title.romaji ?? media.title.english ?? media.title.native ?? `#${media.id}`;

const toImage = (media: AniListMedia): string | undefined =>
  media.coverImage?.extraLarge ?? media.coverImage?.large ?? undefined;

const toSummary = (media: AniListMedia): AnimeSummary => ({
  airedFrom: toDate(media.startDate),
  airedTo: toDate(media.endDate),
  banner: media.bannerImage ?? undefined,
  durationMinutes: media.duration ?? undefined,
  episodes: media.episodes ?? null,
  format: FORMATS[media.format ?? ""] ?? "Unknown",
  genres: media.genres ?? [],
  id: media.id,
  ids: { anilist: media.id, mal: media.idMal ?? undefined },
  image: toImage(media),
  isAdult: media.isAdult ?? false,
  members: media.popularity ?? undefined,
  nextEpisode: toNextEpisode(media.nextAiringEpisode),
  score: toScore(media.averageScore),
  season: toSeason(media.season),
  source: "anilist",
  status: STATUSES[media.status ?? ""] ?? "unknown",
  synonyms: media.synonyms ?? [],
  title: toTitle(media),
  titleEnglish: media.title.english ?? undefined,
  titleNative: media.title.native ?? undefined,
  year: media.seasonYear ?? media.startDate?.year ?? undefined,
});

const titleCase = (value: string): string =>
  value
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

const toDetail = (media: AniListDetail): AnimeDetail => {
  const groups = new Map<string, AnimeDetail["relations"][number]>();
  for (const edge of media.relations?.edges ?? []) {
    const relation = titleCase(edge.relationType);
    const group = groups.get(relation) ?? { items: [], relation };
    group.items.push({
      id: edge.node.id,
      image: edge.node.coverImage?.large,
      kind: edge.node.type === "ANIME" ? "anime" : "manga",
      title: edge.node.title.romaji,
    });
    groups.set(relation, group);
  }
  const rated = media.rankings?.find((ranking) => ranking.type === "RATED" && ranking.allTime);
  const popular = media.rankings?.find((ranking) => ranking.type === "POPULAR" && ranking.allTime);
  return {
    ...toSummary(media),
    externalLinks: (media.externalLinks ?? []).map((link) => ({ name: link.site, url: link.url })),
    favorites: media.favourites ?? undefined,
    popularity: popular?.rank,
    rank: rated?.rank,
    relations: [...groups.values()],
    sourceMaterial: media.source === null || media.source === undefined ? undefined : titleCase(media.source),
    studios: media.studios?.nodes.map((studio) => studio.name) ?? [],
    synopsis: markdownToText(media.description),
    trailerUrl: media.trailer?.site === "youtube" ? `https://www.youtube.com/watch?v=${media.trailer.id}` : undefined,
    url: media.siteUrl,
  };
};

interface AniListVoiceActor {
  id: number;
  name: { full: string };
  image?: { large?: string };
  languageV2?: string;
}

const toPerson = (va: AniListVoiceActor): Person => ({
  id: va.id,
  image: va.image?.large,
  language: va.languageV2,
  name: va.name.full,
});

/**
 * AniList gives at most 25 characters per page of a show's cast, so the cast query asks for the
 * first pages together (as GraphQL aliases): up to 100 characters, main ones first, in one request.
 */
const CAST_PAGES = 4;
const CAST_PAGE_SIZE = 25;
const castPage = (page: number): string => `page${page}`;
const castPageQuery = (page: number): string =>
  `${castPage(page)}: characters(page: ${page}, sort: [ROLE, RELEVANCE], perPage: ${CAST_PAGE_SIZE}) { edges { role
    node { id name { full } image { large } }
    voiceActors { id name { full } image { large } languageV2 } } }`;
const CAST_FIELDS = Array.from({ length: CAST_PAGES }, (_, index) => castPageQuery(index + 1)).join("\n");

interface AniListCastEdge {
  role: string;
  node: { id: number; name: { full: string }; image?: { large?: string } };
  voiceActors: AniListVoiceActor[];
}

/** The aliased pages of a cast query: page1 to page4. */
type AniListCast = Partial<Record<string, { edges: AniListCastEdge[] }>>;

const toCast = (media: AniListCast): CharacterRole[] => {
  const cast = new Map<number, CharacterRole>();
  for (let page = 1; page <= CAST_PAGES; page += 1) {
    for (const edge of media[castPage(page)]?.edges ?? []) {
      // A character on two pages (ties in the sort) is listed once.
      if (!cast.has(edge.node.id)) {
        cast.set(edge.node.id, {
          id: edge.node.id,
          image: edge.node.image?.large,
          name: edge.node.name.full,
          role: titleCase(edge.role),
          voiceActors: edge.voiceActors.map(toPerson),
        });
      }
    }
  }
  return [...cast.values()];
};

// ── Provider ──────────────────────────────────────────────────────────────

/** One limiter for every AniList call in the app, signed in or not. */
const limit = createRateLimiter(REQUEST_INTERVAL_MS);

/** Runs a GraphQL document against AniList, optionally as the signed-in user. */
const aniListRequest = async <T>(
  document: string,
  variables: Record<string, unknown>,
  options?: RequestOptions
): Promise<T> =>
  await limit(async () => {
    const response = await fetchWithRetry(ENDPOINT, {
      body: JSON.stringify({ query: document, variables }),
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      method: "POST",
      signal: options?.signal,
    });
    const body = await readJson<{ data?: T | null; errors?: { message: string }[] }>(response);
    if (body.data === undefined || body.data === null) {
      throw new Error(body.errors?.[0]?.message ?? "AniList request failed");
    }
    return body.data;
  }, options);

/** Most lists in one request: Discover's rows, well within what AniList accepts. */
const LISTS_PER_REQUEST = 6;

interface ListRequest {
  variables: ListVariables;
  resolve: (page: Promise<AniListPage>) => void;
}

/** Lists asked for just now, which leave together. */
let gathered: ListRequest[] = [];

const sendGathered = (): void => {
  const batch = gathered;
  gathered = [];
  const variables: Record<string, unknown> = {};
  for (const [index, request] of batch.entries()) {
    for (const [name, value] of Object.entries(request.variables)) {
      variables[`${name}${index}`] = value;
    }
  }
  const answer = aniListRequest<Record<string, AniListPage | undefined>>(listsQuery(batch.length), variables);
  for (const [index, request] of batch.entries()) {
    const read = async (): Promise<AniListPage> => {
      const lists = await answer;
      const page = lists[listAlias(index)];
      if (page === undefined) {
        throw new Error("AniList left out a list");
      }
      return page;
    };
    request.resolve(read());
  }
};

/**
 * A list, in one request with every other list asked for at the same moment: Discover's six rows
 * arrive together, and take one of the 30 requests AniList allows a minute.
 */
const gatherList = async (variables: ListVariables): Promise<AniListPage> =>
  // oxlint-disable-next-line promise/avoid-new
  await new Promise<AniListPage>((resolve) => {
    gathered.push({ resolve, variables });
    if (gathered.length === LISTS_PER_REQUEST) {
      sendGathered();
    } else if (gathered.length === 1) {
      const first = gathered;
      setTimeout(() => {
        if (gathered === first) {
          sendGathered();
        }
      }, 0);
    }
  });

/** AniList's airing schedule holds at most 50 episodes a page; 10 pages is plenty. */
const SCHEDULE_PAGE_LIMIT = 10;
/** Streaming links are titled "Episode 3 - The Title". */
const STREAMING_TITLE = /^Episode (?<number>\d+)\s*[-–:]\s*(?<title>.+)$/u;

interface EpisodePage {
  Media: {
    streamingEpisodes?: { title?: string | null }[] | null;
    airingSchedule: { pageInfo: { hasNextPage: boolean }; nodes: { episode: number; airingAt: number }[] };
  } | null;
}

/** Joins air dates (airing schedule) and titles (streaming links) by episode number. */
export const mergeAniListEpisodes = (
  schedule: readonly { episode: number; airingAt: number }[],
  streaming: readonly { title?: string | null }[]
): Episode[] => {
  const byNumber = new Map<number, Episode>();
  for (const { episode, airingAt } of schedule) {
    byNumber.set(episode, {
      airDate: new Date(airingAt * MS_PER_SECOND).toISOString().slice(0, "YYYY-MM-DD".length),
      key: String(episode),
      number: String(episode),
    });
  }
  for (const link of streaming) {
    const match = STREAMING_TITLE.exec(link.title ?? "");
    if (match?.groups !== undefined) {
      const number = Number(match.groups.number);
      byNumber.set(number, {
        key: String(number),
        number: String(number),
        ...byNumber.get(number),
        title: match.groups.title,
      });
    }
  }
  return [...byNumber.values()].toSorted((a, b) => Number(a.number) - Number(b.number));
};

export type AniListClient = AnimeProvider & {
  /** Batch lookup by MyAnimeList id — used to get exact next-episode times for any show. */
  byMalIds: (malIds: number[]) => Promise<AnimeSummary[]>;
  /** A MyAnimeList show's cast from AniList, found by its MyAnimeList id in the same request. */
  castByMalId: (malId: number, options?: RequestOptions) => Promise<CharacterRole[]>;
  /** A MyAnimeList show's reviews from AniList, found the same way. */
  reviewsByMalId: (malId: number, page?: number, options?: RequestOptions) => Promise<Paged<Review>>;
  /** What AniList's users do with and think of a MyAnimeList show, found the same way. */
  statsByMalId: (malId: number, options?: RequestOptions) => Promise<AnimeStats>;
  /** Batch lookup by AniList id, for shows that have no MyAnimeList id. */
  byIds: (ids: number[]) => Promise<AnimeSummary[]>;
  /** The full pages of several shows in one request (at most 50). */
  getAnimeBatch: (ids: number[], options?: RequestOptions) => Promise<AnimeDetail[]>;
};

/** Most ids per batch request (AniList pages hold up to 50 items). */
const BATCH_SIZE = PER_PAGE * 2;

const toPaged = (data: AniListPage): Paged<AnimeSummary> => ({
  hasNextPage: data.pageInfo.hasNextPage,
  items: data.media.map(toSummary),
  page: data.pageInfo.currentPage,
});

const single = async (variables: ListVariables, options?: RequestOptions): Promise<AniListPage> => {
  const numbered = Object.fromEntries(Object.entries(variables).map(([name, value]) => [`${name}0`, value]));
  const data = await aniListRequest<{ list0: AniListPage }>(listsQuery(1), numbered, options);
  return data.list0;
};

/** Looks shows up in batches by `variable` (idMalIn or idIn), one request at a time. */
const batched = async (variable: "idMalIn" | "idIn", ids: number[]): Promise<AnimeSummary[]> => {
  const results: AnimeSummary[] = [];
  for (let start = 0; start < ids.length; start += BATCH_SIZE) {
    const chunk = ids.slice(start, start + BATCH_SIZE);
    // Chunks are sent one by one to respect the rate limit.
    // oxlint-disable-next-line no-await-in-loop
    const data = await single({ page: 1, perPage: chunk.length, [variable]: chunk });
    results.push(...data.media.map(toSummary));
  }
  return results;
};

/** A show by its AniList id, or by its MyAnimeList id: the one that is missing is left out of the request. */
type ShowId = { id: number } | { idMal: number };

const reviewsOf = async (show: ShowId, pageNumber = 1, options?: RequestOptions): Promise<Paged<Review>> => {
  const data = await aniListRequest<{
    Media: {
      reviews: {
        pageInfo: { hasNextPage: boolean };
        nodes: {
          id: number;
          siteUrl: string;
          summary?: string;
          body: string;
          score?: number;
          createdAt: number;
          user: { name: string; avatar?: { large?: string } };
        }[];
      };
    };
  }>(
    `query ($id: Int, $idMal: Int, $page: Int) { Media(id: $id, idMal: $idMal, type: ANIME) {
        reviews(page: $page, perPage: 10, sort: RATING_DESC) { pageInfo { hasNextPage }
          nodes { id siteUrl summary body(asHtml: false) score createdAt user { name avatar { large } } } } } }`,
    { ...show, page: pageNumber },
    options
  );
  return {
    hasNextPage: data.Media.reviews.pageInfo.hasNextPage,
    items: data.Media.reviews.nodes.map((review) => ({
      author: review.user.name,
      avatar: review.user.avatar?.large,
      body: markdownToText(review.body) ?? review.summary ?? "",
      date: new Date(review.createdAt * MS_PER_SECOND).toISOString().slice(0, "YYYY-MM-DD".length),
      id: review.id,
      score: review.score === undefined ? undefined : review.score / SCORE_SCALE,
      spoiler: false,
      url: review.siteUrl,
    })),
    page: pageNumber,
  };
};

const statsOf = async (show: ShowId, options?: RequestOptions): Promise<AnimeStats> => {
  const data = await aniListRequest<{
    Media: {
      stats: {
        statusDistribution: { status: string; amount: number }[];
        scoreDistribution: { score: number; amount: number }[];
      };
    };
  }>(
    `query ($id: Int, $idMal: Int) { Media(id: $id, idMal: $idMal, type: ANIME) { stats {
        statusDistribution { status amount } scoreDistribution { score amount } } } }`,
    { ...show },
    options
  );
  return {
    // AniList scores are 10–100 in steps of 10; normalise to 1–10.
    scores: data.Media.stats.scoreDistribution.map((entry) => ({
      score: entry.score / SCORE_SCALE,
      votes: entry.amount,
    })),
    statuses: data.Media.stats.statusDistribution.map((entry) => ({
      count: entry.amount,
      label: titleCase(entry.status === "CURRENT" ? "WATCHING" : entry.status),
    })),
  };
};

export const createAniListProvider = (): AniListClient => ({
  async browse(list: BrowseList, pageNumber = 1) {
    const variables: Record<BrowseList, ListVariables> = {
      airing: { sort: ["POPULARITY_DESC"], status: "RELEASING" },
      movies: { format: "MOVIE", sort: ["SCORE_DESC"] },
      popular: { sort: ["POPULARITY_DESC"] },
      top: { sort: ["SCORE_DESC"] },
      upcoming: { sort: ["POPULARITY_DESC"], status: "NOT_YET_RELEASED" },
    };
    return toPaged(await gatherList({ ...variables[list], page: pageNumber, perPage: PER_PAGE }));
  },

  async byIds(ids) {
    return await batched("idIn", ids);
  },

  async byMalIds(malIds) {
    return await batched("idMalIn", malIds);
  },

  async genres() {
    const data = await aniListRequest<{ GenreCollection: string[] }>("{ GenreCollection }", {});
    return data.GenreCollection.filter((genre) => genre !== "Hentai");
  },

  async getAnime(id, options) {
    // A show page is what someone just opened: ahead of everything else that waits.
    const data = await aniListRequest<{ Media: AniListDetail }>(
      DETAIL_QUERY,
      { id },
      { priority: "first", ...options }
    );
    return toDetail(data.Media);
  },

  async getAnimeBatch(ids, options) {
    if (ids.length === 0) {
      return [];
    }
    const data = await aniListRequest<{ Page: { media: AniListDetail[] } }>(
      DETAILS_QUERY,
      { ids, perPage: ids.length },
      options
    );
    return data.Page.media.map(toDetail);
  },

  async getCharacter(id) {
    const data = await aniListRequest<{
      Character: {
        id: number;
        siteUrl: string;
        name: { full: string; native?: string; alternative?: string[] };
        image?: { large?: string };
        description?: string;
        favourites?: number;
        media: {
          edges: {
            characterRole: string;
            node: { id: number; title: { romaji: string }; coverImage?: { large?: string } };
            voiceActors: AniListVoiceActor[];
          }[];
        };
      };
    }>(
      `query ($id: Int) { Character(id: $id) {
          id siteUrl name { full native alternative } image { large } description(asHtml: false) favourites
          media(sort: POPULARITY_DESC, type: ANIME) { edges { characterRole
            node { id title { romaji } coverImage { large } }
            voiceActors { id name { full } image { large } languageV2 } } }
        } }`,
      { id }
    );
    const character = data.Character;
    const voiceActors = new Map<number, Person>();
    for (const edge of character.media.edges) {
      for (const va of edge.voiceActors) {
        voiceActors.set(va.id, toPerson(va));
      }
    }
    return {
      about: markdownToText(character.description),
      appearances: character.media.edges.map((edge) => ({
        anime: { id: edge.node.id, image: edge.node.coverImage?.large, title: edge.node.title.romaji },
        role: titleCase(edge.characterRole),
      })),
      favorites: character.favourites,
      id: character.id,
      image: character.image?.large,
      name: character.name.full,
      nameNative: character.name.native,
      nicknames: character.name.alternative?.filter(Boolean) ?? [],
      source: "anilist",
      url: character.siteUrl,
      voiceActors: [...voiceActors.values()],
    };
  },

  async castByMalId(malId, options) {
    const data = await aniListRequest<{ Media: AniListCast }>(
      `query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { ${CAST_FIELDS} } }`,
      { idMal: malId },
      options
    );
    return toCast(data.Media);
  },

  async getCharacters(id, options) {
    const data = await aniListRequest<{ Media: AniListCast }>(
      `query ($id: Int) { Media(id: $id) { ${CAST_FIELDS} } }`,
      { id },
      options
    );
    return toCast(data.Media);
  },

  async getEpisodes(id) {
    const schedule: { episode: number; airingAt: number }[] = [];
    let streaming: { title?: string | null }[] = [];
    for (let schedulePage = 1; schedulePage <= SCHEDULE_PAGE_LIMIT; schedulePage += 1) {
      // oxlint-disable-next-line no-await-in-loop
      const data = await aniListRequest<EpisodePage>(
        `query ($id: Int, $page: Int) { Media(id: $id) { streamingEpisodes { title }
            airingSchedule(page: $page, perPage: 50) { pageInfo { hasNextPage } nodes { episode airingAt } } } }`,
        { id, page: schedulePage }
      );
      if (data.Media === null) {
        break;
      }
      streaming = data.Media.streamingEpisodes ?? streaming;
      schedule.push(...data.Media.airingSchedule.nodes);
      if (!data.Media.airingSchedule.pageInfo.hasNextPage) {
        break;
      }
    }
    // The schedule includes episodes still to come, so their air dates show too.
    return mergeAniListEpisodes(schedule, streaming);
  },

  async getRecommendations(id, options) {
    const data = await aniListRequest<{
      Media: { recommendations: { nodes: { mediaRecommendation: AniListMedia | null }[] } };
    }>(
      `query ($id: Int) { Media(id: $id) { recommendations(sort: RATING_DESC, perPage: 25) { nodes {
          mediaRecommendation { ${SUMMARY_FIELDS} } } } } }`,
      { id },
      options
    );
    return data.Media.recommendations.nodes
      .map((node) => node.mediaRecommendation)
      .filter((media): media is AniListMedia => media !== null && media.isAdult !== true)
      .map(toSummary);
  },

  async getReviews(id, pageNumber, options) {
    return await reviewsOf({ id }, pageNumber, options);
  },

  async getStats(id, options) {
    return await statsOf({ id }, options);
  },

  async random() {
    const randomPage = 1 + Math.floor(Math.random() * RANDOM_POOL_PAGES);
    const result = toPaged(await single({ page: randomPage, perPage: 1, sort: ["POPULARITY_DESC"] }));
    const [first] = result.items;
    if (!first) {
      throw new Error("Could not find a random anime, please try again");
    }
    return first;
  },

  async reviewsByMalId(malId, pageNumber, options) {
    return await reviewsOf({ idMal: malId }, pageNumber, options);
  },

  async schedule(day) {
    // Next occurrence of `day` in the user's local time.
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() + ((day - start.getDay() + DAYS_PER_WEEK) % DAYS_PER_WEEK));
    const from = Math.floor(start.getTime() / MS_PER_SECOND);
    const items = new Map<number, AnimeSummary>();
    for (let pageNumber = 1; ; pageNumber += 1) {
      // oxlint-disable-next-line no-await-in-loop
      const data = await aniListRequest<{
        Page: {
          pageInfo: { hasNextPage: boolean };
          airingSchedules: { episode: number; airingAt: number; media: AniListMedia }[];
        };
      }>(
        `query ($page: Int, $from: Int, $to: Int) { Page(page: $page, perPage: 50) { pageInfo { hasNextPage }
            airingSchedules(airingAt_greater: $from, airingAt_lesser: $to, sort: TIME) {
              episode airingAt media { ${SUMMARY_FIELDS} } } } }`,
        // airingAt_greater leaves out the time itself: one second earlier keeps shows airing at midnight.
        { from: from - 1, page: pageNumber, to: from + SECONDS_PER_DAY }
      );
      for (const entry of data.Page.airingSchedules) {
        if (entry.media.isAdult !== true) {
          items.set(entry.media.id, {
            ...toSummary(entry.media),
            nextEpisode: { airingAt: entry.airingAt * MS_PER_SECOND, episode: entry.episode },
          });
        }
      }
      if (!data.Page.pageInfo.hasNextPage) {
        break;
      }
    }
    return [...items.values()];
  },

  async search(params, options) {
    const hasQuery = (params.query ?? "") !== "";
    const variables: ListVariables = {
      format: params.format === undefined ? undefined : FORMATS_REVERSE[params.format],
      genres: (params.genres?.length ?? 0) > 0 ? params.genres : undefined,
      page: params.page ?? 1,
      perPage: PER_PAGE,
      search: hasQuery ? params.query : undefined,
      season: params.season?.toUpperCase(),
      seasonYear: params.year,
      sort: [hasQuery ? "POPULARITY_DESC" : "SCORE_DESC"],
      status: params.status === undefined ? undefined : STATUSES_REVERSE[params.status],
    };
    return toPaged(await single(variables, options));
  },

  async seasonal(year, season, pageNumber = 1) {
    const data = await gatherList({
      page: pageNumber,
      perPage: PER_PAGE,
      season: season.toUpperCase(),
      seasonYear: year,
      sort: ["POPULARITY_DESC"],
    });
    return toPaged(data);
  },

  source: "anilist",

  async statsByMalId(malId, options) {
    return await statsOf({ idMal: malId }, options);
  },
});
