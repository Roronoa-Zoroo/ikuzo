import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import type { AnimeSummary } from "@ikuzo/anime/types";
import { Image } from "expo-image";
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useCardFlight } from "@/lib/flight";
import { formatDateRange } from "@/lib/format";
import { duration } from "@/lib/motion";
import { loadSavedAnime } from "@/lib/queries";
import { animeKey, displayTitle, useSettings } from "@/lib/store";
import { colors, fontSize, radius, spacing } from "@/lib/theme";

import { ProgressBar } from "./progress-bar";
import { StatusBadge } from "./status-badge";
import { AppText } from "./text";
import { Touchable } from "./touchable";

interface AnimeRowProps {
  anime: AnimeSummary;
  onPress: () => void;
  /** Watched episodes; shows the "3/12" counter and progress bar when set. */
  progress?: number;
  onMore?: () => void;
  /** Overrides the bottom-left text (e.g. calendar air time). */
  footer?: ReactNode;
  /** Small label over the poster, e.g. "EP8". */
  posterLabel?: string;
  trailing?: ReactNode;
  /** Hide the AIRING / NYA badge where every row has the same status (Calendar). */
  showStatus?: boolean;
  /** anYme lists use one line; the calendar allows two. */
  titleLines?: number;
}

const POSTER_WIDTH = 90;
const POSTER_HEIGHT = 110;
const TITLE_SIZE = 17;
const CORNER = 10;
/**
 * The poster has round corners of its own. Cutting them off with the card (overflow: hidden) or
 * giving the card a shadow makes Android draw every row in several steps, in every frame it moves.
 */
const POSTER_CORNERS = { borderBottomLeftRadius: CORNER, borderTopLeftRadius: CORNER } as const;

const styles = StyleSheet.create({
  // Sizes are anYme's cardview_anime_main_optimized layout: 90×110 poster, 10dp corners, 5dp side
  // margins, 17sp title, 13sp dates and progress.
  body: { flex: 1, paddingBottom: 6, paddingLeft: 10, paddingRight: 4, paddingTop: 6 },
  card: {
    backgroundColor: colors.card,
    borderRadius: CORNER,
    flexDirection: "row",
    marginHorizontal: 5,
  },
  away: { opacity: 0 },
  date: { color: colors.text, fontSize: 13, fontWeight: "700", marginTop: 1 },
  footer: { alignItems: "center", flexDirection: "row", gap: spacing.sm, justifyContent: "space-between" },
  footerStart: { alignItems: "center", flexDirection: "row", flexShrink: 1, gap: spacing.sm },
  footerText: { color: colors.text, fontSize: 13, fontWeight: "700" },
  ratingStar: { color: colors.warning },
  more: { borderRadius: radius.pill, marginRight: -4, marginTop: -2, padding: 2 },
  // The poster fills the card's full height, however tall the text makes it.
  poster: { ...POSTER_CORNERS, backgroundColor: colors.surface, minHeight: POSTER_HEIGHT, width: POSTER_WIDTH },
  posterImage: { ...StyleSheet.absoluteFill, ...POSTER_CORNERS },
  posterLabel: {
    backgroundColor: colors.overlay,
    borderRadius: radius.sm,
    bottom: spacing.sm,
    left: spacing.sm,
    // Without a limit, Android sizes a label that wraps ("Plan to watch") as wide as the poster,
    // so it spilled past the poster's right edge.
    maxWidth: POSTER_WIDTH - 2 * spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    position: "absolute",
  },
  posterLabelText: { fontSize: fontSize.sm, fontWeight: "700" },
  // anYme's ProgressBar is an 18dp-tall view with the bar drawn in its middle, which is what
  // leaves the gap between the bar and the bottom of the card.
  progress: { height: 18, justifyContent: "center" },
  spacer: { flex: 1, minHeight: spacing.sm },
  title: { color: colors.textStrong, fontSize: TITLE_SIZE, fontWeight: "700" },
  titleBlock: { flex: 1 },
  titleRow: { flexDirection: "row", gap: spacing.xs },
});

