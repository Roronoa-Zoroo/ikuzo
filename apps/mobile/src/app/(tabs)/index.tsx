import { AuthError } from "@ikuzo/anime/auth-error";
import type { Source } from "@ikuzo/anime/types";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { AnimeRow } from "@/components/anime-row";
import { Header } from "@/components/header";
import { OptionsSheet } from "@/components/options-sheet";
import { PagerTabs } from "@/components/pager-tabs";
import { RowList } from "@/components/row-list";
import { useSideMenu } from "@/components/side-menu";
import { SignedOutNotice } from "@/components/signed-out-notice";
import { EmptyState } from "@/components/states";
import { AppText } from "@/components/text";
import { showToast } from "@/components/toast";
import { UpdateSheet } from "@/components/update-sheet";
import { confirmRemove, watchNextEpisode } from "@/lib/episodes";
import { HOME_SORT_KEYS, HOME_SORTS, homeSorter } from "@/lib/home-sort";
import { openAnime } from "@/lib/nav";
import { saveAnimePages } from "@/lib/queries";
import { anilist, getProvider } from "@/lib/sources";
import {
  displayTitle,
  getEntries,
  library,
  useEntries,
  useSettings,
  WATCH_STATUS_LABELS,
  WATCH_STATUSES,
} from "@/lib/store";
import type { LibraryEntry, WatchStatus } from "@/lib/store";
import { pull } from "@/lib/sync";
import { colors, spacing } from "@/lib/theme";

/** Most shows refreshed per pull-to-refresh. */
const REFRESH_LIMIT = 15;

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.background, flex: 1 },
  sheetTitle: { paddingBottom: spacing.md, paddingHorizontal: spacing.xl },
});

const refreshLibrary = async (): Promise<void> => {
  // Only shows you are watching that can still change, newest first: a big imported
  // list must not queue hundreds of requests in front of what you open next.
  const stale = getEntries()
    .filter(
      (entry) => entry.status === "watching" && (entry.anime.status === "airing" || entry.anime.status === "upcoming")
    )
    .toSorted((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, REFRESH_LIMIT);
  const idsFrom = (source: Source) => stale.filter(({ anime }) => anime.source === source).map(({ anime }) => anime.id);
  const mal = getProvider("mal");
  // allSettled never rejects: one failing show must not stop the others from refreshing.
  const results = await Promise.allSettled([
    // AniList sends all of them at once. MyAnimeList has them one by one, behind anything you open.
    anilist.getAnimeBatch(idsFrom("anilist"), { priority: "last" }),
    ...idsFrom("mal").map(async (id) => [await mal.getAnime(id, { priority: "last" })]),
  ]);
  const shows = results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
  library.refreshSnapshots(shows);
  // The same pages are what opening these shows needs: keep them so they open complete at once.
  saveAnimePages(shows);
  try {
    await pull();
  } catch (error) {
    // An expired sign-in has its own notice, which stays until the user signs in again.
    if (!(error instanceof AuthError)) {
      showToast("Could not sync with MyAnimeList. Try again later.");
    }
  }
};

const useRefreshLibrary = () => {
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    if (refreshing) {
      return;
    }
    setRefreshing(true);
    try {
      // Shows that fail are skipped.
      await refreshLibrary();
    } catch {
      showToast("Your list could not be refreshed. Try again.");
    }
    setRefreshing(false);
  };
  return { refresh, refreshing };
};

interface StatusListProps {
  status: WatchStatus;
  entries: LibraryEntry[];
  refreshing: boolean;
  onRefresh: () => void;
  onMore: (entry: LibraryEntry) => void;
}

/** One status page. */
const StatusList = ({ status, entries, refreshing, onRefresh, onMore }: StatusListProps) => (
  <RowList
    data={entries}
    empty={
      <EmptyState
        icon="albums-outline"
        message="Tap search to find a show, then add it to your list."
        title={`Nothing in ${WATCH_STATUS_LABELS[status]}`}
      />
    }
    inPager
    keyExtractor={(entry) => entry.key}
    onRefresh={onRefresh}
    refreshing={refreshing}
    renderItem={({ item }) => (
      <AnimeRow
        anime={item.anime}
        onMore={() => {
          onMore(item);
        }}
        onPress={() => {
          openAnime(item.anime);
        }}
        progress={item.progress}
      />
    )}
  />
);

