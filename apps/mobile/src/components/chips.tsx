import { ScrollView, StyleSheet } from "react-native";

import { colors, radius, spacing } from "@/lib/theme";

import { AppText } from "./text";
import { Touchable } from "./touchable";

export interface ChipOption<T> {
  value: T;
  label: string;
}

interface ChipRowProps<T> {
  options: readonly ChipOption<T>[];
  /** Selected values; single-select rows pass one value. */
  selected: readonly T[];
  onToggle: (value: T) => void;
  label?: string;
  /** No side padding, so the chips line up with padded content around them (a settings card). */
  flush?: boolean;
}

/** Material's chip height, and the 48dp a finger should have to aim at. */
const CHIP_HEIGHT = 32;
const TOUCH_HEIGHT = 48;
const TOUCH_MARGIN = (TOUCH_HEIGHT - CHIP_HEIGHT) / 2;

const styles = StyleSheet.create({
  active: { backgroundColor: colors.accentMuted, borderColor: colors.accent },
  chip: {
    borderColor: colors.border,
    borderRadius: radius.pill,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: CHIP_HEIGHT,
    paddingHorizontal: spacing.md,
  },
  flush: { paddingHorizontal: 0 },
  label: { alignSelf: "center", width: 56 },
  // A list only takes touches inside its own bounds, so the room around the chips belongs to it. Half
  // of that room overlaps what is above and below, which keeps rows of chips close together.
  list: { flexGrow: 0, marginVertical: -spacing.xs },
  row: { alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: TOUCH_MARGIN },
});

/** Horizontally scrolling filter chips. */
export const ChipRow = <T extends string | number>({
  options,
  selected,
  onToggle,
  label,
  flush = false,
}: ChipRowProps<T>) => (
  <ScrollView
    contentContainerStyle={[styles.row, flush ? styles.flush : null]}
    horizontal
    showsHorizontalScrollIndicator={false}
    style={styles.list}
  >
    {label === undefined ? null : (
      <AppText style={styles.label} variant="caption">
        {label}
      </AppText>
    )}
    {options.map((option) => {
      const active = selected.includes(option.value);
      return (
        <Touchable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: active }}
          hitSlop={{ bottom: TOUCH_MARGIN, top: TOUCH_MARGIN }}
          key={String(option.value)}
          onPress={() => {
            onToggle(option.value);
          }}
          style={[styles.chip, active ? styles.active : null]}
        >
          <AppText color={active ? colors.text : colors.textMuted} variant="caption">
            {option.label}
          </AppText>
        </Touchable>
      );
    })}
  </ScrollView>
);
