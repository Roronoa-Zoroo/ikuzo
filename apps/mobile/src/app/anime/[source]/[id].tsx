import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import type { AnimeDetail } from "@ikuzo/anime/types";
import { SOURCE_LABELS } from "@ikuzo/anime/types";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ComponentRef, ReactNode } from "react";
import { Alert, BackHandler, Platform, Share, StyleSheet, useWindowDimensions, View } from "react-native";
import type { Text } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EpisodesTab, ReviewsTab, SongsTab, StatsTab } from "@/components/anime/community-tabs";
import { MainTab } from "@/components/anime/main-tab";
import { NotesTab } from "@/components/anime/notes-tab";
import { TabPage } from "@/components/anime/tab-page";
import { IconButton } from "@/components/header";
import { ImageViewer } from "@/components/image-viewer";
import { OptionsSheet } from "@/components/options-sheet";
import type { OptionItem } from "@/components/options-sheet";
import { ErrorState, Loading } from "@/components/states";
import { TAB_STRIP_HEIGHT, TabStrip } from "@/components/tab-strip";
import { AppText } from "@/components/text";
import { Touchable } from "@/components/touchable";
import { confirmRemove } from "@/lib/episodes";
import { flyBack, land, locate, useFlight } from "@/lib/flight";
import { openLink } from "@/lib/links";
import { duration } from "@/lib/motion";
import { previewDetail, useAnime } from "@/lib/queries";
import { isSource } from "@/lib/sources";
import {
  animeKey,
  displayTitle,
  library,
  useEntry,
  useIsBookmarked,
  useIsFavoriteShow,
  useSettings,
} from "@/lib/store";
import type { LibraryEntry } from "@/lib/store";
import { colors, fontSize, radius, spacing, fontFamily } from "@/lib/theme";
import { useAfterTransition } from "@/lib/use-after-transition";
import { useDrawnTabs, useTabSwipe } from "@/lib/use-tab-swipe";

type DetailTab = "main" | "episodes" | "notes" | "reviews" | "stats" | "songs";

const TABS: { key: DetailTab; label: string }[] = [
  { key: "main", label: "Main" },
  { key: "episodes", label: "Episodes" },
  { key: "notes", label: "Notes" },
  { key: "reviews", label: "Reviews" },
  { key: "stats", label: "Stats" },
  { key: "songs", label: "Songs" },
];

/** Sizes measured from anYme's anime screen (activity_anime_info). */
const BANNER_HEIGHT = 190;
const POSTER_WIDTH = 96;
const POSTER_HEIGHT = 135;
/** How far the poster hangs below the banner's bottom edge. */
const POSTER_OVERHANG = 30;

/** Toolbar height below the status bar (Android's ?actionBarSize). */
const BAR_HEIGHT = 56;
/** Where the poster stands from the left edge. */
const POSTER_LEFT = 15;

/** The banner moves at half the scroll speed, like CollapsingToolbarLayout's parallax mode. */
const PARALLAX = 0.5;

const styles = StyleSheet.create({
  away: { opacity: 0 },
  banner: { left: 0, position: "absolute", right: 0, top: 0 },
  bannerImage: { height: "100%", width: "100%" },
  // A light wash keeps the art bright; a darker band behind the toolbar keeps its text readable.
  bannerShade: { backgroundColor: "rgba(0, 0, 0, 0.18)", bottom: 0, left: 0, position: "absolute", right: 0, top: 0 },
  bannerTopScrim: { backgroundColor: "rgba(0, 0, 0, 0.32)", left: 0, position: "absolute", right: 0, top: 0 },
  barBackground: {
    backgroundColor: colors.surface,
    bottom: 0,
    elevation: 4,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  optionsButton: { borderRadius: radius.sm, padding: spacing.sm },
  page: { paddingBottom: spacing.xl },
  pages: { flex: 1, overflow: "hidden" },
  poster: { backgroundColor: colors.surface, borderRadius: 4, height: POSTER_HEIGHT, width: POSTER_WIDTH },
  posterButton: {
    borderRadius: 4,
    height: POSTER_HEIGHT,
    left: POSTER_LEFT,
    position: "absolute",
    width: POSTER_WIDTH,
  },
  posterPlace: { left: POSTER_LEFT, position: "absolute" },
  screen: { backgroundColor: colors.background, flex: 1 },
  tabs: { left: 0, position: "absolute", right: 0, top: 0, zIndex: 2 },
  title: { color: colors.textStrong, flexShrink: 1, fontFamily, fontSize: fontSize.xl, fontWeight: "700" },
  titleButton: { alignItems: "center", flex: 1, flexDirection: "row", gap: spacing.xs, paddingVertical: spacing.xs },
  titleShadow: {
    textShadowColor: "rgba(0, 0, 0, 0.6)",
    textShadowOffset: { height: 1, width: 0 },
    textShadowRadius: 4,
  },
  topBar: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.sm,
    left: 0,
    paddingHorizontal: spacing.sm,
    position: "absolute",
    right: 0,
    top: 0,
    zIndex: 3,
  },
});

