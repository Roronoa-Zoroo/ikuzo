import { expect, it } from "vitest";

import { homeSorter } from "./home-sort";
import type { LibraryEntry } from "./library-types";

const show = (title: string, titleEnglish?: string, score?: number, airedFrom?: string): LibraryEntry => ({
  addedAt: 0,
  anime: {
    airedFrom,
    episodes: 12,
    format: "TV",
    genres: [],
    id: 1,
    ids: {},
    score,
    source: "anilist",
    status: "finished",
    synonyms: [],
    title,
    titleEnglish,
  },
  key: title,
  notify: false,
  progress: 0,
  score: 0,
  status: "watching",
  updatedAt: 0,
});

const SHOWS = [
  show("Shingeki no Kyojin", "Attack on Titan", 8.5, "2013-04-07"),
  show("Sousou no Frieren", "Frieren", 9.1, "2023-09-29"),
  show("Dandadan"),
];

const order = (...args: Parameters<typeof homeSorter>): string[] =>
  SHOWS.toSorted(homeSorter(...args)).map(({ anime }) => anime.title);

it("sorts titles by the name shown on the cards", () => {
  expect(order("title", false, "romaji")).toEqual(["Dandadan", "Shingeki no Kyojin", "Sousou no Frieren"]);
  expect(order("title", false, "english")).toEqual(["Shingeki no Kyojin", "Dandadan", "Sousou no Frieren"]);
  expect(order("title", true, "english")).toEqual(["Sousou no Frieren", "Dandadan", "Shingeki no Kyojin"]);
});

it("puts season 2 before season 10", () => {
  const seasons = [show("Show 10"), show("Show 2")].toSorted(homeSorter("title", false, "romaji"));
  expect(seasons.map(({ key }) => key)).toEqual(["Show 2", "Show 10"]);
});

it("keeps shows without a rating or date last, both ways", () => {
  expect(order("rating", false, "romaji")).toEqual(["Sousou no Frieren", "Shingeki no Kyojin", "Dandadan"]);
  expect(order("rating", true, "romaji")).toEqual(["Shingeki no Kyojin", "Sousou no Frieren", "Dandadan"]);
  expect(order("start", true, "romaji")).toEqual(["Shingeki no Kyojin", "Sousou no Frieren", "Dandadan"]);
});
