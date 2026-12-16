"use client";

import { BOOKMARK_COLORS, bookmarkLabel, type BookmarkColor } from "@/lib/bookmark-colors";
import type { Translate } from "@/lib/i18n/types";
import { BookmarkIcon, CheckIcon } from "./SidebarIcons";

/** Inline choices inside SidebarMenu; Up/Down use its item navigation, Left/Right stay in the palette. */
export function BookmarkColorPicker({ color, t, onSelect }: {
  color: BookmarkColor | null;
  t: Translate;
  onSelect: (color: BookmarkColor) => void;
}) {
  return (
    <div className="sidebar-bookmark-colors" role="group" aria-label={t("sidebar.bookmarkColors")}>
      {BOOKMARK_COLORS.map((choice, index) => (
        <button
          key={choice}
          type="button"
          role="menuitemradio"
          aria-checked={color === choice}
          aria-label={bookmarkLabel(t, choice)}
          title={bookmarkLabel(t, choice)}
          tabIndex={-1}
          data-sidebar-menu-item=""
          className={`sidebar-bookmark-color${color === choice ? " is-selected" : ""}`}
          onClick={() => onSelect(choice)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229 || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
            event.preventDefault();
            event.stopPropagation();
            const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button");
            const next = (index + (event.key === "ArrowRight" ? 1 : -1) + BOOKMARK_COLORS.length) % BOOKMARK_COLORS.length;
            buttons?.[next]?.focus();
          }}
        >
          <BookmarkIcon filled size={14} className={`bookmark-color-${choice}`} />
          {color === choice && <CheckIcon size={8} className="sidebar-bookmark-check" />}
        </button>
      ))}
    </div>
  );
}
