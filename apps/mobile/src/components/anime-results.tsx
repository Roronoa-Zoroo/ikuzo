import type { AnimeSummary, Paged } from "@ikuzo/anime/types";
import type { InfiniteData, UseInfiniteQueryResult } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { openAnime } from "@/lib/nav";
import { animeKey, useEntryLookup } from "@/lib/store";
import { colors, radius, spacing } from "@/lib/theme";

import { AnimeRow } from "./anime-row";
import { RowList } from "./row-list";
import { describeError, EmptyState, ErrorState, Loading } from "./states";
import { AppText } from "./text";
import { Touchable } from "./touchable";

interface AnimeResultsProps {
  query: UseInfiniteQueryResult<InfiniteData<Paged<AnimeSummary>>>;
  header?: ReactElement;
  emptyTitle?: string;
}

const styles = StyleSheet.create({
  footer: { alignItems: "center", gap: spacing.sm, padding: spacing.lg },
  message: { textAlign: "center" },
  retry: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
});

/** The end of an infinite list: a spinner while the next page loads, or a retry when it failed. */
export const NextPageFooter = ({
  query,
}: {
  query: Pick<
    UseInfiniteQueryResult<InfiniteData<Paged<unknown>>>,
    "error" | "fetchNextPage" | "isFetchingNextPage" | "isFetchNextPageError"
  >;
}) => {
  if (query.isFetchingNextPage) {
    return (
      <View style={styles.footer}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }
  if (!query.isFetchNextPageError) {
    return null;
  }
  return (
    <View style={styles.footer}>
      <AppText style={styles.message} variant="caption">
        {describeError(query.error)}
      </AppText>
      <Touchable
        accessibilityRole="button"
        onPress={() => {
          void query.fetchNextPage();
        }}
        style={styles.retry}
      >
        <AppText variant="label">Try again</AppText>
      </Touchable>
    </View>
  );
};

/** Infinite list of anime rows for search, seasonal and browse screens. */
export const AnimeResults = ({ query, header, emptyTitle = "No results" }: AnimeResultsProps) => {
  const lookup = useEntryLookup();
  if (query.isPending && query.fetchStatus !== "idle") {
    return (
      <>
        {header}
        <Loading />
      </>
    );
  }
  // Once there are results, a failed next page or refresh keeps them on screen.
  if (query.isError && query.data === undefined) {
    return (
      <>
        {header}
        <ErrorState
          error={query.error}
          onRetry={() => {
            void query.refetch();
          }}
        />
      </>
    );
  }
  const seen = new Set<string>();
  const items = (query.data?.pages ?? [])
    .flatMap((page) => page.items)
    .filter((anime) => {
      const key = animeKey(anime);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });

  return (
    <RowList
      data={items}
      empty={query.data === undefined ? undefined : <EmptyState icon="search" title={emptyTitle} />}
      keyExtractor={animeKey}
      ListFooterComponent={<NextPageFooter query={query} />}
      ListHeaderComponent={header}
      onEndReached={() => {
        if (query.hasNextPage && !query.isFetchingNextPage && !query.isFetchNextPageError) {
          void query.fetchNextPage();
        }
      }}
      onEndReachedThreshold={0.5}
      renderItem={({ item }) => (
        <AnimeRow
          anime={item}
          onPress={() => {
            openAnime(item);
          }}
          progress={lookup(item)?.progress}
        />
      )}
    />
  );
};
