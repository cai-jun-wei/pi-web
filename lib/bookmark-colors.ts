import type { Translate } from "./i18n/types";

/** Stable bookmark identities; the CSS uses a vivid categorical palette. */
export const BOOKMARK_COLORS = ["amber", "orange", "red", "pink", "purple", "blue", "cyan", "green"] as const;
export type BookmarkColor = typeof BOOKMARK_COLORS[number];
export type BookmarkColorCounts = Partial<Record<BookmarkColor, number>>;

export function isBookmarkColor(value: unknown): value is BookmarkColor {
  return typeof value === "string" && BOOKMARK_COLORS.some((color) => color === value);
}

/** Older bookmarks default to yellow; the retired gray choice now uses orange. */
export function bookmarkColorOf(value: unknown): BookmarkColor {
  if (value === "gray") return "orange";
  return isBookmarkColor(value) ? value : "amber";
}

export function bookmarkColorName(t: Translate, color: BookmarkColor): string {
  return t(`sidebar.bookmarkColor.${color}`);
}

export function bookmarkLabel(t: Translate, color: BookmarkColor): string {
  return t("sidebar.coloredBookmark", { color: bookmarkColorName(t, color) });
}
