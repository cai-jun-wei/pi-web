import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { BookmarkColorPicker } = await jiti.import("./BookmarkColorPicker.tsx");
const { SidebarMenuSurface, findSidebarMenuShortcut } = await jiti.import("./SidebarMenu.tsx");
const { sessionMenuItems } = await jiti.import("../lib/sidebar-menus.ts");
const { enMessages } = await jiti.import("../lib/i18n/messages/en.ts");
const t = (key, values = {}) => enMessages[key].replace(/\{(\w+)\}/g, (_, name) => values[name]);
const h = React.createElement;

// Exercise the production menu's custom-row support: the palette must not replace
// the menu's body, which would disable B and its other action shortcuts.
test("bookmark choices share the row menu with B and expose their selected color", () => {
  for (const sheet of [false, true]) {
    for (const color of [null, "amber", "orange", "red", "pink", "purple", "blue", "cyan", "green"]) {
      const entries = sessionMenuItems({ context: "group", status: { running: false, awaiting: false, unread: false, selected: false, transient: false, bookmarked: color !== null } }, t, () => {});
      const index = entries.findIndex((item) => item.id === (color ? "unbookmark" : "bookmark"));
      entries.splice(index + 1, 0, { type: "custom", id: "bookmark-colors", content: h(BookmarkColorPicker, { color, t, onSelect: () => {} }) });
      const html = renderToStaticMarkup(h(SidebarMenuSurface, { sheet, ariaLabel: "Session actions", items: entries, cancelLabel: "Cancel", onActivate: () => {}, onClose: () => {} }));
      assert.match(html, /role="group" aria-label="Bookmark color"/);
      assert.equal((html.match(/role="menuitemradio"/g) ?? []).length, 8);
      assert.equal((html.match(/aria-checked="true"/g) ?? []).length, color ? 1 : 0);
      for (const name of ["Yellow", "Orange", "Red", "Pink", "Purple", "Blue", "Cyan", "Green"]) assert.ok(html.includes(`aria-label="${name} bookmark"`));
      assert.equal(findSidebarMenuShortcut(entries, "B").id, color ? "unbookmark" : "bookmark");
      assert.match(html, /aria-label="Rename"|class="sidebar-menu-label">Rename/);
    }
  }
});
