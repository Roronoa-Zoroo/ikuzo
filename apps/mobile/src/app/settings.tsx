import { SOURCE_LABELS, SOURCES } from "@ikuzo/anime/types";
import * as Clipboard from "expo-clipboard";
import Constants from "expo-constants";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, ScrollView, StyleSheet, Switch, View } from "react-native";

import { AccountSection } from "@/components/account-section";
import { Button } from "@/components/button";
import { ChipRow } from "@/components/chips";
import type { ChipOption } from "@/components/chips";
import { Header } from "@/components/header";
import { MaterialIcon } from "@/components/material-icon";
import type { IconName } from "@/components/material-icon";
import { Section } from "@/components/section";
import { AppText } from "@/components/text";
import { showToast } from "@/components/toast";
import { Touchable } from "@/components/touchable";
import { useAccount } from "@/lib/account";
import { createBackup, parseBackup, previewRestore, restoreBackup, undoableRestoreAt, undoRestore } from "@/lib/backup";
import type { ParsedBackup, RestoreMode, RestorePreview } from "@/lib/backup";
import { pickBackupFile, shareBackupFile } from "@/lib/backup-file";
import { openLink } from "@/lib/links";
import { allowOnTimeReminders, canRemindOnTime } from "@/lib/notifications";
import { anidb } from "@/lib/sources";
import { library, useSettings } from "@/lib/store";
import type { TitleLanguage } from "@/lib/store";
import { colors, spacing } from "@/lib/theme";

const LANGUAGES: ChipOption<TitleLanguage>[] = [
  { label: "Romaji", value: "romaji" },
  { label: "English", value: "english" },
];

const styles = StyleSheet.create({
  /** Text with a button below it. */
  above: { marginBottom: spacing.md },
  /** As wide as the card, so the whole line can be tapped. */
  action: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.md,
    height: 48,
    marginHorizontal: -spacing.lg,
    paddingHorizontal: spacing.lg,
  },
  /** A setting chosen with chips: its label, then the chips. */
  choice: { gap: spacing.sm },
  content: { gap: spacing.md, paddingVertical: spacing.md },
  row: { alignItems: "center", flexDirection: "row", gap: spacing.md, justifyContent: "space-between" },
  rowText: { flex: 1, gap: 2 },
  screen: { backgroundColor: colors.background, flex: 1 },
  /** Space between the settings inside a card. */
  stack: { gap: spacing.md },
});

const Row = ({ label, detail, children }: { label: string; detail?: string; children?: React.ReactNode }) => (
  <View style={styles.row}>
    <View style={styles.rowText}>
      <AppText variant="label">{label}</AppText>
      {detail === undefined ? null : <AppText variant="caption">{detail}</AppText>}
    </View>
    {children}
  </View>
);