const showSynonyms = (anime: AnimeDetail) => {
  const names = [anime.title, anime.titleEnglish, anime.titleNative, ...anime.synonyms].filter(
    (name): name is string => name !== undefined && name !== ""
  );
  Alert.alert("Also known as", [...new Set(names)].join("\n"));
};

/** What the library knows about the show on screen, read once here and passed down as props. */
interface ShowState {
  entry: LibraryEntry | undefined;
  bookmarked: boolean;
}

const useOptions = (anime: AnimeDetail, title: string, { entry, bookmarked }: ShowState): OptionItem[] => {
  const favorite = useIsFavoriteShow(anime);
  const inList = entry !== undefined;

  const items: OptionItem[] = [];
  if (entry !== undefined) {
    items.push({
      icon: "trash",
      label: "Delete anime",
      onPress: () => {
        confirmRemove(entry, title);
      },
      tone: "danger",
    });
  }
  items.push(
    {
      icon: bookmarked ? "bookmark" : "bookmark-outline",
      label: bookmarked ? "Remove bookmark" : "Add to bookmarks",
      onPress: () => {
        library.toggleBookmark(anime);
      },
      separated: inList,
    },
    {
      icon: favorite ? "heart" : "heart-outline",
      label: favorite ? "Remove from favorites" : "Add to favorites",
      onPress: () => {
        library.toggleFavoriteShow(anime);
      },
    },
    {
      icon: "copy-outline",
      label: "Copy title",
      onPress: () => {
        void Clipboard.setStringAsync(title);
      },
    },
    {
      icon: "share-social-outline",
      label: "Share anime",
      onPress: () => {
        void Share.share({ message: `${title}\n${anime.url}` });
      },
    },
    {
      icon: "text",
      label: "Show synonyms",
      onPress: () => {
        showSynonyms(anime);
      },
    },
    {
      icon: "open-outline",
      label: `Open on ${SOURCE_LABELS[anime.source]}`,
      onPress: () => {
        void openLink(anime.url);
      },
      separated: true,
    }
  );
  return items;
};

