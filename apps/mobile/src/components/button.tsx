import { ActivityIndicator, StyleSheet } from "react-native";
import type { AccessibilityRole, AccessibilityState, StyleProp, ViewStyle } from "react-native";

import { colors, radius, spacing } from "@/lib/theme";

import { MaterialIcon } from "./material-icon";
import type { IconName } from "./material-icon";
import { AppText } from "./text";
import { Touchable } from "./touchable";

type Tone = "primary" | "tonal" | "danger";

interface ButtonProps {
  label: string;
  onPress: () => void;
  icon?: IconName;
  /** For an icon in a brand's colour; otherwise it has the colour of the label. */
  iconColor?: string;
  /** primary: what most people come to do, once per card. danger: removes something. */
  tone?: Tone;
  /** For buttons beside each other or in a row of a list. */
  small?: boolean;
  /** Shows a spinner and takes no touches. */
  busy?: boolean;
  /** What a screen reader says, when the label is too short to understand alone. */
  accessibilityLabel?: string;
  accessibilityRole?: AccessibilityRole;
  accessibilityState?: AccessibilityState;
  style?: StyleProp<ViewStyle>;
}

/** Material 3's button height. */
const HEIGHT = 40;
const SMALL_HEIGHT = 32;
/** What a finger should have to aim at. */
const TOUCH_HEIGHT = 48;
const ICON_SIZE = 18;

const LABEL_COLORS: Record<Tone, string> = {
  danger: colors.dangerText,
  primary: colors.textStrong,
  tonal: colors.text,
};

const styles = StyleSheet.create({
  button: {
    alignItems: "center",
    borderRadius: radius.pill,
    flexDirection: "row",
    gap: spacing.sm,
    height: HEIGHT,
    justifyContent: "center",
    // Keeps the ripple inside the round ends.
    overflow: "hidden",
    paddingHorizontal: 20,
  },
  label: { flexShrink: 1, fontSize: 14 },
  small: { height: SMALL_HEIGHT, paddingHorizontal: 14 },
});

const tones = StyleSheet.create({
  danger: { backgroundColor: colors.dangerMuted },
  primary: { backgroundColor: colors.primary },
  tonal: { backgroundColor: colors.tonal },
});

/** Every button with a label, so they all look and feel the same. */
export const Button = ({
  label,
  onPress,
  icon,
  iconColor,
  tone = "tonal",
  small = false,
  busy = false,
  accessibilityLabel,
  accessibilityRole = "button",
  accessibilityState,
  style,
}: ButtonProps) => {
  const color = LABEL_COLORS[tone];
  return (
    <Touchable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole={accessibilityRole}
      accessibilityState={{ busy, ...accessibilityState }}
      disabled={busy}
      hitSlop={(TOUCH_HEIGHT - (small ? SMALL_HEIGHT : HEIGHT)) / 2}
      onPress={onPress}
      style={[styles.button, tones[tone], small ? styles.small : null, style]}
    >
      {busy ? <ActivityIndicator color={color} size={ICON_SIZE} /> : null}
      {icon === undefined || busy ? null : <MaterialIcon color={iconColor ?? color} name={icon} size={ICON_SIZE} />}
      <AppText color={color} numberOfLines={1} style={styles.label} variant="label">
        {label}
      </AppText>
    </Touchable>
  );
};
