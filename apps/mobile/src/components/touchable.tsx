import { createContext, use } from "react";
import { Pressable } from "react-native";
import type { PressableProps, StyleProp, ViewStyle } from "react-native";
import { Touchable as NativeTouchable } from "react-native-gesture-handler";
import type { TouchableProps as NativeTouchableProps } from "react-native-gesture-handler";

import { duration, PRESSED_SCALE } from "@/lib/motion";
import { colors } from "@/lib/theme";

interface TouchableProps extends Pick<
  PressableProps,
  | "accessibilityHint"
  | "accessibilityLabel"
  | "accessibilityRole"
  | "accessibilityState"
  | "children"
  | "hitSlop"
  | "onLayout"
  | "onTouchStart"
> {
  children?: NativeTouchableProps["children"];
  disabled?: boolean;
  hitSlop?: number;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  /** A card: shrinks a little while pressed. Buttons only ripple. */
  card?: keyof typeof PRESSED_SCALE;
  /** Ripple spreads outside the bounds (icon buttons). */
  borderless?: boolean;
}

/** Whether a button sits on a card, which is a button itself. */
const OnCard = createContext(false);

/**
 * Pressable with Android's native ripple (what anYme's Material cards used).
 *
 * Cards, and buttons on them, are native buttons from Gesture Handler: Android itself decides when
 * they are pressed. It waits a moment when a finger lands on a list, so rows do not light up while
 * you scroll, and always ends a press. A Pressable is told by JavaScript, and a row could stay lit
 * after a scroll or swipe had taken the finger over. Both kinds do not mix: a press on a Pressable
 * inside a native button would press both.
 */
export const Touchable = ({ card, borderless = false, disabled = false, style, ...props }: TouchableProps) => {
  const onCard = use(OnCard);
  const ripple = { borderless, color: colors.ripple, foreground: !borderless };
  if (card === undefined && !onCard) {
    return <Pressable android_ripple={ripple} disabled={disabled} style={style} {...props} />;
  }
  return (
    <OnCard value>
      <NativeTouchable
        activeScale={card === undefined ? 1 : PRESSED_SCALE[card]}
        androidRipple={ripple}
        animationDuration={duration.press}
        disabled={disabled}
        style={style}
        {...props}
      />
    </OnCard>
  );
};
