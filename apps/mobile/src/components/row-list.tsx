import { FlashList } from "@shopify/flash-list";
import type { FlashListProps, FlashListRef } from "@shopify/flash-list";
import type { ReactElement, Ref } from "react";
import { RefreshControl, StyleSheet, View } from "react-native";

import { colors } from "@/lib/theme";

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
}

/**
 * The scrolling list for anime rows. FlashList recycles rows instead of creating new ones as you
 * scroll, which keeps lists of a thousand shows smooth.
 */
export const RowList = <T,>({ empty, onRefresh, refreshing, ...props }: RowListProps<T>) => (
  <FlashList
    contentContainerStyle={styles.list}
    ItemSeparatorComponent={Separator}
    ListEmptyComponent={empty === undefined ? undefined : <View style={styles.empty}>{empty}</View>}
    maintainVisibleContentPosition={NO_SCROLL_ANCHORING}
    // Pull to refresh in the app's colours; FlashList's own would be Android's white disc.
    refreshControl={
      typeof onRefresh === "function" ? (
        <RefreshControl
          colors={[colors.accent]}
          onRefresh={onRefresh}
          progressBackgroundColor={colors.card}
          refreshing={refreshing === true}
          tintColor={colors.accent}
        />
      ) : undefined
    }
    {...props}
  />
);
