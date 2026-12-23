import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import Animated, {
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { useGlideGuard } from "@/lib/use-glide-guard";
import { usePageSlide } from "@/lib/use-tab-swipe";
import type { TabSwipe } from "@/lib/use-tab-swipe";

const styles = StyleSheet.create({
  page: { bottom: 0, left: 0, position: "absolute", right: 0, top: 0 },
});

interface TabPageProps {
  index: number;
  active: boolean;
  swipe: TabSwipe;
  /** How far each page is scrolled. The page on screen moves the header they share. */
  offsets: SharedValue<number[]>;
  /** Scrolled this far, the header is folded away and the tab strip stays at the top. */
  pinnedAt: number;
  /** Tall enough to fold the header away on every page, also on one with little in it. */
  minHeight: number;
  children: ReactNode;
}

/**
 * One tab of a show: a page beside the others that scrolls by itself, under a header they share.
 * Each page keeps its own place. Only the header has to match: when the pages start to move, the
 * ones out of sight scroll to where the header stands.
 */
export const TabPage = ({ index, active, swipe, offsets, pinnedAt, minHeight, children }: TabPageProps) => {
  const { departure } = swipe;
  const ref = useAnimatedRef<Animated.ScrollView>();
  // Known to Gesture Handler, the scroll view can be interrupted: a swipe that starts while the page
  // still glides, or a little up or down, is not lost to it (see useTabSwipe).
  const scroll = useNativeGesture({});
  const { claimTouch, noteScroll } = useGlideGuard();

  const onScroll = useAnimatedScrollHandler((event) => {
    const next = [...offsets.value];
    next[index] = event.contentOffset.y;
    offsets.set(next);
    scheduleOnRN(noteScroll);
  });

  useAnimatedReaction(
    () => departure.value,
    ({ from }, previous) => {
      if (previous === null || from === index) {
        return;
      }
      const header = offsets.value[from] ?? 0;
      const own = offsets.value[index] ?? 0;
      const y = header < pinnedAt ? header : Math.max(own, pinnedAt);
      if (y !== own) {
        scrollTo(ref, 0, y, false);
        const next = [...offsets.value];
        next[index] = y;
        offsets.set(next);
      }
    }
  );

  const slide = usePageSlide(index, swipe);

  return (
    <Animated.View
      accessibilityElementsHidden={!active}
      animatedProps={slide.animatedProps}
      importantForAccessibility={active ? "auto" : "no-hide-descendants"}
      style={[styles.page, slide.style]}
    >
      <GestureDetector gesture={scroll}>
        <Animated.ScrollView
          contentContainerStyle={{ minHeight }}
          onScroll={onScroll}
          ref={ref}
          scrollEventThrottle={16}
        >
          <View onStartShouldSetResponderCapture={claimTouch}>{children}</View>
        </Animated.ScrollView>
      </GestureDetector>
    </Animated.View>
  );
};
