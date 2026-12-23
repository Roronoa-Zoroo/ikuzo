import { router } from "expo-router";
import { useMemo } from "react";
import { StyleSheet, View } from "react-native";

import { AnimeRow } from "@/components/anime-row";
import { Button } from "@/components/button";
import { Header } from "@/components/header";
import { RowList } from "@/components/row-list";
import { EmptyState } from "@/components/states";
import { watchNextEpisode } from "@/lib/episodes";
import { openAnime } from "@/lib/nav";
import { useEntries } from "@/lib/store";
import { colors } from "@/lib/theme";

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.background, flex: 1 },
});

/** Shows you are watching, most recently touched first, with a one-tap +1. */
const ContinueScreen = () => {
  const entries = useEntries();
  const watching = useMemo(
    () => entries.filter((entry) => entry.status === "watching").toSorted((a, b) => b.updatedAt - a.updatedAt),
    [entries]
  );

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
        title="Continue watching"
      />
      <RowList
        data={watching}
        keyExtractor={(entry) => entry.key}
        empty={<EmptyState icon="play-outline" title="You are not watching anything" />}
        renderItem={({ item }) => (
          <AnimeRow
            anime={item.anime}
            onPress={() => {
              openAnime(item.anime);
            }}
            progress={item.progress}
            trailing={
              <Button
                accessibilityLabel={`Watched episode ${item.progress + 1}`}
                label="+1"
                onPress={() => {
                  watchNextEpisode(item.key);
                }}
                small
                tone="primary"
              />
            }
          />
        )}
      />
    </View>
  );
};

export default ContinueScreen;
