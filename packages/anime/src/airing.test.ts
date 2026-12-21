import { describe, expect, it } from "vitest";

import { estimateNextEpisode, nextBroadcast } from "./airing";
import type { AnimeSummary } from "./types";

/** Saturdays 23:00 in Tokyo (14:00 UTC). */
const SATURDAY_NIGHT = { day: 6, time: "23:00", timezone: "Asia/Tokyo" };
/** Monday 21 December 2026, noon UTC. */
const NOW = Date.UTC(2026, 11, 21, 12);

const show = (overrides: Partial<AnimeSummary> = {}): AnimeSummary => ({
  broadcast: SATURDAY_NIGHT,
  episodes: 12,
  format: "TV",
  genres: [],
  id: 1,
  ids: { mal: 1 },
  source: "mal",
  status: "airing",
  synonyms: [],
  title: "Show",
  ...overrides,
});

describe("nextBroadcast", () => {
  it("gives the same time whatever the second it is asked at", () => {
    const at = Date.UTC(2026, 11, 26, 14);
    expect(nextBroadcast(SATURDAY_NIGHT, NOW)).toBe(at);
    expect(nextBroadcast(SATURDAY_NIGHT, NOW + 45_000)).toBe(at);
  });
});

describe("estimateNextEpisode", () => {
  it("prefers the exact time while it is still to come", () => {
    const nextEpisode = { airingAt: NOW + 1000, episode: 5 };
    expect(estimateNextEpisode(show({ nextEpisode }), NOW)).toEqual(nextEpisode);
  });

  it("counts weekly slots from the premiere for a running show", () => {
    expect(estimateNextEpisode(show({ airedFrom: "2026-12-05" }), NOW)).toEqual({
      airingAt: Date.UTC(2026, 11, 26, 14),
      episode: 4,
    });
  });

  it("waits for the premiere of a show that has not started", () => {
    expect(estimateNextEpisode(show({ airedFrom: "2027-01-09", status: "upcoming" }), NOW)).toEqual({
      airingAt: Date.UTC(2027, 0, 9, 14),
      episode: 1,
    });
  });

  it("finds a premiere just after midnight, which is the day before in UTC", () => {
    const broadcast = { day: 6, time: "00:30", timezone: "Asia/Tokyo" };
    expect(estimateNextEpisode(show({ airedFrom: "2027-01-09", broadcast, status: "upcoming" }), NOW)).toEqual({
      airingAt: Date.UTC(2027, 0, 8, 15, 30),
      episode: 1,
    });
  });

  it("does not guess when the premiere day is unknown", () => {
    expect(estimateNextEpisode(show({ airedFrom: "2027-04", status: "upcoming" }), NOW)).toBeUndefined();
    expect(estimateNextEpisode(show({ status: "upcoming" }), NOW)).toBeUndefined();
  });

  it("stops after the last episode", () => {
    expect(estimateNextEpisode(show({ airedFrom: "2026-08-01" }), NOW)).toBeUndefined();
  });
});
