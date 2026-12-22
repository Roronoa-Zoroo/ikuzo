import type { AnimeSummary } from "@ikuzo/anime/types";
import { StyleSheet } from "react-native";
import { FlatList } from "react-native-gesture-handler";

import { openAnime } from "@/lib/nav";
import { loadSavedAnime } from "@/lib/queries";
import { animeKey, displayTitle, useSettings } from "@/lib/store";
import { spacing } from "@/lib/theme";

import { PosterTile } from "./poster-tile";
import { Section } from "./section";
import { SkeletonTiles } from "./skeleton";
import { describeError } from "./states";
import { AppText } from "./text";

interface AnimeCarouselProps {
  title: string;
  items?: AnimeSummary[];
  loading?: boolean;
  error?: unknown;
  onViewAll?: () => void;
}

/** Tiles a carousel draws at once: a phone's width, and a bit. */
export const CAROUSEL_FIRST_TILES = 4;

const styles = StyleSheet.create({
  row: { gap: spacing.md, paddingHorizontal: spacing.lg },
  status: { paddingHorizontal: spacing.lg },
});

/**
 * Horizontal row of posters inside a section card (Discover, Recommendations, Related). The list
 * comes from Gesture Handler so that a quick flick on it scrolls the row: a plain list notices the
 * drag too late, and a show's page would change tabs instead.
 */
export const AnimeCarousel = ({ title, items, loading = false, error, onViewAll }: AnimeCarouselProps) => {
  const language = useSettings().titleLanguage;
  return (
    <Section actionLabel={onViewAll === undefined ? undefined : "View all"} flush onAction={onViewAll} title={title}>
      {loading ? <SkeletonTiles /> : null}
      {error === undefined || error === null ? null : (
        <AppText style={styles.status} variant="caption">
          {describeError(error)}
        </AppText>
      )}
      {!loading && items !== undefined && items.length === 0 ? (
        <AppText style={styles.status} variant="caption">
          Nothing here yet
        </AppText>
      ) : null}
      <FlatList
        contentContainerStyle={styles.row}
        data={items ?? []}
        horizontal
        // Only what fits on the screen is drawn first; the rest follows a moment later.
        initialNumToRender={CAROUSEL_FIRST_TILES}
        keyExtractor={animeKey}
        renderItem={({ item }) => (
          <PosterTile
            image={item.image}
            opens={animeKey(item)}
            onPress={() => {
              openAnime(item);
            }}
            onTouchStart={() => {
              loadSavedAnime(item);
            }}
            subtitle={[item.format === "Unknown" ? undefined : item.format, item.score?.toFixed(1)]
              .filter(Boolean)
              .join(" · ")}
            title={displayTitle(item, language)}
          />
        )}
        showsHorizontalScrollIndicator={false}
      />
    </Section>
  );
};
