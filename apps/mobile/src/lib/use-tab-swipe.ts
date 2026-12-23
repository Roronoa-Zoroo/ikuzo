import { useEffect, useState } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { GestureStateManager, State, usePanGesture } from "react-native-gesture-handler";
import type { PanGesture } from "react-native-gesture-handler";
import {
  cancelAnimation,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { duration, easing, PAGE_SPRING } from "@/lib/motion";

/** How far a finger moves before the direction it moves in is taken seriously (Android's touch slop). */
const SLOP = 8;
/** A finger that stays within this distance (dp) for this long has stopped: what it does next may be something else. */
const STILL = 3;
const PAUSE_MS = 120;
/** A page let go of at this speed (dp per second) goes where it was thrown. */
const FLICK_SPEED = 250;
/** A page dragged this much of the screen aside, then let go of, moves on. */
const DRAG_SHARE = 0.2;
/** The same for a page caught while it was still moving: to whichever tab is nearer. */
const CAUGHT_SHARE = 0.5;
/** Past the first or last tab the page only gives a little. */
const EDGE_RESISTANCE = 0.15;

interface TabSwipeOptions {
  count: number;
  /** The tab shown first. */
  initial?: number;
  /** A swipe is on its way to this tab. */
  onSelect: (index: number) => void;
  /** A finger started to drag the pages: the tabs beside this one are about to show. */
  onGrab: (index: number) => void;
}

export interface TabSwipe {
  gesture: PanGesture;
  /** Which tab is on screen, in fractions while the pages move: 1.5 is halfway from tab 1 to 2. */
  position: SharedValue<number>;
  /** The tab that is shown, or that the pages are moving to. */
  shown: SharedValue<number>;
  /** Changes each time the pages start to move, and names the tab they move away from. */
  departure: SharedValue<{ from: number }>;
  /** Width of a page. */
  width: number;
  goTo: (index: number) => void;
}

/**
 * Swiping between tabs that are laid out side by side. Everything from the finger to the last frame
 * runs on the UI thread: the pages follow the finger, carry on at its speed when it lets go, and can
 * be caught or thrown on before they have come to rest. React only hears which tab was chosen.
 */
export const useTabSwipe = ({ count, initial = 0, onSelect, onGrab }: TabSwipeOptions): TabSwipe => {
  const { width } = useWindowDimensions();
  const position = useSharedValue(initial);
  const shown = useSharedValue(initial);
  const departure = useSharedValue({ from: initial });
  const grabbedAt = useSharedValue(0);
  const touchX = useSharedValue(0);
  const touchY = useSharedValue(0);
  /** Where the finger last was before it moved on, and since when. */
  const restX = useSharedValue(0);
  const restY = useSharedValue(0);
  const restSince = useSharedValue(0);
  const scrolling = useSharedValue(false);

  const gesture = usePanGesture({
    // In the browser preview the gesture would block scrolling (it resets touch-action to none).
    enabled: Platform.OS !== "web",
    manualActivation: true,
    onActivate: () => {
      "worklet";
      cancelAnimation(position);
      grabbedAt.set(position.value);
      departure.set({ from: shown.value });
      scheduleOnRN(onGrab, shown.value);
    },
    onDeactivate: (event) => {
      "worklet";
      const from = shown.value;
      const thrown = event.velocityX < 0 ? 1 : -1;
      let target = from;
      if (event.canceled) {
        target = from;
      } else if (Math.abs(event.velocityX) > FLICK_SPEED) {
        // Dragged one way and flicked back is a change of mind: stay.
        target = (position.value - grabbedAt.value) * thrown >= 0 ? from + thrown : from;
      } else {
        const aside = position.value - from;
        const share = Math.abs(grabbedAt.value - from) < 0.01 ? DRAG_SHARE : CAUGHT_SHARE;
        target = Math.abs(aside) > share ? from + Math.sign(aside) : from;
      }
      target = Math.max(0, Math.min(count - 1, target));
      shown.set(target);
      position.set(withSpring(target, { ...PAGE_SPRING, velocity: -event.velocityX / width }));
      if (target !== from) {
        scheduleOnRN(onSelect, target);
      }
    },
    onTouchesDown: (event) => {
      "worklet";
      const [touch] = event.allTouches;
      if (event.numberOfTouches === 1 && touch !== undefined) {
        touchX.set(touch.absoluteX);
        touchY.set(touch.absoluteY);
        restX.set(touch.absoluteX);
        restY.set(touch.absoluteY);
        restSince.set(performance.now());
        scrolling.set(false);
      }
    },
    // Only the angle decides whether a drag is a swipe or a scroll. A fixed distance either way does
    // not work: thumbs move in arcs, and a quick flick covers any distance in its first event. A
    // finger that scrolled, or drifted, and then stopped may still swipe: it starts afresh from there.
    onTouchesMove: (event) => {
      "worklet";
      const [touch] = event.allTouches;
      if (event.state === State.ACTIVE || touch === undefined) {
        return;
      }
      if (event.numberOfTouches > 1) {
        GestureStateManager.fail(event.handlerTag);
        return;
      }
      const { absoluteX: x, absoluteY: y } = touch;
      if (Math.abs(x - restX.value) > STILL || Math.abs(y - restY.value) > STILL) {
        const now = performance.now();
        if (now - restSince.value > PAUSE_MS) {
          touchX.set(restX.value);
          touchY.set(restY.value);
          scrolling.set(false);
        }
        restX.set(x);
        restY.set(y);
        restSince.set(now);
      }
      const across = Math.abs(x - touchX.value);
      const along = Math.abs(y - touchY.value);
      if (scrolling.value) {
        return;
      }
      if (along > SLOP && along >= across) {
        scrolling.set(true);
      } else if (across > SLOP) {
        GestureStateManager.activate(event.handlerTag);
      }
    },
    onUpdate: (event) => {
      "worklet";
      const next = grabbedAt.value - event.translationX / width;
      const last = count - 1;
      if (next < 0) {
        position.set(next * EDGE_RESISTANCE);
      } else if (next > last) {
        position.set(last + (next - last) * EDGE_RESISTANCE);
      } else {
        // One tab per swipe, like any pager.
        position.set(Math.max(shown.value - 1, Math.min(shown.value + 1, next)));
      }
    },
  });

  const goTo = (index: number) => {
    departure.set({ from: shown.get() });
    shown.set(index);
    position.set(withTiming(index, { duration: duration.itemMove, easing: easing.standard }));
  };

  return { departure, gesture, goTo, position, shown, width };
};

/** Moves one page of the swipe: give both to its Animated.View. */
export const usePageSlide = (index: number, { position, width }: Pick<TabSwipe, "position" | "width">) => {
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: (index - position.value) * width }] }));
  // While the pages move, Android slides a picture of each instead of drawing every row again for
  // every frame. At rest it draws as usual, so scrolling does not have to renew the picture.
  const animatedProps = useAnimatedProps(() => ({ renderToHardwareTextureAndroid: position.value % 1 !== 0 }));
  return { animatedProps, style };
};

