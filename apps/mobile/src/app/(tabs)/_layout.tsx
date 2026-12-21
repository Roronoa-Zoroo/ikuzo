import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { router, Tabs } from "expo-router";
import { useEffect } from "react";
import { useWindowDimensions } from "react-native";
import type { ColorValue } from "react-native";

import { SideMenu } from "@/components/side-menu";
import { duration } from "@/lib/motion";
import { colors, fontFamily } from "@/lib/theme";

type IconName = keyof typeof MaterialCommunityIcons.glyphMap;

interface TabIconProps {
  color: ColorValue;
  size: number;
  name: IconName;
}

const TabIcon = ({ color, size, name }: TabIconProps) => (
  <MaterialCommunityIcons color={typeof color === "string" ? color : colors.textSubtle} name={name} size={size + 2} />
);

/** One named icon component per tab; like anYme's bottom bar only the colour changes when selected. */
const makeTabIcon = (name: IconName) => {
  const Icon = ({ color, size }: Omit<TabIconProps, "name">) => <TabIcon color={color} name={name} size={size} />;
  Icon.displayName = `TabIcon(${name})`;
  return Icon;
};

const TABS = [
  { icon: makeTabIcon("home"), name: "index", title: "Home" },
  { icon: makeTabIcon("bookmark-multiple-outline"), name: "bookmarks", title: "Bookmarks" },
  { icon: makeTabIcon("compass"), name: "discover", title: "Discover" },
  { icon: makeTabIcon("calendar-month-outline"), name: "calendar", title: "Calendar" },
  { icon: makeTabIcon("chart-box"), name: "stats", title: "Stats" },
] as const;

/** Long enough for Home to finish drawing and the library to load before anything else runs. */
const PRELOAD_DELAY_MS = 2000;
const PRELOADED_TABS = ["/bookmarks", "/discover", "/calendar", "/stats"] as const;

/**
 * Draws the other tabs in the background once Home has settled, so the first tap on each one
 * shows it at once instead of building it during the cross-fade. They stay paused
 * (activityEnabled): React renders them at idle priority and runs none of their effects, so
 * Discover fetches nothing and Calendar's countdowns do not tick until you open them.
 */
const usePreloadTabs = () => {
  useEffect(() => {
    const timer = setTimeout(() => {
      for (const href of PRELOADED_TABS) {
        router.prefetch(href);
      }
    }, PRELOAD_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
};

/** Below this, the longest tab label only fits in smaller text (small or zoomed-in phones). */
const NARROW_WIDTH = 360;

const TabsLayout = () => {
  const { width } = useWindowDimensions();
  usePreloadTabs();
  return (
    <>
      <Tabs
        // Tabs you are not looking at pause (React's <Activity>): Calendar's countdowns stop
        // ticking and Stats stops recomputing until you come back to them.
        activityEnabled
        screenOptions={{
          // anYme cross-faded between bottom tabs over 400 ms (xfade_in / xfade_out).
          animation: "fade",
          headerShown: false,
          sceneStyle: { backgroundColor: colors.background },
          tabBarActiveTintColor: colors.accent,
          tabBarInactiveTintColor: colors.textSubtle,
          // The margin and width let a label use the tab button's own 5 px padding, so "Bookmarks"
          // is not cut off on narrow phones.
          tabBarLabelStyle: {
            fontFamily,
            fontSize: width < NARROW_WIDTH ? 11 : 13,
            fontWeight: "500",
            marginHorizontal: -5,
            maxWidth: "120%",
          },
          // Same colour as the page and no divider, like AHBottomNavigation in anYme.
          tabBarStyle: {
            backgroundColor: colors.background,
            borderTopWidth: 0,
            elevation: 8,
            height: 64,
            paddingTop: 6,
          },
          transitionSpec: { animation: "timing", config: { duration: duration.crossfade } },
        }}
      >
        {TABS.map((tab) => (
          <Tabs.Screen
            key={tab.name}
            name={tab.name}
            options={{
              tabBarIcon: tab.icon,
              title: tab.title,
            }}
          />
        ))}
      </Tabs>
      <SideMenu />
    </>
  );
};

export default TabsLayout;