/** Something to do, as a line of the card it belongs to. */
const ActionRow = ({
  icon,
  label,
  onPress,
  tone = "default",
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  tone?: "default" | "danger";
}) => {
  const color = tone === "danger" ? colors.dangerText : colors.text;
  return (
    <Touchable accessibilityRole="button" onPress={onPress} style={styles.action}>
      <MaterialIcon color={tone === "danger" ? color : colors.textMuted} name={icon} size={20} />
      <AppText color={color} variant="label">
        {label}
      </AppText>
    </Touchable>
  );
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const exportBackup = async () => {
  try {
    await shareBackupFile(JSON.stringify(createBackup()));
  } catch (error) {
    Alert.alert("Export failed", errorText(error));
  }
};

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Puts the library back and says how it went. */
const runUndoRestore = async () => {
  try {
    showToast((await undoRestore()) ? "Restore undone" : "Nothing to undo");
  } catch (error) {
    Alert.alert("Undo failed", errorText(error));
  }
};

const runRestore = async (backup: ParsedBackup, mode: RestoreMode) => {
  try {
    await restoreBackup(backup, mode);
    showToast("Backup restored", {
      label: "Undo",
      onPress: () => {
        void runUndoRestore();
      },
    });
  } catch (error) {
    Alert.alert("Restore failed", `${errorText(error)}\n\nYour list was not changed.`);
  }
};

/** What a restore will do, in plain words, before anything changes. */
const describeRestore = (backup: ParsedBackup, preview: RestorePreview): string =>
  [
    `The backup has ${plural(preview.shows, "show")}${
      backup.exportedAt === undefined ? "" : ` (saved ${new Date(backup.exportedAt).toLocaleDateString()})`
    }.`,
    `"Add & update" adds ${plural(preview.added, "show")} and updates ${preview.changed} with newer copies from the backup.${
      preview.newerHere > 0 ? ` ${plural(preview.newerHere, "show")} you changed since then stay as they are.` : ""
    }`,
    preview.onlyHere > 0 || preview.newerHere > 0
      ? `"Replace" makes your list exactly like the backup${
          preview.onlyHere > 0 ? `, removing ${plural(preview.onlyHere, "show")} that are not in it` : ""
        }.`
      : undefined,
    "You can undo the restore for a day.",
  ]
    .filter(Boolean)
    .join("\n\n");

/**
 * Restores after showing exactly what will change. "Add & update" never removes anything or
 * overwrites newer changes; "Replace" asks again when shows (and their notes) would be removed.
 */
const confirmRestore = (text: string) => {
  const backup = parseBackup(text);
  if (backup === undefined) {
    Alert.alert("Not an Ikuzo backup", "Pick a backup file exported from Ikuzo, or copy the text of one.");
    return;
  }
  const preview = previewRestore(backup);
  const confirmReplace = () => {
    if (preview.onlyHere === 0) {
      void runRestore(backup, "replace");
      return;
    }
    Alert.alert(
      `Remove ${plural(preview.onlyHere, "show")}?`,
      "They are not in the backup. Notes are kept. You can undo this for a day.",
      [
        { style: "cancel", text: "Cancel" },
        {
          onPress: () => {
            void runRestore(backup, "replace");
          },
          style: "destructive",
          text: "Replace",
        },
      ]
    );
  };
  Alert.alert("Restore backup?", describeRestore(backup, preview), [
    { style: "cancel", text: "Cancel" },
    { onPress: confirmReplace, style: "destructive", text: "Replace" },
    {
      onPress: () => {
        void runRestore(backup, "merge");
      },
      text: "Add & update",
    },
  ]);
};

const restoreFromFile = async () => {
  try {
    const text = await pickBackupFile();
    if (text !== undefined) {
      confirmRestore(text);
    }
  } catch (error) {
    Alert.alert("Could not open the file", errorText(error));
  }
};

const restoreFromClipboard = async () => {
  confirmRestore(await Clipboard.getStringAsync());
};

const UndoRestoreButton = () => {
  const [restoredAt, setRestoredAt] = useState<number | undefined>();
  useEffect(() => {
    const check = async () => {
      setRestoredAt(await undoableRestoreAt());
    };
    void check();
  }, []);
  if (restoredAt === undefined) {
    return null;
  }
  const when = new Date(restoredAt).toLocaleString();
  const runUndo = async () => {
    await runUndoRestore();
    setRestoredAt(await undoableRestoreAt());
  };
  return (
    <ActionRow
      icon="undo"
      label="Undo last restore"
      onPress={() => {
        Alert.alert(
          "Undo last restore?",
          `Your list goes back to exactly how it was before ${when} (the last restore or switch to your account's list). Changes made since then are lost.`,
          [
            { style: "cancel", text: "Cancel" },
            {
              onPress: () => {
                void runUndo();
              },
              style: "destructive",
              text: "Undo restore",
            },
          ]
        );
      }}
    />
  );
};

/**
 * With an account connected the list belongs to it, so restoring a phone backup (or undoing a
 * list replacement) is only offered without one: otherwise the next sync would undo it.
 */
const BackupSection = () => {
  const connected = useAccount((state) => state.profile !== undefined);
  return (
    <Section title="Backup">
      <AppText variant="caption">
        {connected
          ? "Your list lives on MyAnimeList. Backups keep your notes, bookmarks and favourites too. To restore a list from a backup, disconnect your account first."
          : "Your list lives only on this phone. Export it now and then, or before switching phones. Backups also keep your notes, bookmarks and favourites."}
      </AppText>
      <ActionRow
        icon="share-social-outline"
        label="Export backup file"
        onPress={() => {
          void exportBackup();
        }}
      />
      {connected ? null : (
        <>
          <ActionRow
            icon="restore"
            label="Restore from file"
            onPress={() => {
              void restoreFromFile();
            }}
            tone="danger"
          />
          <ActionRow
            icon="paste"
            label="Restore from clipboard"
            onPress={() => {
              void restoreFromClipboard();
            }}
            tone="danger"
          />
          <UndoRestoreButton />
        </>
      )}
    </Section>
  );
};

/** Only there while Android may deliver reminders late. */
const RemindersSection = () => {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const check = async () => {
      setLate(!(await canRemindOnTime()));
    };
    void check();
  }, []);
  if (!late) {
    return null;
  }
  const allow = async () => {
    setLate(!(await allowOnTimeReminders()));
  };
  return (
    <Section title="Reminders">
      <AppText style={styles.above} variant="caption">
        Android may deliver episode reminders late. Turn on &quot;Alarms &amp; reminders&quot; for Ikuzo to get them the
        moment an episode airs.
      </AppText>
      <Button
        label="Get reminders on time"
        onPress={() => {
          void allow();
        }}
      />
    </Section>
  );
};

