import { Image } from "expo-image";
import { Modal, StyleSheet, useWindowDimensions, View } from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { duration, easing } from "@/lib/motion";

import { IconButton } from "./header";

interface ImageViewerProps {
  uri?: string;
  visible: boolean;
  onClose: () => void;
}

const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;
/** Dragging an unzoomed picture this far up or down closes the viewer. */
const CLOSE_DISTANCE = 120;

/** The picture easing into place after a gesture. */
const SETTLE = { duration: duration.itemMove, easing: easing.standard } as const;

/** `value`, kept within `limit` of the middle. */
const clamp = (value: number, limit: number): number => {
  "worklet";
  return Math.min(limit, Math.max(-limit, value));
};

const styles = StyleSheet.create({
  close: { left: 8, position: "absolute" },
  image: { height: "100%", width: "100%" },
  root: { backgroundColor: "#000", flex: 1 },
});

/** Full-screen picture: pinch or double-tap to zoom, drag to look around, swipe down to close. */
const Viewer = ({ uri, onClose }: { uri?: string; onClose: () => void }) => {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);

  const pinch = usePinchGesture({
    onDeactivate: () => {
      "worklet";
      const zoom = Math.max(1, scale.value);
      savedScale.set(zoom);
      if (scale.value < 1) {
        scale.set(withTiming(1, SETTLE));
      }
      // Zooming out can leave the picture off to one side: bring its edge back to the screen's.
      savedX.set(clamp(x.value, (width * (zoom - 1)) / 2));
      savedY.set(clamp(y.value, (height * (zoom - 1)) / 2));
      x.set(withTiming(savedX.value, SETTLE));
      y.set(withTiming(savedY.value, SETTLE));
    },
    onUpdate: (event) => {
      "worklet";
      scale.set(Math.min(MAX_SCALE, Math.max(0.8, savedScale.value * event.scale)));
    },
  });

  const pan = usePanGesture({
    onDeactivate: (event) => {
      "worklet";
      // The live scale, not the saved one: a first pinch moves the picture too, and must not close it.
      if (scale.value > 1) {
        // No further than the picture's own edge, so it cannot be dragged out of sight.
        savedX.set(clamp(x.value, (width * (scale.value - 1)) / 2));
        savedY.set(clamp(y.value, (height * (scale.value - 1)) / 2));
        x.set(withTiming(savedX.value, SETTLE));
        y.set(withTiming(savedY.value, SETTLE));
        return;
      }
      if (Math.abs(event.translationY) > CLOSE_DISTANCE) {
        scheduleOnRN(onClose);
        return;
      }
      y.set(withTiming(0, SETTLE));
    },
    onUpdate: (event) => {
      "worklet";
      if (scale.value > 1) {
        x.set(savedX.value + event.translationX);
        y.set(savedY.value + event.translationY);
      } else {
        y.set(event.translationY);
      }
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: () => {
      "worklet";
      const next = savedScale.value > 1 ? 1 : DOUBLE_TAP_SCALE;
      scale.set(withTiming(next, SETTLE));
      savedScale.set(next);
      x.set(withTiming(0, SETTLE));
      y.set(withTiming(0, SETTLE));
      savedX.set(0);
      savedY.set(0);
    },
  });

  const gesture = useSimultaneousGestures(pinch, pan, doubleTap);

  const imageStyle = useAnimatedStyle(() => ({
    opacity: scale.value > 1 ? 1 : 1 - Math.min(0.6, Math.abs(y.value) / (CLOSE_DISTANCE * 3)),
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));

  return (
    <GestureHandlerRootView style={styles.root}>
      <GestureDetector gesture={gesture}>
        <Animated.View style={[styles.image, imageStyle]}>
          <Image contentFit="contain" source={uri} style={styles.image} transition={duration.image} />
        </Animated.View>
      </GestureDetector>
      <View style={[styles.close, { top: insets.top + 8 }]}>
        <IconButton icon="close" label="Close" onPress={onClose} />
      </View>
    </GestureHandlerRootView>
  );
};

export const ImageViewer = ({ uri, visible, onClose }: ImageViewerProps) => (
  <Modal
    animationType="fade"
    navigationBarTranslucent
    onRequestClose={onClose}
    statusBarTranslucent
    transparent
    visible={visible}
  >
    {visible ? <Viewer onClose={onClose} uri={uri} /> : null}
  </Modal>
);
