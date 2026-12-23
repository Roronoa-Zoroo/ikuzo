import { FlashList } from "@shopify/flash-list";
import type { FlashListProps, FlashListRef, ListRenderItem } from "@shopify/flash-list";
import type { ReactElement, Ref } from "react";
import { RefreshControl, StyleSheet, View } from "react-native";
import type { ScrollViewProps } from "react-native";
import { ScrollView, RefreshControl as SwipeableRefreshControl } from "react-native-gesture-handler";

import { colors } from "@/lib/theme";
import { useGlideGuard } from "@/lib/use-glide-guard";

const styles = StyleSheet.create({
  empty: { paddingTop: 80 },
  list: { paddingVertical: 10 },
  separator: { height: 10 },
});

const Separator = () => <View style={styles.separator} />;

/**
 * FlashList normally keeps the first visible row where it is when rows are added above it, which
 * suits a chat. In these lists it hid what was added: new search matches, or a show just put on a
 * list, ended up above the top of the screen. Without it they behave like any list: what is at the
 * top stays at the top.
 */
const NO_SCROLL_ANCHORING = { disabled: true } as const;

interface RowListProps<T> extends Omit<FlashListProps<T>, "ListEmptyComponent"> {
  empty?: ReactElement;
  ref?: Ref<FlashListRef<T>>;
  /** The list is a page of PagerTabs: a swipe may start on it while it still glides. */
  inPager?: boolean;
}

/** Known to Gesture Handler, a scroll view can be interrupted by the swipe between pages. */
const SwipeableScrollView = (props: ScrollViewProps) => <ScrollView disallowInterruption={false} {...props} />;

/**
 * The scrolling list for anime rows. FlashList recycles rows instead of creating new ones as you
 * scroll, which keeps lists of a thousand shows smooth.
 */
export const RowList = <T,>({
  empty,
  onRefresh,
  refreshing,
  renderItem,
  inPager = false,
  ...props
}: RowListProps<T>) => {
  const { claimTouch, noteScroll } = useGlideGuard();
  const Refresh = inPager ? SwipeableRefreshControl : RefreshControl;
  const guardItem: ListRenderItem<T> = (info) => (
    <View onStartShouldSetResponderCapture={claimTouch}>{renderItem?.(info)}</View>
  );
  return (
    <FlashList
      contentContainerStyle={styles.list}
      ItemSeparatorComponent={Separator}
      ListEmptyComponent={empty === undefined ? undefined : <View style={styles.empty}>{empty}</View>}
      maintainVisibleContentPosition={NO_SCROLL_ANCHORING}
      // Pull to refresh in the app's colours; FlashList's own would be Android's white disc.
      refreshControl={
        typeof onRefresh === "function" ? (
          <Refresh
            colors={[colors.accent]}
            onRefresh={onRefresh}
            progressBackgroundColor={colors.card}
            refreshing={refreshing === true}
            tintColor={colors.accent}
          />
        ) : undefined
      }
      renderScrollComponent={inPager ? SwipeableScrollView : undefined}
      renderItem={inPager ? guardItem : renderItem}
      {...props}
      onScroll={(event) => {
        noteScroll();
        props.onScroll?.(event);
      }}
    />
  );
};
