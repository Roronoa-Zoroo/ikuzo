import { displayTitle } from "./library-types";
import type { HomeSort, LibraryEntry, TitleLanguage } from "./library-types";

interface SortOption {
  label: string;
  /** What the usual direction and the other one are called. */
  directions: readonly [string, string];
}

const SCORE_DIRECTIONS = ["Highest first", "Lowest first"] as const;

export const HOME_SORTS: Record<HomeSort, SortOption> = {
  rating: { directions: SCORE_DIRECTIONS, label: "Rating" },
  score: { directions: SCORE_DIRECTIONS, label: "Your score" },
  start: { directions: ["Newest first", "Oldest first"], label: "Start date" },
  title: { directions: ["A to Z", "Z to A"], label: "Title" },
  updated: { directions: ["Newest first", "Oldest first"], label: "Last updated" },
};

export const HOME_SORT_KEYS: HomeSort[] = ["updated", "title", "rating", "score", "start"];

/** Dates are ISO strings, which sort as plain text. Undefined: the show has none. */
const VALUES: Record<HomeSort, (entry: LibraryEntry, language: TitleLanguage) => number | string | undefined> = {
  rating: ({ anime }) => anime.score,
  score: ({ score }) => (score === 0 ? undefined : score),
  start: ({ anime }) => anime.airedFrom,
  title: ({ anime }, language) => displayTitle(anime, language),
  updated: ({ updatedAt }) => updatedAt,
};

type Compare = (a: number | string, b: number | string) => number;

const comparePlain: Compare = (a, b) => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

/** One collator for the whole list: localeCompare would set one up for every pair of titles. */
const titleComparer = (): Compare => {
  const collator = new Intl.Collator(undefined, { numeric: true });
  return (a, b) => collator.compare(String(a), String(b));
};

/** Orders Home's lists; titles by the name shown. Shows without a score or date come last, whichever way the list is sorted. */
export const homeSorter = (
  sort: HomeSort,
  reversed: boolean,
  language: TitleLanguage
): ((a: LibraryEntry, b: LibraryEntry) => number) => {
  const valueOf = VALUES[sort];
  const compare = sort === "title" ? titleComparer() : comparePlain;
  // Titles usually run upwards, everything else downwards.
  const direction = (sort === "title") === reversed ? -1 : 1;
  return (a, b) => {
    const first = valueOf(a, language);
    const second = valueOf(b, language);
    if (first === undefined || second === undefined) {
      return Number(first === undefined) - Number(second === undefined);
    }
    return direction * compare(first, second);
  };
};
