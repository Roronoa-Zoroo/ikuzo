import { estimateNextEpisode } from "@ikuzo/anime/airing";
import { HttpError } from "@ikuzo/anime/errors";
import { completeIds } from "@ikuzo/anime/ids";
import type {
  AnimeDetail,
  AnimeSummary,
  BrowseList,
  Episode,
  NextEpisode,
  Paged,
  SearchParams,
  Season,
  Source,
} from "@ikuzo/anime/types";
import {
  hashKey,
  keepPreviousData,
  onlineManager,
  QueryClient,
  queryOptions,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import { experimental_createQueryPersister } from "@tanstack/react-query-persist-client";
import { useMemo } from "react";

import { kv } from "./kv";
import { previewOf } from "./nav";
import { pages } from "./pages";
import { anidb, anilist, getProvider } from "./sources";
import { getEntry, useEntries } from "./store";
import type { LibraryEntry } from "./store";
import { useNow } from "./use-now";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const STALE_DEFAULT_MS = 30 * MINUTE_MS;
/** anYme's refresh rule for show pages, which suits pages that rarely change. */
const FRESH_UPCOMING_MS = HOUR_MS;
const FRESH_AIRING_MS = 2 * DAY_MS;
const FRESH_OLD_FINISHED_MS = 14 * DAY_MS;
const FRESH_DEFAULT_MS = 5 * DAY_MS;
/** Shows that finished before this year are settled; their pages are checked least often. */
const SETTLED_BEFORE_YEAR = 2017;
const HTTP_CLIENT_ERROR = 400;
const HTTP_SERVER_ERROR = 500;
const HTTP_TOO_MANY_REQUESTS = 429;
/** The HTTP layer already retries 429 / 5xx; one more try here covers flaky networks. */
const MAX_QUERY_RETRIES = 1;

const shouldRetry = (failureCount: number, error: unknown): boolean => {
  // Without a connection, say so at once: what failed loads by itself when the connection is back.
  if (!onlineManager.isOnline()) {
    return false;
  }
  // Requests the server refused (404, 400…) cannot succeed by asking again.
  if (
    error instanceof HttpError &&
    error.status >= HTTP_CLIENT_ERROR &&
    error.status < HTTP_SERVER_ERROR &&
    error.status !== HTTP_TOO_MANY_REQUESTS
  ) {
    return false;
  }
  return failureCount < MAX_QUERY_RETRIES;
};

const nextPage = (last: Paged<unknown>): number | undefined => (last.hasNextPage ? last.page + 1 : undefined);

export const queryClient = new QueryClient({
  defaultOptions: {
    // Without a connection an action fails with a message, instead of waiting for one.
    mutations: { networkMode: "always" },
    queries: {
      gcTime: 6 * HOUR_MS,
      // Saved data is shown straight away, even offline; a refresh only runs when there is a network.
      networkMode: "offlineFirst",
      retry: shouldRetry,
      staleTime: STALE_DEFAULT_MS,
    },
  },
});

/**
 * How long a saved show page is used as it is, before Ikuzo asks the server again. The same rule
 * as anYme: an upcoming show changes often, an old finished one hardly ever.
 */
const freshFor = (anime: Partial<AnimeDetail> | undefined): number => {
  if (anime === undefined) {
    return 0;
  }
  if (anime.status === "upcoming") {
    return FRESH_UPCOMING_MS;
  }
  if (anime.status === "airing") {
    return FRESH_AIRING_MS;
  }
  const year = anime.year ?? Number(anime.airedFrom?.slice(0, 4));
  return anime.status === "finished" && year < SETTLED_BEFORE_YEAR ? FRESH_OLD_FINISHED_MS : FRESH_DEFAULT_MS;
};

const savedShow = (data: unknown): Partial<AnimeDetail> | undefined =>
  typeof data === "object" && data !== null ? (data satisfies object) : undefined;

/**
 * Show and character pages are kept on the phone with no expiry, like anYme kept them in its
 * database; only when they take up too much room do the oldest go (lib/pages.ts). Each page is its
 * own row in storage, read when the page is opened and written when a fresh copy arrives, so saving
 * never re-writes everything (which would stutter the app). A saved copy is shown straight away; it
 * is refreshed when it is due and there is a network.
 */
const offlinePages = experimental_createQueryPersister({
  // Bump when the shape of saved data changes, so old copies are thrown away.
  buster: "1",
  maxAge: Number.POSITIVE_INFINITY,
  prefix: "ikuzo-page",
  storage: pages,
});

const OFFLINE = { gcTime: HOUR_MS, persister: offlinePages.persisterFn } as const;

queryClient.setQueryDefaults(["anime"], {
  ...OFFLINE,
  staleTime: (query) => freshFor(savedShow(query.state.data)),
});
for (const key of ["characters", "character", "recommendations", "stats", "themes"]) {
  queryClient.setQueryDefaults([key], { ...OFFLINE, staleTime: FRESH_DEFAULT_MS });
}
for (const key of ["episodes", "genres"]) {
  queryClient.setQueryDefaults([key], OFFLINE);
}

/** Build 14 saved every page in one blob; pages are now saved one by one. */
void kv.removeItem("ikuzo-offline-cache");

const SOURCE_URLS: Record<Source, (id: number) => string> = {
  anilist: (id) => `https://anilist.co/anime/${id}`,
  mal: (id) => `https://myanimelist.net/anime/${id}`,
};

/**
 * What is already known about a show before its page loads: the card that was tapped, or the
 * library's copy. The page draws from it at once, and it stands in when offline.
 */
export const previewDetail = (source: Source, id: number): AnimeDetail | undefined => {
  const anime = getEntry(`${source}:${id}`)?.anime ?? previewOf(source, id);
  if (anime === undefined) {
    return undefined;
  }
  return { ...anime, externalLinks: [], relations: [], studios: [], url: SOURCE_URLS[source](id) };
};

/**
 * The show-page query, defined once. `queryOptions` keeps the key and the fetch function
 * together (and typed), so the screen, prefetching and the cache writes below can never drift.
 */
export const animeQuery = (source: Source, id: number) =>
  queryOptions({
    queryFn: async () => await getProvider(source).getAnime(id),
    queryKey: ["anime", source, id],
  });

export const useAnime = (source: Source, id: number) =>
  useQuery({ ...animeQuery(source, id), placeholderData: () => previewDetail(source, id) });

const isDetail = (value: unknown): value is AnimeDetail =>
  typeof value === "object" && value !== null && "id" in value && "source" in value && "synopsis" in value;

/**
 * Called when a finger touches a show's card, about 100 ms before the tap completes. If that
 * show's page is saved on disk, it is read into memory now, so the page opens complete on its
 * very first frame instead of drawing the preview and redrawing mid-animation.
 *
 * Disk only, never the network: a finger landing on a card also starts every scroll, and
 * fetching for each of those would spend the APIs' rate limits on shows you never open.
 */
export const loadSavedAnime = (anime: Pick<AnimeSummary, "source" | "id">): void => {
  const { queryKey } = animeQuery(anime.source, anime.id);
  if (queryClient.getQueryData(queryKey) !== undefined) {
    return;
  }
  void offlinePages.retrieveQuery(hashKey(queryKey), (saved) => {
    const { data, dataUpdatedAt } = saved.state;
    // Keep the saved time: the page's freshness rule still decides when to refetch it.
    if (isDetail(data) && queryClient.getQueryData(queryKey) === undefined) {
      queryClient.setQueryData(queryKey, data, { updatedAt: dataUpdatedAt });
    }
  });
};

/**
 * Puts show pages fetched elsewhere (pull to refresh on Home) into the cache and on disk, so
 * opening one of them right after shows the full page at once, even offline.
 */
export const saveAnimePages = (shows: readonly AnimeDetail[]): void => {
  for (const show of shows) {
    const { queryKey } = animeQuery(show.source, show.id);
    queryClient.setQueryData(queryKey, show);
    void offlinePages.persistQueryByKey(queryKey, queryClient);
  }
};

export const useCharacters = (source: Source, id: number) =>
  useQuery({
    // The signal drops the request when the page is left before it was sent.
    queryFn: async ({ signal }) => await getProvider(source).getCharacters(id, { signal }),
    queryKey: ["characters", source, id],
  });

export const useRecommendations = (source: Source, id: number) =>
  useQuery({
    queryFn: async ({ signal }) => await getProvider(source).getRecommendations(id, { signal }),
    queryKey: ["recommendations", source, id],
  });

export const useReviews = (source: Source, id: number) =>
  useInfiniteQuery({
    getNextPageParam: nextPage,
    initialPageParam: 1,
    queryFn: async ({ pageParam, signal }) => await getProvider(source).getReviews(id, pageParam, { signal }),
    queryKey: ["reviews", source, id],
  });

export const useAnimeStats = (source: Source, id: number) =>
  useQuery({
    queryFn: async ({ signal }) => await getProvider(source).getStats(id, { signal }),
    queryKey: ["stats", source, id],
  });

export const useThemes = (source: Source, id: number, malId?: number) =>
  useQuery({
    enabled: source === "mal" || malId !== undefined,
    // Only MyAnimeList lists opening/ending songs, so AniList shows use their MAL id.
    queryFn: async () => {
      const jikan = getProvider("mal");
      return (await jikan.getThemes?.(source === "mal" ? id : (malId ?? id))) ?? { endings: [], openings: [] };
    },
    queryKey: ["themes", source, id],
  });

export const useCharacter = (source: Source, id: number) =>
  useQuery({
    queryFn: async () => await getProvider(source).getCharacter(id),
    queryKey: ["character", source, id],
  });

export const useBrowse = (source: Source, list: BrowseList) =>
  useInfiniteQuery({
    getNextPageParam: nextPage,
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => await getProvider(source).browse(list, pageParam),
    queryKey: ["browse", source, list],
  });

export const useSearch = (source: Source, params: SearchParams, enabled = true) =>
  useInfiniteQuery({
    enabled,
    getNextPageParam: nextPage,
    initialPageParam: 1,
    // The signal drops searches for text that has changed since.
    queryFn: async ({ pageParam, signal }) =>
      await getProvider(source).search({ ...params, page: pageParam }, { signal }),
    queryKey: ["search", source, params],
  });

export const useSeasonal = (source: Source, year: number, season: Season) =>
  useInfiniteQuery({
    getNextPageParam: nextPage,
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => await getProvider(source).seasonal(year, season, pageParam),
    queryKey: ["seasonal", source, year, season],
  });

export const useSchedule = (source: Source, day: number) =>
  useQuery({
    queryFn: async () => await getProvider(source).schedule(day),
    queryKey: ["schedule", source, day],
    staleTime: HOUR_MS,
  });

export const useGenres = (source: Source) =>
  useQuery({
    queryFn: async () => await getProvider(source).genres(),
    queryKey: ["genres", source],
    staleTime: Number.POSITIVE_INFINITY,
  });

export interface EpisodeList {
  /** Where the list came from, shown as the link on the Episodes tab. */
  site: "AniDB" | "MyAnimeList" | "AniList";
  url: string;
  episodes: Episode[];
}

const fromAniDb = async (anidbId: number): Promise<EpisodeList | null> => {
  if (anidb === undefined) {
    return null;
  }
  const show = await anidb.getAnime(anidbId);
  return {
    episodes: show.episodes.map((episode) => ({
      airDate: episode.airDate,
      key: String(episode.id),
      lengthMinutes: episode.lengthMinutes,
      number: episode.number,
      title: episode.title,
      titleNative: episode.titleNative,
    })),
    site: "AniDB",
    url: show.url,
  };
};

const fromMyAnimeList = async (malId: number): Promise<EpisodeList | null> => {
  const episodes = (await getProvider("mal").getEpisodes?.(malId)) ?? [];
  return episodes.length === 0
    ? null
    : { episodes, site: "MyAnimeList", url: `https://myanimelist.net/anime/${malId}/episodes` };
};

const fromAniList = async (anilistId: number): Promise<EpisodeList | null> => {
  const episodes = (await anilist.getEpisodes?.(anilistId)) ?? [];
  return episodes.length === 0 ? null : { episodes, site: "AniList", url: `https://anilist.co/anime/${anilistId}` };
};

/** The first list that arrived, in order of preference; throws only when every site failed. */
const firstList = (results: PromiseSettledResult<EpisodeList | null>[]): EpisodeList | null => {
  for (const result of results) {
    if (result.status === "fulfilled" && result.value !== null) {
      return result.value;
    }
  }
  const failure = results.find((result) => result.status === "rejected");
  if (failure !== undefined && results.every((result) => result.status === "rejected")) {
    throw failure.reason;
  }
  return null;
};

/**
 * A show's episode list. AniDB's when this build has an AniDB client (it has specials and
 * lengths). Otherwise MyAnimeList (through Jikan) and AniList are asked at the same time and
 * MyAnimeList's list wins when both answer: if one site is down or blocked, the other covers
 * it without waiting. null when no site lists episodes. Saved for offline like show pages.
 */
export const useEpisodes = (anime: AnimeSummary) =>
  useQuery({
    queryFn: async () => {
      const { ids: known } = anime;
      // The id lookup only fills in missing ids; if it fails, use the ones we have.
      const needsLookup = anidb !== undefined || known.mal === undefined || known.anilist === undefined;
      const ids = needsLookup ? await completeIds(known).catch(() => known) : known;
      const fromAniDbFirst = ids.anidb === undefined ? null : await fromAniDb(ids.anidb).catch(() => null);
      if (fromAniDbFirst !== null) {
        return fromAniDbFirst;
      }
      return firstList(
        await Promise.allSettled([
          ids.mal === undefined ? Promise.resolve(null) : fromMyAnimeList(ids.mal),
          ids.anilist === undefined ? Promise.resolve(null) : fromAniList(ids.anilist),
        ])
      );
    },
    queryKey: ["episodes", anime.source, anime.id],
    staleTime: freshFor(anime),
  });

export interface Airing {
  entry: LibraryEntry;
  episode: number;
  airingAt: number;
}

const isAiringCandidate = (entry: LibraryEntry): boolean =>
  (entry.anime.status === "airing" || entry.anime.status === "upcoming") &&
  (entry.status === "watching" || entry.status === "planned" || entry.status === "onHold");

const sortedIds = (ids: (number | undefined)[]): number[] =>
  [...new Set(ids.filter((id): id is number => id !== undefined))].toSorted((a, b) => a - b);

/**
 * Next episode for every airing/upcoming show in the library. AniList knows exact times, so
 * shows are looked up there (by MAL id, or AniList id for shows without one); anything AniList
 * does not know falls back to the weekly broadcast slot.
 *
 * Only the air times are fetched; they are combined with the live library here, so changes
 * such as turning notifications on show up (and reschedule reminders) immediately.
 */
export const useLibraryAiring = () => {
  const entries = useEntries();
  const candidates = useMemo(() => entries.filter(isAiringCandidate), [entries]);
  const malIds = useMemo(() => sortedIds(candidates.map((entry) => entry.anime.ids.mal)), [candidates]);
  const aniListIds = useMemo(
    () =>
      sortedIds(
        candidates.filter((entry) => entry.anime.ids.mal === undefined).map((entry) => entry.anime.ids.anilist)
      ),
    [candidates]
  );

  const times = useQuery({
    queryFn: async (): Promise<Record<string, NextEpisode | undefined>> => {
      const result: Record<string, NextEpisode | undefined> = {};
      for (const show of await anilist.byMalIds(malIds)) {
        result[`mal:${show.ids.mal ?? ""}`] = show.nextEpisode;
      }
      for (const show of await anilist.byIds(aniListIds)) {
        result[`anilist:${show.id}`] = show.nextEpisode;
      }
      return result;
    },
    // Adding or finishing one show does not send every countdown back to an estimate.
    placeholderData: keepPreviousData,
    queryKey: ["library-airing-times", malIds, aniListIds],
    staleTime: 15 * MINUTE_MS,
  });

  // Re-evaluated every minute, so shows that just aired move on to their next episode.
  const now = useNow();
  const data = useMemo((): Airing[] => {
    // Until the exact times arrive, each show's saved next episode (or weekly slot) is used, so
    // the calendar shows at once instead of a spinner.
    const known = times.data ?? {};
    const result: Airing[] = [];
    for (const entry of candidates) {
      const { mal, anilist: aniListId } = entry.anime.ids;
      const exactKey = mal === undefined ? `anilist:${aniListId ?? ""}` : `mal:${mal}`;
      const fresh = exactKey in known ? known[exactKey] : entry.anime.nextEpisode;
      const next = estimateNextEpisode({ ...entry.anime, nextEpisode: fresh }, now);
      if (next !== undefined) {
        result.push({ airingAt: next.airingAt, entry, episode: next.episode });
      }
    }
    return result.toSorted((a, b) => a.airingAt - b.airingAt);
  }, [candidates, now, times.data]);

  return {
    data,
    error: times.error,
    isError: times.isError,
    isPending: false,
    isRefetching: times.isRefetching,
    refetch: times.refetch,
    /** The exact air times have arrived (reminders wait for them). */
    settled: times.data !== undefined && !times.isPlaceholderData,
  };
};
