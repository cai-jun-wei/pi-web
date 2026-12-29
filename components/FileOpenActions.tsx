"use client";

import { useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { useIsMobile } from "@/hooks/useIsMobile";
import type { LocalFileActions } from "@/hooks/useLocalFileActions";
import { FolderOpenIcon, MoreIcon } from "./SidebarIcons";
import { SidebarMenu, type SidebarMenuAnchor, type SidebarMenuItem } from "./SidebarMenu";

function OpenFileIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 3h6v6M10 14 21 3" />
      <path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" />
    </svg>
  );
}

/** The same native actions in every file format, folded on narrow toolbars. */
export function FileOpenActions({ actions }: { actions: LocalFileActions }) {
  const { t } = useI18n();
  const mobile = useIsMobile();
  const [anchor, setAnchor] = useState<SidebarMenuAnchor | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  if (!actions.available) return null;
  const items: SidebarMenuItem[] = [{
    type: "item", id: "reveal", label: actions.revealLabel, icon: <FolderOpenIcon size={14} />,
    disabled: actions.pending !== null, onSelect: () => { void actions.reveal(); },
  }];
  if (actions.canOpen) items.push({
    type: "item", id: "open", label: t("files.openFile"), icon: <OpenFileIcon />,
    disabled: actions.pending !== null, onSelect: () => { void actions.open(); },
  });
  return (
    <span className="file-open-actions">
      <span className="file-open-direct">
        <button type="button" className="file-viewer-icon-button" onClick={() => void actions.reveal()} disabled={actions.pending !== null} aria-busy={actions.pending === "reveal"} title={actions.revealLabel} aria-label={actions.revealLabel}>
          <FolderOpenIcon size={14} />
        </button>
        {actions.canOpen && (
          <button type="button" className="file-viewer-icon-button" onClick={() => void actions.open()} disabled={actions.pending !== null} aria-busy={actions.pending === "open"} title={t("files.openFile")} aria-label={t("files.openFile")}>
            <OpenFileIcon />
          </button>
        )}
      </span>
      <button ref={buttonRef} type="button" className="file-viewer-icon-button file-open-more" disabled={actions.pending !== null} aria-busy={actions.pending !== null} title={t("files.more")} aria-label={t("files.more")} aria-haspopup="menu" aria-expanded={anchor !== null} onClick={() => {
        const rect = buttonRef.current?.getBoundingClientRect();
        if (rect) setAnchor({ kind: "rect", rect, align: "end" });
      }}>
        <MoreIcon size={14} />
      </button>
      <SidebarMenu open={anchor !== null} anchor={anchor} sheet={mobile} ariaLabel={t("files.more")} title={t("files.more")} items={items} cancelLabel={t("i18n.cancel")} onClose={() => setAnchor(null)} returnFocusTo={buttonRef.current} />
    </span>
  );
}

export function FileActionNotice({ message, onDismiss }: { message: string | null; onDismiss: () => void }) {
  const { t } = useI18n();
  if (!message) return null;
  return (
    <div className="file-editor-notice" role="alert">
      <span>{message}</span>
      <button type="button" className="file-viewer-mode-button" onClick={onDismiss}>{t("i18n.close")}</button>
    </div>
  );
}
