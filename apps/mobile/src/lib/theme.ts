import { Platform } from "react-native";

/**
 * Google Sans, embedded by the expo-font config plugin. Android registers one
 * family with all weights; iOS uses the font's own family name. Web falls back
 * to the system font.
 */
export const fontFamily = Platform.select({ android: "GoogleSans", default: undefined, ios: "Google Sans" });

/** Dark navy palette: easy on the eyes for late-night episode tracking. */
export const colors = {
  /** Highlights: icons, bars, text on dark surfaces. Too light to put white text on, see primary. */
  accent: "#42a5f5",
  accentMuted: "#173b5e",
  /** custom_background */
  background: "#111a29",
  border: "#243149",
  /** card_background */
  card: "#172233",
  cardPressed: "#1e2b40",
  danger: "#ef5350",
  /** Buttons that remove something: a hint of red behind readable red text. */
  dangerMuted: "rgba(239, 83, 80, 0.16)",
  dangerText: "#ff9a97",
  overlay: "rgba(5, 9, 18, 0.72)",
  /** Filled buttons, dark enough for white text (textStrong). */
  primary: "#1976d2",
  ripple: "rgba(238, 242, 251, 0.12)",
  success: "#4caf7d",
  surface: "#141f31",
  /** textColor_light_mode (88% white) */
  text: "rgba(255, 255, 255, 0.88)",
  textMuted: "#9aa6bf",
  textStrong: "#ffffff",
  textSubtle: "#8491ae",
  /** The light confirmation bar at the bottom, and its button. */
  toast: "#e2e3e5",
  toastAction: "#0d5aa7",
  /** Buttons that are not the main thing to do. */
  tonal: "#22344f",
  warning: "#f5a524",
} as const;

export const spacing = {
  lg: 16,
  md: 12,
  sm: 8,
  xl: 24,
  xs: 4,
} as const;

export const radius = {
  lg: 16,
  md: 12,
  pill: 999,
  sm: 8,
} as const;

export const fontSize = {
  lg: 18,
  md: 15,
  sm: 13,
  title: 22,
  xl: 20,
  xs: 11,
} as const;

/**
 * For every text style. Google Sans has room for tall scripts above and below its letters, and Android
 * adds all of it around a text by default: one line then takes the space of two.
 */
export const TEXT_BASE = { fontFamily, includeFontPadding: false } as const;
