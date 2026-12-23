import type { AnimeDetail } from "@ikuzo/anime/types";
import { useRef, useState } from "react";
import type { ComponentRef } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import type { StyleProp, TextInputProps, ViewStyle } from "react-native";

import { MaterialIcon } from "@/components/material-icon";
import { Section } from "@/components/section";
import { AppText } from "@/components/text";
import { Touchable } from "@/components/touchable";
import { deleteNoteWithUndo } from "@/lib/episodes";
import { library, useNotes } from "@/lib/store";
import type { LibraryEntry } from "@/lib/store";
import { colors, fontSize, radius, spacing, fontFamily } from "@/lib/theme";

const styles = StyleSheet.create({
  episode: { flexGrow: 1, textAlign: "center", width: 64 },
  form: { flexDirection: "row", gap: spacing.sm },
  input: {
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    color: colors.text,
    fontFamily,
    fontSize: fontSize.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  noteHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", marginBottom: spacing.sm },
  save: {
    alignItems: "center",
    backgroundColor: colors.primary,
    borderRadius: radius.sm,
    marginTop: spacing.md,
    paddingVertical: spacing.md,
  },
  tab: { gap: spacing.md, paddingVertical: spacing.md },
  text: { flexGrow: 1, minHeight: 80, textAlignVertical: "top" },
  textField: { flex: 1 },
});

/**
 * A text field that only takes touches while you type in it. Android's text field claims a finger as
 * soon as it lands, so a swipe to the next tab could not start on it.
 */
const Field = ({ style, wrapper, ...props }: TextInputProps & { wrapper?: StyleProp<ViewStyle> }) => {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [typing, setTyping] = useState(false);
  return (
    <Pressable
      accessible={false}
      onPress={() => {
        input.current?.focus();
      }}
      // On the view around it: Android ignores pointerEvents on the text field itself.
      pointerEvents={typing ? "auto" : "box-only"}
      style={wrapper}
    >
      <TextInput
        {...props}
        onBlur={() => {
          setTyping(false);
        }}
        onFocus={() => {
          setTyping(true);
        }}
        ref={input}
        style={[styles.input, style]}
      />
    </Pressable>
  );
};

/** Personal notes, optionally tied to an episode. */
export const NotesTab = ({ anime, entry }: { anime: AnimeDetail; entry: LibraryEntry | undefined }) => {
  const notes = useNotes(anime);
  const [text, setText] = useState("");
  const [episode, setEpisode] = useState(entry === undefined ? "" : String(entry.progress));

  const submit = () => {
    const trimmed = text.trim();
    if (trimmed === "") {
      return;
    }
    const number = Number(episode);
    library.addNote(anime, trimmed, episode === "" || Number.isNaN(number) ? undefined : number);
    setText("");
  };

  return (
    <View style={styles.tab}>
      <Section title="New note">
        <View style={styles.form}>
          <Field
            accessibilityLabel="Episode number"
            inputMode="numeric"
            onChangeText={(value) => {
              setEpisode(value.replaceAll(/\D/gu, ""));
            }}
            placeholder="Ep"
            placeholderTextColor={colors.textSubtle}
            style={styles.episode}
            value={episode}
          />
          <Field
            accessibilityLabel="Note"
            multiline
            onChangeText={setText}
            placeholder="What did you think of this episode?"
            placeholderTextColor={colors.textSubtle}
            style={styles.text}
            wrapper={styles.textField}
            value={text}
          />
        </View>
        <Touchable accessibilityRole="button" onPress={submit} style={styles.save}>
          <AppText color={colors.textStrong} variant="label">
            Save note
          </AppText>
        </Touchable>
      </Section>

      {notes.map((note) => (
        <Section key={note.id}>
          <View style={styles.noteHeader}>
            <AppText variant="caption">
              {note.episode === undefined ? "General" : `Episode ${note.episode}`} ·{" "}
              {new Date(note.createdAt).toLocaleDateString()}
            </AppText>
            <Touchable
              accessibilityLabel="Delete note"
              hitSlop={15}
              onPress={() => {
                deleteNoteWithUndo(note.id);
              }}
            >
              <MaterialIcon color={colors.textMuted} name="trash-outline" size={18} />
            </Touchable>
          </View>
          <AppText>{note.text}</AppText>
        </Section>
      ))}
    </View>
  );
};
