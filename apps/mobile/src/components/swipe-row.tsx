import { View } from "react-native";
import type { FlatListProps } from "react-native";
import { FlatList } from "react-native-gesture-handler";

import { useGlideGuard } from "@/lib/use-glide-guard";

/** Tiles a row draws at once: a phone's width, and a bit. */
export const FIRST_TILES = 4;

type SwipeRowProps<T> = Pick<FlatListProps<T>, "contentContainerStyle" | "data" | "keyExtractor" | "renderItem">;

/**
 * A row of tiles that scrolls sideways. The list comes from Gesture Handler so that a quick flick on
 * it scrolls the row: a plain list notices the drag too late, and a show's page would change tabs
 * instead.
 */
export const SwipeRow = <T,>({ renderItem, ...props }: SwipeRowProps<T>) => {
  const { claimTouch, noteScroll } = useGlideGuard();
  return (
    <FlatList
      horizontal
      // Only what fits on the screen is drawn first; the rest follows a moment later.
      initialNumToRender={FIRST_TILES}
      onScroll={noteScroll}
      renderItem={(info) => <View onStartShouldSetResponderCapture={claimTouch}>{renderItem?.(info)}</View>}
      showsHorizontalScrollIndicator={false}
      {...props}
    />
  );
};
