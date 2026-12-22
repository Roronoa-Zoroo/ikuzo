import { useRef } from "react";
import type { ReactNode } from "react";
import { Pressable, StyleSheet } from "react-native";
import type { GestureResponderEvent, PressableProps, StyleProp, ViewStyle } from "react-native";
import Animated, {
  createAnimatedComponent,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import { duration, easing, PRESSED_SCALE } from "@/lib/motion";
import { colors, radius } from "@/lib/theme";

const AnimatedPressable = createAnimatedComponent(Pressable);

/** Android's own wait before a touch on a list counts as a press: until then it may be a scroll. */
const PRESS_DELAY_MS = 100;
/** A held card stops looking pressed after this long. It still opens when the finger lifts. */
const LONGEST_PRESS_MS = 1500;

/** A finger that ends up further than this from where it started was scrolling, not pressing (dp). */
const LONGEST_MOVE = 24;

const press = { duration: duration.press, easing: easing.standard };

const styles = StyleSheet.create({
  light: { ...StyleSheet.absoluteFill, backgroundColor: colors.ripple, borderRadius: radius.sm },
});

interface TouchableProps extends Omit<PressableProps, "children" | "onPressIn" | "onPressOut" | "style"> {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Ripple spreads outside the bounds (icon buttons). */
  borderless?: boolean;
}

interface CardProps extends Omit<TouchableProps, "borderless"> {
  card: keyof typeof PRESSED_SCALE;
}

/**
 * A card lights up and shrinks a little while pressed. Both follow one value on the UI thread, which
 * always returns to 0 by itself: a card cannot stay lit, even if the end of a touch is never
 * reported. (Android's ripple is switched on and off by separate calls, and could.)
 */
const Card = ({ card, children, onPress, onTouchStart, style, ...props }: CardProps) => {
  const start = useRef<{ x: number; y: number }>(null);
  const pressed = useSharedValue(0);
  const smallest = PRESSED_SCALE[card];
  const cardStyle = useAnimatedStyle(() => ({ transform: [{ scale: 1 - (1 - smallest) * pressed.value }] }));
  const lightStyle = useAnimatedStyle(() => ({ opacity: pressed.value }));

  // Android can report a very quick flick as a start and an end with nothing in between. The list then
  // does not see a scroll, and Pressable, which only looks at movement, sees a press.
  const pressUnlessMoved = (event: GestureResponderEvent) => {
    const from = start.current;
    start.current = null;
    const { pageX, pageY } = event.nativeEvent;
    if (from === null || !(Math.hypot(pageX - from.x, pageY - from.y) > LONGEST_MOVE)) {
      onPress?.(event);
    }
  };

  return (
    <AnimatedPressable
      onPress={pressUnlessMoved}
      onPressIn={() => {
        pressed.set(withSequence(withTiming(1, press), withDelay(LONGEST_PRESS_MS, withTiming(0, press))));
      }}
      onPressOut={() => {
        pressed.set(withTiming(0, press));
      }}
      onTouchStart={(event) => {
        start.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
        onTouchStart?.(event);
      }}
      style={[style, cardStyle]}
      unstable_pressDelay={PRESS_DELAY_MS}
      {...props}
    >
      {children}
      <Animated.View pointerEvents="none" style={[styles.light, lightStyle]} />
    </AnimatedPressable>
  );
};

/**
 * Pressable with Android's native ripple (what anYme's Material buttons used), or, with `card`, one
 * for a whole card.
 */
export const Touchable = ({
  card,
  borderless = false,
  style,
  ...props
}: TouchableProps & { card?: keyof typeof PRESSED_SCALE }) =>
  card === undefined ? (
    <Pressable
      android_ripple={{ borderless, color: colors.ripple, foreground: !borderless }}
      style={style}
      {...props}
    />
  ) : (
    <Card card={card} style={style} {...props} />
  );
