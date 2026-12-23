import type { BrowseList } from "@ikuzo/anime/types";
import { SOURCE_LABELS } from "@ikuzo/anime/types";
import { useMutation } from "@tanstack/react-query";
import { router } from "expo-router";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, View } from "react-native";

import { AnimeCarousel } from "@/components/anime-carousel";
import { Header } from "@/components/header";
import { MaterialIcon } from "@/components/material-icon";
import { useSideMenu } from "@/components/side-menu";
import { describeError } from "@/components/states";
import { AppText } from "@/components/text";
import { Touchable } from "@/components/touchable";
import { capitalize, currentSeason } from "@/lib/format";
import { openAnime } from "@/lib/nav";
import { useBrowse, useSeasonal } from "@/lib/queries";
import { getProvider } from "@/lib/sources";
import { useSettings } from "@/lib/store";
import { colors, radius, spacing } from "@/lib/theme";

const LISTS: { list: BrowseList; title: string }[] = [
  { list: "airing", title: "Airing now" },
  { list: "popular", title: "Most popular" },
  { list: "upcoming", title: "Upcoming" },
  { list: "top", title: "Top rated" },
  { list: "movies", title: "Top movies" },
];

const styles = StyleSheet.create({
  content: { gap: spacing.md, paddingBottom: spacing.xl },
  random: {
    alignItems: "center",
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    flexDirection: "row",
    gap: spacing.md,
    justifyContent: "center",
    marginHorizontal: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  // Wraps beside the icon on narrow screens instead of pushing it out of the button.
  randomLabel: { flexShrink: 1 },
  screen: { backgroundColor: colors.background, flex: 1 },
  source: { paddingHorizontal: spacing.lg },
});

const BrowseRow = ({ list, title }: { list: BrowseList; title: string }) => {
  const { source } = useSettings();
  const query = useBrowse(source, list);
  return (
    <AnimeCarousel
      error={query.error}
      items={query.data?.pages[0]?.items}
      loading={query.isPending}
      onViewAll={() => {
        router.push({ params: { list, title }, pathname: "/browse/[list]" });
      }}
      title={title}
    />
  );
};

const SeasonRow = () => {
  const { source } = useSettings();
  const { season, year } = currentSeason();
  const query = useSeasonal(source, year, season);
  return (
    <AnimeCarousel
      error={query.error}
      items={query.data?.pages[0]?.items}
      loading={query.isPending}
      onViewAll={() => {
        router.push("/seasonal");
      }}
      title={`${capitalize(season)} ${year}`}
    />
  );
};

const DiscoverScreen = () => {
  const { source } = useSettings();
  const openMenu = useSideMenu((state) => state.setOpen);
  const random = useMutation({
    mutationFn: async () => await getProvider(source).random(),
    onError: (error) => {
      Alert.alert("Random anime", describeError(error));
    },
    onSuccess: openAnime,
  });

  return (
    <View style={styles.screen}>
      <Header
        actions={[
          {
            icon: "search",
            label: "Search",
            onPress: () => {
              router.push("/search");
            },
          },
        ]}
        leading={{
          icon: "menu",
          label: "Open menu",
          onPress: () => {
            openMenu(true);
          },
        }}
        title="Discover"
      />
      <ScrollView contentContainerStyle={styles.content}>
        <AppText style={styles.source} variant="caption">
          Showing {SOURCE_LABELS[source]} data · change it in the side menu
        </AppText>
        <Touchable
          accessibilityRole="button"
          disabled={random.isPending}
          onPress={() => {
            random.mutate();
          }}
          style={styles.random}
        >
          {random.isPending ? (
            <ActivityIndicator color={colors.textStrong} />
          ) : (
            <MaterialIcon color={colors.textStrong} name="shuffle" size={22} />
          )}
          <AppText color={colors.textStrong} style={styles.randomLabel} variant="label">
            Don&apos;t know what to watch? Random anime
          </AppText>
        </Touchable>
        <SeasonRow />
        {LISTS.map((item) => (
          <BrowseRow key={item.list} {...item} />
        ))}
      </ScrollView>
    </View>
  );
};

export default DiscoverScreen;
