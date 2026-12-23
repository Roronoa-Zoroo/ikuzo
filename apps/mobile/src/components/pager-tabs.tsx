import { memo, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";

import { useDrawnTabs, usePageSlide, useTabSwipe } from "@/lib/use-tab-swipe";
import type { TabSwipe } from "@/lib/use-tab-swipe";

import { TabStrip } from "./tab-strip";
import type { TabItem } from "./tab-strip";

interface PagerTabsProps<T extends string> {
  tabs: readonly TabItem<T>[];
  value: T;
  onChange: (key: T) => void;
  /** Lists in a page need `inPager` (see RowList). */
  renderPage: (key: T) => ReactNode;
  /** Draws every page in quiet moments, not only those beside the one shown. For pages that download nothing. */
  drawAll?: boolean;
}

const styles = StyleSheet.create({
  page: { bottom: 0, left: 0, position: "absolute", right: 0, top: 0 },
  pager: { flex: 1, overflow: "hidden" },
  root: { flex: 1 },
});

interface ContentProps {
  render: (tab: number) => ReactNode;
  tab: number;
}

/** What is on a page. Choosing another tab does not draw it again: that would hold up the swipe. */
const Content = memo(({ render, tab }: ContentProps) => <>{render(tab)}</>);
Content.displayName = "Content";

interface PageProps {
  index: number;
  active: boolean;
  swipe: TabSwipe;
  children: ReactNode;
}

const Page = ({ index, active, swipe, children }: PageProps) => {
  const slide = usePageSlide(index, swipe);
  return (
    <Animated.View
      accessibilityElementsHidden={!active}
      animatedProps={slide.animatedProps}
      importantForAccessibility={active ? "auto" : "no-hide-descendants"}
      style={[styles.page, slide.style]}
    >
      {children}
    </Animated.View>
  );
};

/**
 * Top tabs over swipeable pages (anYme's TabLayout + ViewPager), with the same swipe as a show's
 * tabs. The underline follows the finger; a page is drawn once it, or one beside it, is shown.
 */
export const PagerTabs = <T extends string>({
  tabs,
  value,
  onChange,
  renderPage,
  drawAll = false,
}: PagerTabsProps<T>) => {
  const index = Math.max(
    0,
    tabs.findIndex((tab) => tab.key === value)
  );
  const { draw, drawn } = useDrawnTabs(index, { count: drawAll ? tabs.length : 0 });
  /** The tab the pages show or move to. */
  const heading = useRef(index);
  const swipe = useTabSwipe({
    count: tabs.length,
    initial: index,
    onGrab: (from) => {
      draw([from - 1, from + 1]);
    },
    onSelect: (next) => {
      const tab = tabs[next];
      if (tab !== undefined) {
        heading.current = next;
        draw([next]);
        onChange(tab.key);
      }
    },
  });

  // A tab chosen elsewhere (the "Today" button) moves the pages.
  const { goTo } = swipe;
  useEffect(() => {
    if (heading.current !== index) {
      heading.current = index;
      draw([index]);
      goTo(index);
    }
  }, [draw, goTo, index]);

  const render = (tab: number): ReactNode => {
    const item = tabs[tab];
    return item === undefined ? null : renderPage(item.key);
  };

  return (
    <View style={styles.root}>
      <TabStrip
        onChange={(key) => {
          // The pages leave at once; the rest of the screen hears about it while they slide.
          const next = tabs.findIndex((tab) => tab.key === key);
          heading.current = next;
          draw([next]);
          goTo(next);
          onChange(key);
        }}
        position={swipe.position}
        tabs={tabs}
        value={value}
      />
      <GestureDetector gesture={swipe.gesture}>
        <View style={styles.pager}>
          {tabs.map((tab, tabIndex) => (
            <Page active={tabIndex === index} index={tabIndex} key={tab.key} swipe={swipe}>
              {drawn.has(tabIndex) ? <Content render={render} tab={tabIndex} /> : null}
            </Page>
          ))}
        </View>
      </GestureDetector>
    </View>
  );
};