/** The tabs beside a new one are drawn once it has come to rest, so they do not slow it down. */
const NEIGHBOURS_AFTER_MS = 400;
/** The tabs further away follow one at a time, so a touch in between does not wait for all of them. */
const NEXT_AFTER_MS = 200;

/**
 * Which tabs are drawn: the one shown, those beside it, and every one seen before. A swipe then
 * always finds the next tab ready, instead of building it under the finger. With `count`, the number
 * of tabs, all of them are drawn after a while: swiping on quickly does not get ahead of it.
 */
export const useDrawnTabs = (index: number, { ready = true, count = 0 }: { ready?: boolean; count?: number } = {}) => {
  const [drawn, setDrawn] = useState<ReadonlySet<number>>(() => new Set([index]));
  const draw = (wanted: number[]) => {
    setDrawn((current) => (wanted.every((tab) => current.has(tab)) ? current : new Set([...current, ...wanted])));
  };
  useEffect(() => {
    if (!ready) {
      return () => {
        // Nothing was planned.
      };
    }
    const add = (tabs: number[]) => () => {
      setDrawn((current) => (tabs.every((tab) => current.has(tab)) ? current : new Set([...current, ...tabs])));
    };
    const timers = [setTimeout(add([index - 1, index, index + 1]), NEIGHBOURS_AFTER_MS)];
    for (let tab = 0; tab < count; tab += 1) {
      timers.push(setTimeout(add([tab]), NEIGHBOURS_AFTER_MS + (tab + 1) * NEXT_AFTER_MS));
    }
    return () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
    };
  }, [count, index, ready]);
  return { draw, drawn };
};