const SettingsScreen = () => {
  const settings = useSettings();
  const { setSettings } = library;

  return (
    <View style={styles.screen}>
      <Header
        leading={{
          icon: "arrow-back",
          label: "Back",
          onPress: () => {
            router.back();
          },
        }}
        title="Settings"
      />
      <ScrollView contentContainerStyle={styles.content}>
        <AccountSection />

        <Section title="Data">
          <View style={styles.stack}>
            <View style={styles.choice}>
              <Row detail="Used for Discover, Search, Seasonal and Calendar" label="Browse with" />
              <ChipRow
                flush
                onToggle={(source) => {
                  setSettings({ source });
                }}
                options={SOURCES.map((source) => ({ label: SOURCE_LABELS[source], value: source }))}
                selected={[settings.source]}
              />
            </View>
            <Row
              detail={
                anidb === undefined
                  ? "Episode lists come from MyAnimeList"
                  : "Episode lists come from AniDB, or MyAnimeList when AniDB has none"
              }
              label="Episodes"
            />
          </View>
        </Section>

        <Section title="Display">
          <View style={styles.stack}>
            <View style={styles.choice}>
              <Row label="Titles" />
              <ChipRow
                flush
                onToggle={(titleLanguage) => {
                  setSettings({ titleLanguage });
                }}
                options={LANGUAGES}
                selected={[settings.titleLanguage]}
              />
            </View>
            <Row detail="Only show shows that already started in Calendar → My shows" label="Hide not-yet-aired">
              <Switch
                onValueChange={(calendarHideUpcoming) => {
                  setSettings({ calendarHideUpcoming });
                }}
                thumbColor={colors.text}
                trackColor={{ false: colors.border, true: colors.accent }}
                value={settings.calendarHideUpcoming}
              />
            </Row>
          </View>
        </Section>

        <RemindersSection />

        <BackupSection />

        <Section title="About">
          <AppText variant="caption">
            Ikuzo {Constants.expoConfig?.version ?? ""} is free, open source and has no ads or tracking. Anime data
            comes from AniList, MyAnimeList (its official API, with Jikan for characters, reviews and songs) and AniDB.
            Ikuzo is not affiliated with any of them.
          </AppText>
          <ActionRow
            icon="logo-github"
            label="Source code on GitHub"
            onPress={() => {
              void openLink("https://github.com/Roronoa-Zoroo/ikuzo");
            }}
          />
          <ActionRow
            icon="open-outline"
            label="Jikan API"
            onPress={() => {
              void openLink("https://jikan.moe");
            }}
          />
        </Section>
      </ScrollView>
    </View>
  );
};

export default SettingsScreen;
