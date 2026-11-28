import { useEffect } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import type { DimensionValue, StyleProp, ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  makeMutable,
  useAnimatedStyle,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { colors, radius, spacing } from "@/lib/theme";

const PULSE_MS = 700;
const PULSE_DIM = 0.45;
const POSTER_ASPECT = 1.5;
const TILE_COUNT = 4;

const styles = StyleSheet.create({
  // Lighter than the cards it sits on, so the shapes read as "loading" rather than empty.
  block: { backgroundColor: colors.border, borderRadius: radius.sm },
  lines: { gap: spacing.sm },
  row: { gap: spacing.md, paddingHorizontal: spacing.lg },
  tile: { gap: spacing.sm },
});

/*
 * One pulse for every placeholder on screen. With one animation each, placeholders that mount
 * at different moments (the synopsis now, the characters a moment later) pulse out of step and
 * the page flickers; sharing one value keeps them in step, and only one animation runs. It
 * starts with the first placeholder and stops when the last one goes away.
 */
const pulse = makeMutable(1);
let pulseUsers = 0;

const usePulse = () => {
  useEffect(() => {
    pulseUsers += 1;
    if (pulseUsers === 1) {
      pulse.set(withRepeat(withTiming(PULSE_DIM, { duration: PULSE_MS }), -1, true));
    }
    return () => {
      pulseUsers -= 1;
      if (pulseUsers === 0) {
        cancelAnimation(pulse);
        pulse.set(1);
      }
    };
  }, []);
  return useAnimatedStyle(() => ({ opacity: pulse.value }));
};

/**
 * A grey placeholder in the shape of the content that is coming. It keeps the layout still while
 * data loads, instead of a spinner that is replaced (and pushes things around) when it arrives.
 */
export const Skeleton = ({
  width = "100%",
  height,
  style,
}: {
  width?: DimensionValue;
  height: number;
  style?: StyleProp<ViewStyle>;
}) => {
  const pulseStyle = usePulse();
  return <Animated.View style={[styles.block, { height, width }, pulseStyle, style]} />;
};

/** Lines of text still loading (a synopsis). */
export const SkeletonLines = ({ lines = 4 }: { lines?: number }) => (
  <View style={styles.lines}>
    {Array.from({ length: lines }, (_, line) => (
      <Skeleton height={12} key={line} width={line === lines - 1 ? "60%" : "100%"} />
    ))}
  </View>
);

/** A row of poster tiles still loading (characters, recommendations, Discover rows). */
export const SkeletonTiles = ({ width = 120 }: { width?: number }) => (
  <ScrollView contentContainerStyle={styles.row} horizontal scrollEnabled={false}>
    {Array.from({ length: TILE_COUNT }, (_, tile) => (
      <View key={tile} style={styles.tile}>
        <Skeleton height={width * POSTER_ASPECT} width={width} />
        <Skeleton height={12} width={width * 0.8} />
      </View>
    ))}
  </ScrollView>
);

const listStyles = StyleSheet.create({
  body: { flex: 1, gap: 6 },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    gap: spacing.md,
    marginHorizontal: spacing.md,
    padding: spacing.lg,
  },
  row: {
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
    flexDirection: "row",
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
});

/**
 * A list card still loading (episodes): the same card, heading and rows as the real list, so
 * when the data arrives the text appears in place instead of the layout jumping.
 */
export const SkeletonListCard = ({ rows = 6 }: { rows?: number }) => (
  <View style={listStyles.card}>
    <Skeleton height={22} width="45%" />
    <View>
      {Array.from({ length: rows }, (_, row) => (
        <View key={row} style={listStyles.row}>
          <Skeleton height={14} width={24} />
          <View style={listStyles.body}>
            <Skeleton height={14} width={row % 2 === 0 ? "75%" : "60%"} />
            <Skeleton height={10} width="35%" />
          </View>
        </View>
      ))}
    </View>
  </View>
);