/** The list card used by Home, Bookmarks, Calendar and search results. */
export const AnimeRow = ({
  anime,
  onPress,
  progress,
  onMore,
  footer,
  posterLabel,
  trailing,
  showStatus = true,
  titleLines = 1,
}: AnimeRowProps) => {
  const language = useSettings().titleLanguage;
  const name = displayTitle(anime, language);
  const flight = useCardFlight(animeKey(anime), { image: anime.image, name, nameSize: TITLE_SIZE });
  const total = anime.episodes;
  const ratio = progress !== undefined && total !== null && total > 0 ? Math.min(1, progress / total) : 0;
  const dates = formatDateRange(anime.airedFrom, anime.airedTo, anime.status);

  return (
    // No mount animation: rows are recycled while scrolling, so one would replay on every scroll.
    <Touchable
      accessibilityRole="button"
      card="row"
      onPress={() => {
        flight.depart(onPress);
      }}
      // Reads the show's saved page from disk while the finger is still down (see loadSavedAnime).
      onTouchStart={() => {
        loadSavedAnime(anime);
      }}
      style={styles.card}
    >
      <View style={styles.poster}>
        <View ref={flight.poster} style={[StyleSheet.absoluteFill, flight.away ? styles.away : null]}>
          <Image
            // Kept in memory as well as on disk, so a poster scrolled back into view shows at once.
            cachePolicy="memory-disk"
            contentFit="cover"
            recyclingKey={anime.image}
            source={anime.image}
            style={styles.posterImage}
            // Short: recycled rows show their poster again often, and a long fade looked like flicker.
            transition={duration.press}
          />
        </View>
        {posterLabel === undefined ? null : (
          <View style={styles.posterLabel}>
            <AppText style={styles.posterLabelText}>{posterLabel}</AppText>
          </View>
        )}
      </View>
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <View style={styles.titleBlock}>
            <AppText
              numberOfLines={titleLines}
              ref={flight.title}
              style={[styles.title, flight.away ? styles.away : null]}
            >
              {name}
            </AppText>
            {dates === undefined ? null : (
              <AppText numberOfLines={1} style={styles.date}>
                {dates}
              </AppText>
            )}
          </View>
          {onMore === undefined ? null : (
            <Touchable
              accessibilityLabel="More options"
              accessibilityRole="button"
              borderless
              hitSlop={11}
              onPress={onMore}
              style={styles.more}
            >
              <MaterialCommunityIcons color={colors.text} name="dots-vertical" size={22} />
            </Touchable>
          )}
          {trailing}
        </View>
        <View style={styles.spacer} />
        <View style={styles.footer}>
          <View style={styles.footerStart}>
            {footer ?? (
              <AppText numberOfLines={1} style={styles.footerText}>
                {progress === undefined
                  ? [anime.format, total === null ? undefined : `${total} eps`].filter(Boolean).join(" · ")
                  : `${progress}/${total ?? "?"}`}
              </AppText>
            )}
            {/* The show's average rating, on every card: lists, search, calendar. */}
            {anime.score === undefined ? null : (
              // The star is a text glyph inside the score's own text, so it shares the digits' baseline
              // (an icon beside the text is centred on the line box and sits below the digits).
              <AppText accessibilityLabel={`Rated ${anime.score.toFixed(1)} out of 10`} style={styles.footerText}>
                <Text style={styles.ratingStar}>★</Text> {anime.score.toFixed(1)}
              </AppText>
            )}
          </View>
          {showStatus ? <StatusBadge status={anime.status} /> : null}
        </View>
        {progress === undefined ? null : (
          <View style={styles.progress}>
            <ProgressBar id={`${anime.source}:${anime.id}`} ratio={ratio} />
          </View>
        )}
      </View>
    </Touchable>
  );
};
