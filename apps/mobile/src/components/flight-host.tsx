import { Image } from "expo-image";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { endFlight, useFlight } from "@/lib/flight";
import type { Flight } from "@/lib/flight";
import { duration, easing } from "@/lib/motion";
import { colors, fontSize, TEXT_BASE } from "@/lib/theme";

/** The frame around the picture, stretched to the size of the poster on the card or the page. */
const FRAME_WIDTH = 120;
const FRAME_HEIGHT = 169;
/** Posters are 2:3. The picture keeps that shape, whatever the frame around it does. */
const PICTURE_HEIGHT = FRAME_WIDTH * 1.5;
const TITLE_SIZE = fontSize.xl;

const styles = StyleSheet.create({
  frame: {
    borderRadius: 5,
    height: FRAME_HEIGHT,
    left: 0,
    overflow: "hidden",
    position: "absolute",
    top: 0,
    transformOrigin: "top left",
    width: FRAME_WIDTH,
  },
  picture: {
    height: PICTURE_HEIGHT,
    left: 0,
    position: "absolute",
    top: (FRAME_HEIGHT - PICTURE_HEIGHT) / 2,
    width: FRAME_WIDTH,
  },
  // Looks like the title on a show's page: that is where it stops, or starts.
  title: {
    color: colors.textStrong,
    ...TEXT_BASE,
    fontSize: TITLE_SIZE,
    fontWeight: "700",
    left: 0,
    position: "absolute",
    textShadowColor: "rgba(0, 0, 0, 0.6)",
    textShadowOffset: { height: 1, width: 0 },
    textShadowRadius: 4,
    top: 0,
  },
  // As wide as it likes: the titles in it are absolute, and would be cut off by a narrow parent.
  titlePlace: { left: 0, position: "absolute", top: 0, transformOrigin: "top left", width: "200%" },
  waiting: { opacity: 0 },
});

/** The copy of a poster and title on their way from a card to a show's page, or back. */
const Copy = ({ flight }: { flight: Flight }) => {
  const progress = useSharedValue(0);
  const { from, id } = flight;
  const to = flight.to ?? from;
  const going = flight.to !== undefined;

  useEffect(() => {
    if (going) {
      const finish = () => {
        "worklet";
        scheduleOnRN(endFlight, id);
      };
      progress.set(withTiming(1, { duration: duration.flight, easing: easing.emphasized }, finish));
    }
  }, [going, id, progress]);

  const frameStyle = useAnimatedStyle(() => {
    const at = (a: number, b: number) => interpolate(progress.value, [0, 1], [a, b]);
    return {
      transform: [
        { translateX: at(from.poster.x, to.poster.x) },
        { translateY: at(from.poster.y, to.poster.y) },
        { scaleX: at(from.poster.width, to.poster.width) / FRAME_WIDTH },
        { scaleY: at(from.poster.height, to.poster.height) / FRAME_HEIGHT },
      ],
    };
  });
  const pictureStyle = useAnimatedStyle(() => {
    const x = interpolate(progress.value, [0, 1], [from.poster.width, to.poster.width]) / FRAME_WIDTH;
    const y = interpolate(progress.value, [0, 1], [from.poster.height, to.poster.height]);
    // Covers the frame, and undoes its stretching.
    const cover = Math.max(x, y / PICTURE_HEIGHT);
    return { transform: [{ scaleX: cover / x }, { scaleY: (cover * FRAME_HEIGHT) / y }] };
  });
  // Drawn at the page's size, where it is largest, and scaled down to the card's.
  const small = flight.nameSize / TITLE_SIZE;
  const [fromScale, toScale] = flight.direction === "there" ? [small, 1] : [1, small];
  const titleStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: interpolate(progress.value, [0, 1], [from.title.x, to.title.x]) },
      { translateY: interpolate(progress.value, [0, 1], [from.title.y, to.title.y]) },
      { scale: interpolate(progress.value, [0, 1], [fromScale, toScale]) },
    ],
  }));

  // The two places cut a long title off at different points: one version turns into the other. Never
  // both half visible, so what they share does not flicker.
  const leavingStyle = useAnimatedStyle(() => ({ opacity: interpolate(progress.value, [0.5, 1], [1, 0], "clamp") }));
  const arrivingStyle = useAnimatedStyle(() => ({ opacity: interpolate(progress.value, [0, 0.5], [0, 1], "clamp") }));

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      // Until the page is there it only loads the picture: the card still shows its own.
      style={[StyleSheet.absoluteFill, going ? null : styles.waiting]}
    >
      <Animated.View style={[styles.frame, frameStyle]}>
        <Animated.View style={[styles.picture, pictureStyle]}>
          <Image cachePolicy="memory-disk" contentFit="cover" source={flight.image} style={StyleSheet.absoluteFill} />
        </Animated.View>
      </Animated.View>
      <Animated.View style={[styles.titlePlace, titleStyle]}>
        <Animated.Text
          numberOfLines={1}
          style={[styles.title, { maxWidth: from.title.width / fromScale }, leavingStyle]}
        >
          {flight.name}
        </Animated.Text>
        <Animated.Text numberOfLines={1} style={[styles.title, { maxWidth: to.title.width / toScale }, arrivingStyle]}>
          {flight.name}
        </Animated.Text>
      </Animated.View>
    </View>
  );
};

/** Draws the poster and title in flight above all screens (see lib/flight.ts). */
export const FlightHost = () => {
  const flight = useFlight((state) => state.flight);
  return flight === undefined ? null : <Copy flight={flight} key={flight.id} />;
};
