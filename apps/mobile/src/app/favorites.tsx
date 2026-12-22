import { router } from "expo-router";
import { useState } from "react";
import { FlatList, StyleSheet, useWindowDimensions, View } from "react-native";

import { Header } from "@/components/header";
import { PosterTile } from "@/components/poster-tile";
import { EmptyState } from "@/components/states";
import { TabStrip } from "@/components/tab-strip";
import { openAnime, openCharacter } from "@/lib/nav";
import { loadSavedAnime } from "@/lib/queries";
import { animeKey, displayTitle, library, useFavoriteCharacters, useFavoriteShows, useSettings } from "@/lib/store";
import { colors, spacing } from "@/lib/theme";

type FavoriteTab = "shows" | "characters";
const MIN_COLUMNS = 3;
/** Wider screens (tablets, landscape) get more columns instead of bigger posters. */
const TARGET_TILE_WIDTH = 120;

const styles = StyleSheet.create({
  columns: { gap: spacing.md },
  /** Same place as the empty lists elsewhere (RowList), not centred in the screen. */
  empty: { paddingTop: 80 },
  grid: { gap: spacing.lg, padding: spacing.md },
  screen: { backgroundColor: colors.background, flex: 1 },
});

/** Columns and tile size that exactly fill the screen between the grid's side paddings. */
const useGrid = () => {
  const { width } = useWindowDimensions();
  const room = width - 2 * spacing.md;
  const columns = Math.max(MIN_COLUMNS, Math.floor((room + spacing.md) / (TARGET_TILE_WIDTH + spacing.md)));
  return { columns, tileWidth: Math.floor((room - (columns - 1) * spacing.md) / columns) };
};

const FavoritesScreen = () => {
  const { columns, tileWidth } = useGrid();
  const [tab, setTab] = useState<FavoriteTab>("shows");
  const showList = useFavoriteShows();
  const characterList = useFavoriteCharacters();
  const language = useSettings().titleLanguage;
  const toggleCharacter = library.toggleFavoriteCharacter;

  return (
    <View style={styles.screen}>
      <Header
        leading={{
          icon: "arrow-back",
          label: "Back",
          onPress: () => {
            router.back();
          },
        }}
        title="Favorites"
      />
      <TabStrip
        onChange={setTab}
        tabs={[
          { key: "shows", label: `Shows (${showList.length})` },
          { key: "characters", label: `Characters (${characterList.length})` },
        ]}
        value={tab}
      />
      {tab === "shows" ? (
        <FlatList
          columnWrapperStyle={styles.columns}
          contentContainerStyle={styles.grid}
          data={showList}
          key={`shows-${columns}`}
          keyExtractor={(item) => `${item.anime.source}:${item.anime.id}`}
          ListEmptyComponent={
            <View style={styles.empty}>
              <EmptyState
                icon="heart-outline"
                message="Use Options → Add to favorites on any show."
                title="No favourite shows"
              />
            </View>
          }
          numColumns={columns}
          renderItem={({ item }) => (
            <PosterTile
              image={item.anime.image}
              opens={animeKey(item.anime)}
              onPress={() => {
                openAnime(item.anime);
              }}
              onTouchStart={() => {
                loadSavedAnime(item.anime);
              }}
              title={displayTitle(item.anime, language)}
              width={tileWidth}
            />
          )}
        />
      ) : (
        <FlatList
          columnWrapperStyle={styles.columns}
          contentContainerStyle={styles.grid}
          data={characterList}
          key={`characters-${columns}`}
          keyExtractor={(item) => item.key}
          ListEmptyComponent={
            <View style={styles.empty}>
              <EmptyState
                icon="heart-outline"
                message="Tap the heart on a character to save them here."
                title="No favourite characters"
              />
            </View>
          }
          numColumns={columns}
          renderItem={({ item }) => (
            <PosterTile
              favorite={{
                active: true,
                onToggle: () => {
                  toggleCharacter(item.source, item);
                },
              }}
              image={item.image}
              onPress={() => {
                openCharacter(item.source, item.id);
              }}
              title={item.name}
              width={tileWidth}
            />
          )}
        />
      )}
    </View>
  );
};

export default FavoritesScreen;