const HomeScreen = () => {
  const all = useEntries();
  const { titleLanguage: language, homeSort: sort, homeSortReversed: reversed } = useSettings();
  const openMenu = useSideMenu((state) => state.setOpen);
  const [tab, setTab] = useState<WatchStatus>("watching");
  const [sortOpen, setSortOpen] = useState(false);
  // The show stays set while its sheet closes, so the sheet does not go blank as it slides out.
  const [menuFor, setMenuFor] = useState<LibraryEntry | undefined>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState<LibraryEntry | undefined>();
  const [editorOpen, setEditorOpen] = useState(false);
  const { refresh, refreshing } = useRefreshLibrary();

  const counts = useMemo(() => {
    const result: Record<WatchStatus, number> = { completed: 0, dropped: 0, onHold: 0, planned: 0, watching: 0 };
    for (const entry of all) {
      result[entry.status] += 1;
    }
    return result;
  }, [all]);

  const lists = useMemo(() => {
    const result: Record<WatchStatus, LibraryEntry[]> = {
      completed: [],
      dropped: [],
      onHold: [],
      planned: [],
      watching: [],
    };
    for (const entry of all) {
      result[entry.status].push(entry);
    }
    const sorter = homeSorter(sort, reversed, language);
    for (const status of WATCH_STATUSES) {
      result[status].sort(sorter);
    }
    return result;
  }, [all, language, reversed, sort]);

  return (
    <View style={styles.screen}>
      <Header
        actions={[
          {
            icon: "refresh",
            label: "Refresh list",
            onPress: () => {
              void refresh();
            },
          },
          {
            // Like anYme: one search for your shows and online, a tap away from Home.
            icon: "search",
            label: "Search",
            onPress: () => {
              router.push("/search");
            },
          },
          {
            icon: "filter",
            label: "Sort",
            onPress: () => {
              setSortOpen(true);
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
        right={refreshing ? <ActivityIndicator color={colors.accent} /> : null}
        title="Home"
      />
      <SignedOutNotice />
      <PagerTabs
        drawAll
        onChange={setTab}
        renderPage={(status) => (
          <StatusList
            entries={lists[status]}
            onMore={(entry) => {
              setMenuFor(entry);
              setMenuOpen(true);
            }}
            onRefresh={() => {
              void refresh();
            }}
            refreshing={refreshing}
            status={status}
          />
        )}
        tabs={WATCH_STATUSES.map((status) => ({
          key: status,
          label: `${WATCH_STATUS_LABELS[status]} (${counts[status]})`,
        }))}
        value={tab}
      />
      <OptionsSheet
        items={[
          ...HOME_SORT_KEYS.map((key) => ({
            icon: sort === key ? ("radio-button-on" as const) : ("radio-button-off" as const),
            label: HOME_SORTS[key].label,
            onPress: () => {
              // Each starts the way it is usually read: choosing the current one again changes nothing.
              if (key !== sort) {
                library.setSettings({ homeSort: key, homeSortReversed: false });
              }
            },
          })),
          ...HOME_SORTS[sort].directions.map((label, index) => ({
            icon: reversed === (index === 1) ? ("radio-button-on" as const) : ("radio-button-off" as const),
            label,
            onPress: () => {
              library.setSettings({ homeSortReversed: index === 1 });
            },
            separated: index === 0,
          })),
        ]}
        onClose={() => {
          setSortOpen(false);
        }}
        visible={sortOpen}
      />

      <OptionsSheet
        header={
          menuFor === undefined ? null : (
            <AppText numberOfLines={2} style={styles.sheetTitle} variant="caption">
              {displayTitle(menuFor.anime, language)}
            </AppText>
          )
        }
        items={
          menuFor === undefined
            ? []
            : [
                {
                  icon: "add-circle-outline",
                  label: "+1 episode",
                  onPress: () => {
                    watchNextEpisode(menuFor.key);
                  },
                  tone: "accent",
                },
                {
                  icon: "create-outline",
                  label: "Update",
                  onPress: () => {
                    setEditing(menuFor);
                    setEditorOpen(true);
                  },
                },
                ...WATCH_STATUSES.filter((status) => status !== menuFor.status).map((status, index) => ({
                  icon: "swap-horizontal" as const,
                  label: `Move to ${WATCH_STATUS_LABELS[status]}`,
                  onPress: () => {
                    library.update(menuFor.key, { status });
                  },
                  separated: index === 0,
                })),
                {
                  icon: "bookmark-outline",
                  label: "Toggle bookmark",
                  onPress: () => {
                    library.toggleBookmark(menuFor.anime);
                  },
                  separated: true,
                },
                {
                  icon: "trash-outline",
                  label: "Delete anime",
                  onPress: () => {
                    confirmRemove(menuFor, displayTitle(menuFor.anime, language));
                  },
                  tone: "danger",
                },
              ]
        }
        onClose={() => {
          setMenuOpen(false);
        }}
        visible={menuOpen}
      />

      {editing === undefined ? null : (
        <UpdateSheet
          anime={editing.anime}
          onClose={() => {
            setEditorOpen(false);
          }}
          visible={editorOpen}
        />
      )}
    </View>
  );
};

export default HomeScreen;
