import { estimateNextEpisode, formatCountdown } from "@ikuzo/anime/airing";
import type { AnimeSummary } from "@ikuzo/anime/types";
import { useMemo, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { AnimeRow } from "@/components/anime-row";
import { Header } from "@/components/header";
import { MaterialIcon } from "@/components/material-icon";
import { PagerTabs } from "@/components/pager-tabs";
import { RowList } from "@/components/row-list";
import { useSideMenu } from "@/components/side-menu";
import { EmptyState, ErrorState, Loading } from "@/components/states";
import { AppText } from "@/components/text";
import { Touchable } from "@/components/touchable";
import { ensureInLibrary } from "@/lib/episodes";
import { formatAirTime } from "@/lib/format";
import { openAnime } from "@/lib/nav";
import { ensurePermission } from "@/lib/notifications";
import { useLibraryAiring, useSchedule } from "@/lib/queries";
import { animeKey, library, useEntryLookup, useSettings } from "@/lib/store";
import type { LibraryEntry } from "@/lib/store";
import { colors, spacing } from "@/lib/theme";
import { useNow } from "@/lib/use-now";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
type DayKey = (typeof DAYS)[number];
type CalendarTab = "mine" | DayKey;

const DAYS_FROM_MONDAY: readonly DayKey[] = [...DAYS.slice(1), "sunday"];

const CALENDAR_TABS: { key: CalendarTab; label: string }[] = [
  { key: "mine", label: "My shows" },
  ...DAYS_FROM_MONDAY.map((day) => ({ key: day, label: day })),
];

const styles = StyleSheet.create({
  footer: { flex: 1, flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, justifyContent: "space-between" },
  screen: { backgroundColor: colors.background, flex: 1 },
});

/** The entry comes from the list's shared lookup, so long lists do not run one query per row. */
const BellButton = ({ anime, entry }: { anime: AnimeSummary; entry: LibraryEntry | undefined }) => {
  const active = entry?.notify === true;

  const toggle = async () => {
    if (!active && !(await ensurePermission())) {
      Alert.alert(
        "Notifications are off",
        "Allow notifications for Ikuzo in your system settings to get episode alerts."
      );
      return;
    }
    library.update(ensureInLibrary(anime), { notify: !active });
  };

  return (
    <Touchable
      accessibilityLabel={active ? "Stop episode notifications" : "Notify me about new episodes"}
      accessibilityRole="switch"
      accessibilityState={{ checked: active }}
      hitSlop={10}
      onPress={() => {
        void toggle();
      }}
    >
      <MaterialIcon
        color={active ? colors.accent : colors.text}
        name={active ? "notifications" : "notifications-outline"}
        size={24}
      />
    </Touchable>
  );
};

const AiringFooter = ({ airingAt, now }: { airingAt: number; now: number }) => (
  <View style={styles.footer}>
    <AppText variant="label">{formatAirTime(airingAt)}</AppText>
    <AppText color={colors.accent} variant="label">
      {formatCountdown(airingAt - now)}
    </AppText>
  </View>
);

const MyShows = () => {
  const airing = useLibraryAiring();
  const hideUpcoming = useSettings().calendarHideUpcoming;
  const now = useNow();
  // Shows at once with each show's saved air time; exact times replace them when they arrive
  // (offline, the saved times stay).
  const items = airing.data.filter((item) => !hideUpcoming || item.entry.anime.status === "airing");
  return (
    <RowList
      inPager
      data={items}
      keyExtractor={(item) => item.entry.key}
      empty={
        <EmptyState
          icon="calendar-outline"
          message="Airing shows in your Watching, Plan to watch and On hold lists appear here."
          title="No upcoming episodes"
        />
      }
      onRefresh={() => {
        void airing.refetch();
      }}
      refreshing={airing.isRefetching}
      renderItem={({ item }) => (
        <AnimeRow
          anime={item.entry.anime}
          footer={<AiringFooter airingAt={item.airingAt} now={now} />}
          onPress={() => {
            openAnime(item.entry.anime);
          }}
          showStatus={false}
          titleLines={2}
          posterLabel={`EP${item.episode}`}
          trailing={<BellButton anime={item.entry.anime} entry={item.entry} />}
        />
      )}
    />
  );
};

const DaySchedule = ({ day }: { day: number }) => {
  const { source } = useSettings();
  const schedule = useSchedule(source, day);
  const lookup = useEntryLookup();
  const now = useNow();
  const rows = useMemo(
    () =>
      (schedule.data ?? [])
        // The schedule's own time first: an episode that aired earlier today keeps its time ("2h ago").
        .map((anime) => ({ anime, next: anime.nextEpisode ?? estimateNextEpisode(anime, now) }))
        .toSorted(
          (a, b) => (a.next?.airingAt ?? Number.POSITIVE_INFINITY) - (b.next?.airingAt ?? Number.POSITIVE_INFINITY)
        ),
    [schedule.data, now]
  );
  if (schedule.isPending) {
    return <Loading />;
  }
  if (schedule.data === undefined) {
    return (
      <ErrorState
        error={schedule.error}
        onRetry={() => {
          void schedule.refetch();
        }}
      />
    );
  }
  return (
    <RowList
      inPager
      data={rows}
      keyExtractor={(row) => animeKey(row.anime)}
      empty={<EmptyState icon="moon-outline" title="Nothing scheduled" />}
      onRefresh={() => {
        void schedule.refetch();
      }}
      refreshing={schedule.isRefetching}
      renderItem={({ item }) => (
        <AnimeRow
          anime={item.anime}
          footer={item.next === undefined ? undefined : <AiringFooter airingAt={item.next.airingAt} now={now} />}
          onPress={() => {
            openAnime(item.anime);
          }}
          showStatus={false}
          titleLines={2}
          posterLabel={item.next === undefined ? undefined : `EP${item.next.episode}`}
          trailing={<BellButton anime={item.anime} entry={lookup(item.anime)} />}
        />
      )}
    />
  );
};

const CalendarScreen = () => {
  const openMenu = useSideMenu((state) => state.setOpen);
  const [tab, setTab] = useState<CalendarTab>("mine");

  return (
    <View style={styles.screen}>
      <Header
        actions={[
          {
            icon: "today-outline",
            label: "Today",
            onPress: () => {
              setTab(DAYS[new Date().getDay()] ?? "monday");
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
        title="Calendar"
      />
      <PagerTabs
        onChange={setTab}
        renderPage={(page) => (page === "mine" ? <MyShows /> : <DaySchedule day={DAYS.indexOf(page)} />)}
        tabs={CALENDAR_TABS}
        value={tab}
      />
    </View>
  );
};

export default CalendarScreen;