const Detail = ({ anime, partial }: { anime: AnimeDetail; partial: boolean }) => {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const language = useSettings().titleLanguage;
  const [tabIndex, setTabIndex] = useState(0);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [pageHeight, setPageHeight] = useState(window.height);
  // Every size of the header is known, so all of it is in place from the first frame.
  const barHeight = insets.top + BAR_HEIGHT;
  /** The poster starts high enough to hang POSTER_OVERHANG below the banner. */
  const posterTop = insets.top + BANNER_HEIGHT - (POSTER_HEIGHT - POSTER_OVERHANG);
  const tabsTop = posterTop + POSTER_HEIGHT + spacing.md;
  const pinnedAt = tabsTop - barHeight;
  const title = displayTitle(anime, language);
  // One query each for the whole page: the tabs get the results as props instead of asking again.
  const entry = useEntry(anime);
  const bookmarked = useIsBookmarked(anime);
  const options = useOptions(anime, title, { bookmarked, entry });
  const show = animeKey(anime);
  /** The poster and title are between here and their card: the page hides its own. */
  const flying = useFlight(({ flight }) => flight?.key === show);
  const arriving = useFlight(({ flight }) => flight?.key === show && flight.direction === "there");
  const arrived = useAfterTransition();
  const settled = arrived && !arriving;
  const { draw, drawn } = useDrawnTabs(tabIndex, { ready: settled });

  const select = (index: number) => {
    draw([index]);
    setTabIndex(index);
  };
  const swipe = useTabSwipe({
    count: TABS.length,
    onGrab: (index) => {
      draw([index - 1, index + 1]);
    },
    onSelect: select,
  });
  const chooseTab = (next: DetailTab) => {
    const index = TABS.findIndex((item) => item.key === next);
    if (index !== tabIndex) {
      select(index);
      swipe.goTo(index);
    }
  };

  // The header belongs to all tabs: it follows the one that is shown.
  const { shown } = swipe;
  const offsets = useSharedValue<number[]>(TABS.map(() => 0));
  const scrollY = useDerivedValue(() => offsets.value[shown.value] ?? 0);

  const posterRef = useRef<ComponentRef<typeof View>>(null);
  const titleRef = useRef<ComponentRef<typeof Text>>(null);
  const navigation = useNavigation();
  const closing = useRef(false);
  useLayoutEffect(() => {
    const poster = locate(posterRef.current);
    const name = locate(titleRef.current);
    if (poster !== undefined && name !== undefined) {
      land(show, { poster, title: name });
    }
  }, [show]);

  /** Sends the poster and title back to their card, then closes. False: nothing to send, close as usual. */
  const closeToCard = useCallback((): boolean => {
    if (closing.current) {
      return true;
    }
    const name = locate(titleRef.current);
    const y = posterTop - scrollY.get();
    // Not if the poster has scrolled away under the bar.
    if (name === undefined || y <= insets.top) {
      return false;
    }
    const poster = { height: POSTER_HEIGHT, width: POSTER_WIDTH, x: POSTER_LEFT, y };
    if (!flyBack(show, { poster, title: name })) {
      return false;
    }
    closing.current = true;
    // One frame later: by then the page has hidden its own, or they would stay behind while it fades.
    requestAnimationFrame(() => {
      router.back();
    });
    return true;
  }, [insets.top, posterTop, scrollY, show]);
  useEffect(() => {
    if (Platform.OS !== "android") {
      return () => {
        // No back button to listen to.
      };
    }
    // Android's back button or gesture. Dialogs and pages above this one are asked first.
    const listener = BackHandler.addEventListener("hardwareBackPress", () => navigation.isFocused() && closeToCard());
    return () => {
      listener.remove();
    };
  }, [closeToCard, navigation]);

  // Collapse range: the bar becomes solid as the banner disappears under it.
  const collapseStart = insets.top + BANNER_HEIGHT - barHeight * 2;
  const collapseEnd = insets.top + BANNER_HEIGHT - barHeight;

  const bannerStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [0, collapseEnd], [1, 0.3], Extrapolation.CLAMP),
    transform: [
      { translateY: scrollY.value > 0 ? -scrollY.value * PARALLAX : -scrollY.value },
      // Pulling down past the top stretches the banner instead of showing a gap.
      { scale: scrollY.value < 0 ? 1 - scrollY.value / BANNER_HEIGHT : 1 },
    ],
  }));
  const barStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [collapseStart, collapseEnd], [0, 1], Extrapolation.CLAMP),
  }));
  const posterStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -scrollY.value }] }));
  const tabsStyle = useAnimatedStyle(() => ({
    // The tab strip scrolls with the content, then pins under the toolbar.
    transform: [{ translateY: Math.max(barHeight, tabsTop - scrollY.value) }],
  }));

  const contents: Record<DetailTab, ReactNode> = {
    episodes: <EpisodesTab active={TABS[tabIndex]?.key === "episodes"} anime={anime} />,
    main: <MainTab anime={anime} bookmarked={bookmarked} entry={entry} partial={partial} settled={settled} />,
    notes: <NotesTab anime={anime} entry={entry} />,
    reviews: <ReviewsTab anime={anime} />,
    songs: <SongsTab anime={anime} />,
    stats: <StatsTab anime={anime} />,
  };

  return (
    <View style={styles.screen}>
      <Animated.View pointerEvents="none" style={[styles.banner, { height: insets.top + BANNER_HEIGHT }, bannerStyle]}>
        <Image
          blurRadius={anime.banner === undefined ? 12 : 0}
          contentFit="cover"
          source={anime.banner ?? anime.image}
          style={styles.bannerImage}
          transition={duration.image}
        />
        <View style={styles.bannerShade} />
        <View style={[styles.bannerTopScrim, { height: barHeight }]} />
      </Animated.View>
      {/* Behind the pages, so a swipe or scroll can start on it. The pages hold its button. */}
      <Animated.View pointerEvents="none" style={[styles.posterPlace, { top: posterTop }, posterStyle]}>
        <View ref={posterRef} style={flying ? styles.away : null}>
          <Image contentFit="cover" source={anime.image} style={styles.poster} transition={duration.image} />
        </View>
      </Animated.View>

      <View style={[styles.topBar, { height: barHeight, paddingTop: insets.top }]}>
        <Animated.View style={[styles.barBackground, barStyle]} />
        <IconButton
          icon="arrow-back"
          label="Back"
          onPress={() => {
            if (!closeToCard()) {
              router.back();
            }
          }}
        />
        {/* Title always in the toolbar, like anYme; the ▼ lists the other titles. */}
        <Touchable
          accessibilityHint="Shows the other titles of this anime"
          accessibilityRole="button"
          onPress={() => {
            showSynonyms(anime);
          }}
          hitSlop={{ bottom: 7, top: 7 }}
          style={styles.titleButton}
        >
          <AppText
            numberOfLines={1}
            ref={titleRef}
            style={[styles.title, styles.titleShadow, flying ? styles.away : null]}
          >
            {title}
          </AppText>
          <MaterialCommunityIcons color={colors.textStrong} name="menu-down" size={26} style={styles.titleShadow} />
        </Touchable>
        <Touchable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => {
            setOptionsOpen(true);
          }}
          style={styles.optionsButton}
        >
          <AppText style={styles.titleShadow} variant="label">
            OPTIONS
          </AppText>
        </Touchable>
      </View>

      <Animated.View style={[styles.tabs, tabsStyle]}>
        <TabStrip onChange={chooseTab} position={swipe.position} tabs={TABS} value={TABS[tabIndex]?.key ?? "main"} />
      </Animated.View>

      <GestureDetector gesture={swipe.gesture}>
        <View
          onLayout={(event) => {
            setPageHeight(event.nativeEvent.layout.height);
          }}
          style={styles.pages}
        >
          {TABS.map(({ key }, index) => (
            <TabPage
              active={index === tabIndex}
              index={index}
              key={key}
              minHeight={pageHeight + pinnedAt}
              offsets={offsets}
              pinnedAt={pinnedAt}
              swipe={swipe}
            >
              <View style={[styles.page, { paddingTop: tabsTop + TAB_STRIP_HEIGHT }]}>
                <Touchable
                  accessibilityLabel="View poster"
                  accessibilityRole="imagebutton"
                  disabled={anime.image === undefined}
                  onPress={() => {
                    setViewing(true);
                  }}
                  style={[styles.posterButton, { top: posterTop }]}
                />
                {drawn.has(index) ? contents[key] : null}
              </View>
            </TabPage>
          ))}
        </View>
      </GestureDetector>

      <ImageViewer
        onClose={() => {
          setViewing(false);
        }}
        uri={anime.image}
        visible={viewing}
      />
      <OptionsSheet
        items={options}
        onClose={() => {
          setOptionsOpen(false);
        }}
        visible={optionsOpen}
      />
    </View>
  );
};

const AnimeScreen = () => {
  const params = useLocalSearchParams<{ source: string; id: string }>();
  const source = isSource(params.source) ? params.source : "anilist";
  const id = Number(params.id);
  const anime = useAnime(source, id);
  // Offline (paused) or failed with nothing saved: a show in the library still opens from its list copy.
  const fallback = anime.isError || anime.fetchStatus === "paused" ? previewDetail(source, id) : undefined;
  const data = anime.data ?? fallback;

  // Drawn at once from the tapped card (or a saved copy); the rest fills in when it arrives.
  if (data !== undefined) {
    return <Detail anime={data} partial={anime.isPlaceholderData || anime.data === undefined} />;
  }
  if (anime.isPending) {
    return <Loading />;
  }
  if (anime.isError) {
    return (
      <ErrorState
        error={anime.error}
        onRetry={() => {
          void anime.refetch();
        }}
      />
    );
  }
  return <Loading />;
};

export default AnimeScreen;
