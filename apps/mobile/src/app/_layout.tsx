import { parseJson, setConnected } from "@ikuzo/anime/http";
import { focusManager, onlineManager, QueryClientProvider } from "@tanstack/react-query";
import * as Network from "expo-network";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect, useMemo, useState } from "react";
import { AppState, Platform, StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FlightHost } from "@/components/flight-host";
import { loadIconFont } from "@/components/material-icon";
import { showToast, ToastHost } from "@/components/toast";
import { saveAccountsNow, useAccounts } from "@/lib/accounts";
import { whenLibraryReady } from "@/lib/db";
import { openAnime } from "@/lib/nav";
import { handleNotificationTaps, setupNotifications, syncReminders } from "@/lib/notifications";
import type { Reminder } from "@/lib/notifications";
import { tidyPages } from "@/lib/pages";
import { queryClient, useLibraryAiring } from "@/lib/queries";
import { displayTitle, getEntry, useSettings } from "@/lib/store";
import { pullQuietly, startSyncWatcher, syncOnForeground } from "@/lib/sync";
import { colors } from "@/lib/theme";

const styles = StyleSheet.create({ root: { backgroundColor: colors.background, flex: 1 } });

/** Shows the error and a retry button instead of closing the app when a screen throws. */
export { ErrorBoundary } from "expo-router";

// The splash stays up until the library has loaded from disk.
void SplashScreen.preventAutoHideAsync();

/** Keeps scheduled episode notifications in sync with the library. */
const ReminderSync = () => {
  const airing = useLibraryAiring();
  const language = useSettings().titleLanguage;

  // A string, so +1 episode or a score change (which do not change reminders) do not
  // reschedule every notification: the effect only runs when the reminders themselves change.
  const payload = useMemo(
    () =>
      // Reminders wait for the exact air times, not the saved estimates shown until then.
      airing.settled
        ? JSON.stringify(
            airing.data
              .filter((item) => item.entry.notify)
              .map((item): Reminder => ({
                airingAt: item.airingAt,
                episode: item.episode,
                key: item.entry.key,
                title: displayTitle(item.entry.anime, language),
                total: item.entry.anime.episodes,
              }))
          )
        : undefined,
    [airing.data, airing.settled, language]
  );

  useEffect(() => {
    void setupNotifications();
    void SystemUI.setBackgroundColorAsync(colors.background);
  }, []);

  useEffect(() => {
    if (payload !== undefined) {
      void syncReminders(parseJson<Reminder[]>(payload));
    }
  }, [payload]);

  return null;
};

/** Tapping "Episode 5 is out now" opens that anime. */
const NotificationTaps = () => {
  useEffect(
    () =>
      handleNotificationTaps((key) => {
        const entry = getEntry(key);
        if (entry !== undefined) {
          openAnime(entry.anime);
        }
      }),
    []
  );
  return null;
};

/** Two-way sync with connected AniList / MyAnimeList accounts. */
const TrackerSync = () => {
  useEffect(() => {
    const stopWatcher = startSyncWatcher();
    let cancelled = false;
    const start = async () => {
      // The accounts store must be loaded before its queue and sign-ins are read.
      if (!useAccounts.persist.hasHydrated()) {
        // oxlint-disable-next-line promise/avoid-new
        await new Promise<void>((resolve) => {
          const unsubscribe = useAccounts.persist.onFinishHydration(() => {
            unsubscribe();
            resolve();
          });
        });
      }
      if (!cancelled) {
        // Errors are recorded in the accounts store and shown in Settings.
        await pullQuietly();
      }
    };
    void start();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        syncOnForeground();
      } else {
        // The app may be closed from here on.
        saveAccountsNow();
      }
    });
    const stopWaitingForNetwork = onlineManager.subscribe((online) => {
      if (online) {
        syncOnForeground();
      }
    });
    return () => {
      cancelled = true;
      stopWatcher();
      stopWaitingForNetwork();
      subscription.remove();
    };
  }, []);
  return null;
};

/**
 * Tells TanStack Query when the app is in front. Phones keep an app alive in the background for
 * days: on return, what is on screen (and the air times behind reminders) refreshes if it is old.
 */
const useRefetchOnReturn = () => {
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      focusManager.setFocused(state === "active");
    });
    return () => {
      subscription.remove();
    };
  }, []);
};

/**
 * Tells TanStack Query whether there is a connection, so pages that failed without one load as soon
 * as it is back. (In a browser it finds out by itself.)
 */
const watchConnection = () => {
  if (Platform.OS === "web") {
    onlineManager.subscribe(setConnected);
    return;
  }
  onlineManager.setEventListener((setOnline) => {
    const update = ({ isConnected }: Network.NetworkState) => {
      setOnline(isConnected ?? true);
    };
    const start = async () => {
      try {
        update(await Network.getNetworkStateAsync());
      } catch {
        // Unknown: requests are tried as if there is a connection.
      }
    };
    void start();
    const subscription = Network.addNetworkStateListener(update);
    return () => {
      subscription.remove();
    };
  });
  onlineManager.subscribe(setConnected);
};

watchConnection();

/** Old saved pages are cleared out once the app has settled, not while it starts. */
const TIDY_AFTER_MS = 10_000;

const useTidyPages = () => {
  useEffect(() => {
    const timer = setTimeout(() => {
      void tidyPages();
    }, TIDY_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
};

const isFromCard = (params: object | undefined): boolean =>
  params !== undefined && "from" in params && params.from === "card";

type LoadState = "loading" | "ready" | "failed";

const RootLayout = () => {
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<LoadState>("loading");
  useRefetchOnReturn();
  useTidyPages();

  useEffect(() => {
    const load = async () => {
      // The icon font loads alongside the library, so icons are there from the first frame.
      // If it fails, each icon loads it when it first shows.
      const [library] = await Promise.allSettled([whenLibraryReady(), loadIconFont()]);
      const next: LoadState = library.status === "fulfilled" ? "ready" : "failed";
      setState(next);
      void SplashScreen.hideAsync();
      if (next === "failed") {
        // Without its library the app must not sync (a pull would see an empty list) or touch reminders.
        showToast("Your list could not be loaded. Restart Ikuzo; nothing was synced or changed.");
      }
    };
    void load();
  }, []);

  return (
    <GestureHandlerRootView style={styles.root}>
      <QueryClientProvider client={queryClient}>
        {/* expo-status-bar takes a colour scheme name here, not a style object. */}
        {/* oxlint-disable-next-line react/style-prop-object */}
        <StatusBar style="light" />
        {state === "ready" ? (
          <>
            <ReminderSync />
            <TrackerSync />
            <NotificationTaps />
          </>
        ) : null}
        <Stack
          // Screens covered by two or more others pause: React's <Activity> stops their effects
          // and updates until you come back (they stay drawn, so going back never flashes). The
          // screen right under the current one stays live, so the back animation has it ready.
          activityEnabled
          screenOptions={{
            // Android's own screen transition, as anYme's activities used.
            animation: "default",
            // Android draws edge to edge: this keeps every screen (the tab bar, the last row of a
            // list) above the phone's navigation bar instead of under it.
            contentStyle: { backgroundColor: colors.background, paddingBottom: insets.bottom },
            headerShown: false,
          }}
        >
          <Stack.Screen
            name="anime/[source]/[id]"
            // Opened from a card, the poster and title fly to their places (see lib/flight.ts): the
            // page only fades in under them. A second movement would pull them apart.
            options={({ route }) => ({ animation: isFromCard(route.params) ? "fade" : "default" })}
          />
        </Stack>
        <FlightHost />
        <ToastHost />
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
};

export default RootLayout;
