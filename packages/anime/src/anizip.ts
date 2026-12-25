import { HttpError } from "./errors";
import { fetchWithTimeout, readJson } from "./http";
import type { RequestOptions } from "./http";
import type { Episode, ExternalIds } from "./types";

/**
 * Episode lists from ani.zip, an open community service that joins AniDB's and TheTVDB's episodes
 * and knows shows by their AniList and MyAnimeList ids. One request holds the whole list, however
 * long the show. (MyAnimeList's official API only knows how many episodes there are.)
 */
const ENDPOINT = "https://api.ani.zip/mappings";
/** AniList stands in when there is no answer by then. */
const PATIENCE_MS = 4000;
const HTTP_NOT_FOUND = 404;
/** Regular episodes are numbered; specials are "S1", credits "C1" and so on. */
const REGULAR = /^\d+$/u;
/** AniDB writes apostrophes as backticks. */
const BACKTICK = /`/gu;

interface AniZipEpisode {
  title?: Partial<Record<string, string | null>> | null;
  airdate?: string | null;
  airDate?: string | null;
  length?: number | null;
}

interface AniZipShow {
  episodes?: Partial<Record<string, AniZipEpisode>> | null;
  mappings?: { anidb_id?: number | null } | null;
}

export interface AniZipEpisodes {
  anidbId: number;
  episodes: Episode[];
}

/** What is not known yet is null, missing or empty. */
const toText = (value: string | null | undefined): string | undefined => {
  const text = value?.replaceAll(BACKTICK, "'").trim() ?? "";
  return text === "" ? undefined : text;
};

const toEpisode = (number: string, episode: AniZipEpisode): Episode => ({
  airDate: toText(episode.airdate ?? episode.airDate),
  key: number,
  lengthMinutes: episode.length ?? undefined,
  number,
  // Without an English title, the Japanese one in Latin letters.
  title: toText(episode.title?.en) ?? toText(episode.title?.["x-jat"]),
  titleNative: toText(episode.title?.ja),
});

/** A show's regular episodes, found by its AniList or MyAnimeList id; undefined when ani.zip has none. */
export const getAniZipEpisodes = async (
  ids: ExternalIds,
  { signal }: RequestOptions = {}
): Promise<AniZipEpisodes | undefined> => {
  const id = ids.anilist ?? ids.mal;
  if (id === undefined) {
    return undefined;
  }
  const url = `${ENDPOINT}?${ids.anilist === undefined ? "mal_id" : "anilist_id"}=${id}`;
  const response = await fetchWithTimeout(url, { signal }, PATIENCE_MS);
  if (response.status === HTTP_NOT_FOUND) {
    return undefined;
  }
  if (!response.ok) {
    throw new HttpError(response.status, url);
  }
  const show = await readJson<AniZipShow>(response);
  const anidbId = show.mappings?.anidb_id ?? undefined;
  const episodes: Episode[] = [];
  for (const [number, episode] of Object.entries(show.episodes ?? {})) {
    if (episode !== undefined && REGULAR.test(number)) {
      episodes.push(toEpisode(number, episode));
    }
  }
  return anidbId === undefined || episodes.length === 0
    ? undefined
    : { anidbId, episodes: episodes.toSorted((a, b) => Number(a.number) - Number(b.number)) };
};
