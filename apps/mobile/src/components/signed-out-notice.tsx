import { StyleSheet, View } from "react-native";

import { useAccount } from "@/lib/account";
import { colors, radius, spacing } from "@/lib/theme";

import { useSignIn } from "./account-section";
import { Button } from "./button";
import { AppText } from "./text";

const styles = StyleSheet.create({
  notice: {
    alignItems: "center",
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    flexDirection: "row",
    gap: spacing.md,
    marginBottom: spacing.sm,
    marginHorizontal: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  text: { flex: 1, gap: 2 },
});

/** Stays on Home while the MyAnimeList sign-in is expired: nothing syncs until the user signs in again. */
export const SignedOutNotice = () => {
  const signedOut = useAccount((state) => state.needsSignIn && state.profile !== undefined);
  const { busy, signIn } = useSignIn();
  if (!signedOut) {
    return null;
  }
  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      <View style={styles.text}>
        <AppText variant="label">Signed out of MyAnimeList</AppText>
        <AppText variant="caption">Your list is not syncing.</AppText>
      </View>
      <Button
        busy={busy}
        label="Reconnect"
        onPress={() => {
          void signIn();
        }}
        small
        tone="primary"
      />
    </View>
  );
};
