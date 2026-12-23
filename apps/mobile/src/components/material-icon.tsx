import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";

type MaterialName = keyof typeof MaterialCommunityIcons.glyphMap;

/**
 * The app's icons, named by what they mean and drawn as Material Design icons
 * (the icon language of anYme's Material UI). A name missing here is a type
 * error, so every icon comes from this one font.
 */
const MATERIAL = {
  add: "plus",
  "add-circle-outline": "plus",
  "albums-outline": "bookshelf",
  "arrow-back": "arrow-left",
  "arrow-forward": "arrow-right",
  bookmark: "bookmark-multiple",
  "bookmark-outline": "bookmark-multiple-outline",
  "calendar-outline": "calendar-month",
  "chevron-back": "chevron-left",
  "chevron-forward": "chevron-right",
  close: "close",
  "cloud-offline-outline": "cloud-off-outline",
  "copy-outline": "content-copy",
  "create-outline": "pencil",
  filter: "sort-variant",
  heart: "heart",
  "heart-outline": "heart-outline",
  "logo-github": "github",
  "logo-reddit": "reddit",
  "logo-youtube": "youtube",
  menu: "menu",
  "moon-outline": "weather-night",
  notifications: "bell-ring",
  "notifications-outline": "bell-outline",
  "musical-notes": "music",
  "open-outline": "open-in-new",
  options: "tune-variant",
  paste: "clipboard-arrow-down-outline",
  restore: "backup-restore",
  undo: "undo",
  "options-outline": "tune",
  "play-outline": "play-outline",
  "pricetags-outline": "tag-multiple",
  "radio-button-off": "radiobox-blank",
  "radio-button-on": "radiobox-marked",
  refresh: "refresh",
  remove: "minus",
  search: "magnify",
  "settings-outline": "cog",
  "share-social-outline": "share-variant",
  shuffle: "shuffle-variant",
  "swap-horizontal": "swap-horizontal",
  text: "format-size",
  "thumbs-up-outline": "thumb-up-outline",
  "today-outline": "calendar-today",
  trash: "delete",
  "trash-outline": "delete",
} satisfies Record<string, MaterialName>;

export type IconName = keyof typeof MATERIAL;

/** Icons draw nothing until their font has loaded; the root layout loads it behind the splash. */
export const loadIconFont = async () => {
  await MaterialCommunityIcons.loadFont();
};

interface MaterialIconProps {
  name: IconName;
  size: number;
  color: string;
  style?: React.ComponentProps<typeof MaterialCommunityIcons>["style"];
}

export const MaterialIcon = ({ name, size, color, style }: MaterialIconProps) => (
  <MaterialCommunityIcons color={color} name={MATERIAL[name]} size={size} style={style} />
);
