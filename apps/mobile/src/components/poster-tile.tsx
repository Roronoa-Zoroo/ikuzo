import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from "react-native-reanimated";

import { useCardFlight } from "@/lib/flight";
import { duration, easing } from "@/lib/motion";
import { colors, fontSize, radius, spacing } from "@/lib/theme";

import { MaterialIcon } from "./material-icon";
import { AppText } from "./text";
import { Touchable } from "./touchable";

interface PosterTileProps {
  title: string;
  subtitle?: string;
  image?: string;
  /** The show this tile opens (its animeKey): poster and title then fly to its page. */
  opens?: string;
  onPress: () => void;
  /** Runs as soon as a finger touches the tile, before the tap completes (to start loading). */
  onTouchStart?: () => void;
  width?: number;
  /** Heart toggle in the corner (favourite characters). */
  favorite?: { active: boolean; onToggle: () => void };
}

const ASPECT_RATIO = 1.5;
const DEFAULT_WIDTH = 120;
const BOUNCE_SCALE = 1.35;

const styles = StyleSheet.create({
  away: { opacity: 0 },
  heart: { borderRadius: radius.pill, padding: 2, position: "absolute", right: spacing.sm, top: spacing.sm },
  image: { backgroundColor: colors.surface, borderRadius: radius.sm },
  title: { marginTop: spacing.sm },
});

/** Heart that bounces when toggled (MaterialFavoriteButton's 300 ms bounce). */
const FavoriteHeart = ({ active, onToggle }: { active: boolean; onToggle: () => void }) => {
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Touchable
      accessibilityLabel={active ? "Remove from favourites" : "Add to favourites"}
      accessibilityRole="button"
      borderless
      hitSlop={9}
      onPress={() => {
        scale.set(
          withSequence(
            withTiming(BOUNCE_SCALE, { duration: duration.bounce / 2, easing: easing.standard }),
            withTiming(1, { duration: duration.bounce / 2, easing: easing.overshoot })
          )
        );
        void Haptics.selectionAsync();
        onToggle();
      }}
      style={styles.heart}
    >
      <Animated.View style={style}>
        <MaterialIcon
          color={active ? colors.danger : colors.text}
          name={active ? "heart" : "heart-outline"}
          size={26}
        />
      </Animated.View>
    </Touchable>
  );
};

export const PosterTile = ({
  title,
  subtitle,
  image,
  onPress,
  onTouchStart,
  width = DEFAULT_WIDTH,
  favorite,
  opens,
}: PosterTileProps) => {
  const flight = useCardFlight(opens, { image, name: title, nameSize: fontSize.md });
  return (
    <Touchable
      accessibilityLabel={title}
      accessibilityRole="button"
      card="tile"
      onPress={() => {
        flight.depart(onPress);
      }}
      onTouchStart={onTouchStart}
      style={{ width }}
    >
      <View>
        <View ref={flight.poster} style={flight.away ? styles.away : null}>
          <Image
            // Kept in memory as well as on disk, so a poster scrolled back into view shows at once.
            cachePolicy="memory-disk"
            contentFit="cover"
            source={image}
            style={[styles.image, { height: width * ASPECT_RATIO, width }]}
            transition={duration.image}
          />
        </View>
        {favorite === undefined ? null : <FavoriteHeart {...favorite} />}
      </View>
      <AppText
        numberOfLines={2}
        ref={flight.title}
        style={[styles.title, flight.away ? styles.away : null]}
        variant="label"
      >
        {title}
      </AppText>
      {subtitle === undefined ? null : (
        <AppText numberOfLines={1} variant="caption">
          {subtitle}
        </AppText>
      )}
    </Touchable>
  );
};
