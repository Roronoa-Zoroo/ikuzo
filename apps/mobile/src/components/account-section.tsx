import { Image } from "expo-image";
import { useState } from "react";
import { ActivityIndicator, Alert, StyleSheet, View } from "react-native";

import { useAccount } from "@/lib/account";
import type { SyncOp } from "@/lib/account";
import {
  approveHeldDeletes,
  approveHeldRemovals,
  connect,
  disconnect,
  discardHeldRemovals,
  dismissHeldDeletes,
  pull,
  uploadLocalList,
  replaceWithAccountList,
} from "@/lib/sync";
import type { ListCounts, PullSummary } from "@/lib/sync";
import { colors, radius, spacing } from "@/lib/theme";
import { useNow } from "@/lib/use-now";

import { Section } from "./section";
import { AppText } from "./text";
import { Touchable } from "./touchable";

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const AVATAR_SIZE = 40;

const styles = StyleSheet.create({
  account: { alignItems: "center", flexDirection: "row", gap: spacing.md },
  accountText: { flex: 1, gap: 2 },
  avatar: { backgroundColor: colors.surface, borderRadius: radius.pill, height: AVATAR_SIZE, width: AVATAR_SIZE },
  button: {
    alignItems: "center",
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  divider: { backgroundColor: colors.border, height: 1 },
  error: { color: colors.danger },
  primary: { backgroundColor: colors.primary, borderColor: colors.primary },
  row: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  stack: { gap: spacing.md },
});

const describeAgo = (at: number | undefined, now: number): string => {
  if (at === undefined) {
    return "never";
  }
  const minutes = Math.round((now - at) / MINUTE_MS);
  if (minutes < 1) {
    return "just now";
  }
  return minutes < MINUTES_PER_HOUR ? `${minutes} min ago` : new Date(at).toLocaleString();
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : "Something went wrong");

interface ButtonProps {
  label: string;
  onPress: () => void;
  primary?: boolean;
  busy?: boolean;
}

const Button = ({ label, onPress, primary = false, busy = false }: ButtonProps) => (
  <Touchable
    accessibilityRole="button"
    accessibilityState={{ busy }}
    disabled={busy}
    hitSlop={5}
    onPress={onPress}
    style={[styles.button, primary ? styles.primary : null]}
  >
    {busy ? (
      <ActivityIndicator color={colors.text} />
    ) : (
      <AppText color={primary ? colors.textStrong : colors.text} variant="label">
        {label}
      </AppText>
    )}
  </Touchable>
);

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

const describeSummary = (summary: PullSummary): string =>
  [
    `Your MyAnimeList list is in Ikuzo: ${plural(summary.added, "show")} added, ${summary.updated} updated, ${summary.removed} removed.`,
    summary.heldRemovals > 0
      ? `${plural(summary.heldRemovals, "show")} missing from MyAnimeList are kept until you confirm in Settings.`
      : undefined,
  ]
    .filter(Boolean)
    .join(" ");

const report = async (run: () => Promise<PullSummary>) => {
  try {
    Alert.alert("MyAnimeList", describeSummary(await run()));
  } catch (error) {
    Alert.alert("MyAnimeList sync failed", errorText(error));
  }
};

const UNDO_HINT =
  "This phone's list is kept for a day: to get it back, disconnect your account and use Undo in Settings → Backup.";

/** Upload the phone's list, or use the account's? Nothing syncs until one is chosen. */
const askListChoice = (counts?: ListCounts) => {
  const intro =
    counts === undefined
      ? "This phone has its own list and MyAnimeList has another."
      : `This phone has ${plural(counts.localShows, "show")} and your MyAnimeList list has ${plural(counts.accountShows, "show")}.`;
  const upload = counts === undefined ? "the shows" : `the ${plural(counts.toUpload, "show")}`;
  Alert.alert(
    "MyAnimeList connected",
    `${intro}\n\n"Upload" adds ${upload} MyAnimeList does not have yet; everything already on MyAnimeList stays as it is there.\n\n"Use MyAnimeList's list" replaces this phone's list. ${UNDO_HINT}`,
    [
      {
        onPress: () => {
          void report(replaceWithAccountList);
        },
        style: "destructive",
        text: "Use MyAnimeList's list",
      },
      {
        onPress: () => {
          void report(uploadLocalList);
        },
        text: "Upload",
      },
    ],
    { cancelable: false }
  );
};

/** Shown until the user picks what happens to the phone's list (also after a restart). */
const PendingChoice = () => {
  const awaitingChoice = useAccount((state) => state.awaitingChoice);
  if (!awaitingChoice) {
    return null;
  }
  return (
    <>
      <View style={styles.divider} />
      <AppText variant="label">Choose your list</AppText>
      <AppText variant="caption">
        Nothing syncs with MyAnimeList until you choose what happens to the list on this phone.
      </AppText>
      <Button
        label="Choose"
        onPress={() => {
          askListChoice();
        }}
        primary
      />
    </>
  );
};

/** The first few titles, for a sentence. */
const someTitles = (ops: readonly SyncOp[]): string =>
  `${ops
    .slice(0, 3)
    .map((op) => op.title)
    .join(", ")}${ops.length > 3 ? " and more" : ""}`;

/** Bulk removals wait here for an explicit OK before they reach the account. */
const HeldRemovals = () => {
  const queue = useAccount((state) => state.queue);
  const held = queue.filter((op) => op.held === true);
  if (held.length === 0) {
    return null;
  }
  const count = plural(held.length, "show");
  return (
    <>
      <View style={styles.divider} />
      <AppText variant="label">Waiting for your OK</AppText>
      <AppText variant="caption">
        {`${count} you deleted in Ikuzo will be removed from MyAnimeList: ${someTitles(held)}. Keeping them there brings them back into Ikuzo.`}
      </AppText>
      <View style={styles.row}>
        <Button
          label="Remove there too"
          onPress={() => {
            Alert.alert(`Remove ${count} from MyAnimeList?`, undefined, [
              { style: "cancel", text: "Cancel" },
              { onPress: approveHeldRemovals, style: "destructive", text: "Remove" },
            ]);
          }}
        />
        <Button label="Keep them" onPress={discardHeldRemovals} primary />
      </View>
    </>
  );
};

/** Shows the account no longer lists, when there were suspiciously many at once. */
const HeldDeletes = () => {
  const held = useAccount((state) => state.heldDeletes);
  if (held === undefined) {
    return null;
  }
  return (
    <>
      <View style={styles.divider} />
      <AppText variant="label">Waiting for your OK</AppText>
      <AppText variant="caption">
        {`${plural(held.length, "show")} in Ikuzo are no longer on your MyAnimeList list. Remove them from Ikuzo too? (Your notes stay.)`}
      </AppText>
      <View style={styles.row}>
        <Button
          label="Remove from Ikuzo"
          onPress={() => {
            void approveHeldDeletes();
          }}
        />
        <Button label="Keep for now" onPress={dismissHeldDeletes} primary />
      </View>
    </>
  );
};

const askDisconnect = () => {
  const pending = useAccount.getState().queue.length;
  const lost = pending > 0 ? ` ${plural(pending, "change")} not sent to MyAnimeList yet will be discarded.` : "";
  Alert.alert("Disconnect MyAnimeList?", `Your list stays on this phone.${lost}`, [
    { style: "cancel", text: "Cancel" },
    {
      onPress: () => {
        void disconnect();
      },
      style: "destructive",
      text: "Disconnect",
    },
  ]);
};

const Account = () => {
  const profile = useAccount((state) => state.profile);
  const needsSignIn = useAccount((state) => state.needsSignIn);
  const [busy, setBusy] = useState(false);

  const onConnect = async () => {
    setBusy(true);
    try {
      const result = await connect();
      if (result.kind === "synced") {
        Alert.alert("MyAnimeList connected", describeSummary(result.summary));
      } else if (result.kind === "choose") {
        askListChoice(result.counts);
      }
    } catch (error) {
      Alert.alert("Could not connect MyAnimeList", errorText(error));
    }
    setBusy(false);
  };

  const connectButton = (label: string) => (
    <Button
      busy={busy}
      label={label}
      onPress={() => {
        void onConnect();
      }}
      primary
    />
  );

  return (
    <>
      <View style={styles.account}>
        {profile?.avatar === undefined ? null : <Image source={profile.avatar} style={styles.avatar} />}
        <View style={styles.accountText}>
          <AppText variant="label">MyAnimeList</AppText>
          <AppText variant="caption">{profile?.name ?? "Not connected"}</AppText>
        </View>
        {profile === undefined ? connectButton("Connect") : <Button label="Disconnect" onPress={askDisconnect} />}
      </View>
      {needsSignIn && profile !== undefined ? (
        <>
          <AppText style={styles.error} variant="caption">
            Your sign-in expired. Changes are kept and sent once you reconnect.
          </AppText>
          {connectButton("Reconnect")}
        </>
      ) : null}
    </>
  );
};

const syncNow = async () => {
  try {
    await pull();
  } catch (error) {
    Alert.alert("Sync failed", errorText(error));
  }
};

const SyncStatus = () => {
  // Before the user has chosen a list there is nothing to sync.
  const active = useAccount((state) => state.profile !== undefined && !state.awaitingChoice);
  const needsSignIn = useAccount((state) => state.needsSignIn);
  const syncing = useAccount((state) => state.syncing);
  const lastSyncAt = useAccount((state) => state.lastSyncAt);
  const lastError = useAccount((state) => state.lastError);
  const queue = useAccount((state) => state.queue);
  const now = useNow();

  if (!active) {
    return null;
  }
  const notListed = queue.filter((op) => op.notListed === true);
  const pending = queue.length - notListed.length;
  return (
    <>
      <View style={styles.divider} />
      <View style={styles.row}>
        <View style={styles.accountText}>
          <AppText variant="caption">
            Last synced {describeAgo(lastSyncAt, now)}
            {pending > 0 ? ` · ${plural(pending, "change")} waiting` : ""}
          </AppText>
          {lastError === undefined || needsSignIn ? null : (
            <AppText style={styles.error} variant="caption">
              {lastError}
            </AppText>
          )}
          {notListed.length === 0 ? null : (
            <AppText variant="caption">
              {`MyAnimeList does not have ${someTitles(notListed)} yet. Ikuzo keeps ${notListed.length === 1 ? "it" : "them"} on this phone and tries again every day.`}
            </AppText>
          )}
        </View>
        <Button
          busy={syncing}
          label="Sync now"
          onPress={() => {
            void syncNow();
          }}
        />
      </View>
    </>
  );
};

export const AccountSection = () => (
  <Section title="Account">
    <View style={styles.stack}>
      <AppText variant="caption">
        Connect MyAnimeList and Ikuzo shows and edits that list. Without an account your list stays on this phone.
      </AppText>
      <Account />
      <PendingChoice />
      <SyncStatus />
      <HeldRemovals />
      <HeldDeletes />
    </View>
  </Section>
);
