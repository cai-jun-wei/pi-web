"use client";

import { Fragment, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Translate } from "@/lib/i18n/types";
import { formatTurnDuration } from "@/lib/turn-duration";
import type { CacheMissSummary } from "@/lib/transcript-notices";
import { cacheMissSummaryText, TRANSCRIPT_NOTICE_WARNING_COLOR } from "./TranscriptNotices";

/** Consecutive tool calls and thinking share one disclosure; prose stays outside. */
export function ProcessDetailsGroup({ messageCount, toolCallCount, durationMs, cost, cacheMisses, reveal = false, children, t }: {
  messageCount: number;
  toolCallCount: number;
  durationMs?: number;
  cost?: number;
  cacheMisses?: CacheMissSummary;
  reveal?: boolean;
  children: ReactNode;
  t: Translate;
}) {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  const headerRef = useRef<HTMLDivElement>(null);
  const foldFromTopRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    const fromTop = foldFromTopRef.current;
    foldFromTopRef.current = null;
    const header = headerRef.current;
    if (fromTop === null || !header) return;
    const container = scrollParent(header);
    if (container) container.scrollTop += header.getBoundingClientRect().top - fromTop;
  }, [expanded]);
  useLayoutEffect(() => {
    if (reveal) setExpanded(true);
  }, [reveal]);
  const open = expanded || reveal;
  const summary = toolCallCount > 0
    ? `${toolCallCount} ${t(toolCallCount === 1 ? "chat.toolCall" : "chat.toolCalls")}`
    : t("i18n.thinking");
  const parts = [`${messageCount} ${t(messageCount === 1 ? "chat.message" : "chat.messages")}`];
  if (durationMs !== undefined) parts.push(t("chat.turnDuration", { time: formatTurnDuration(durationMs) }));
  if (cost !== undefined) parts.push(`$${cost.toFixed(4)}`);
  const cacheMissText = cacheMisses ? cacheMissSummaryText(t, cacheMisses) : undefined;

  return (
    <div data-process-details style={{ marginBottom: open ? 2 : 0 }}>
      <div
        ref={headerRef}
        data-process-header=""
        style={open ? { position: "sticky", top: "calc(var(--spacing) * -4)", zIndex: 2, background: "var(--bg)" } : undefined}
      >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        aria-label={`${t("chat.processDetails")} · ${summary}`}
        onClick={() => {
          if (expanded && headerRef.current) foldFromTopRef.current = headerRef.current.getBoundingClientRect().top;
          setExpanded((value) => !value);
        }}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 4,
          width: "auto",
          maxWidth: "100%",
          minHeight: open ? 24 : 16,
          padding: open ? "2px 0" : "0",
          border: "none",
          background: "transparent",
          color: "var(--text-muted)",
          cursor: "pointer",
          fontSize: 11,
          lineHeight: "16px",
          textAlign: "left",
        }}
        title={t(open ? "chat.collapseProcess" : "chat.expandProcess")}
      >
        <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, transform: open ? "rotate(90deg)" : "none" }}>
          <polyline points="4 2.5 7.5 6 4 9.5" />
        </svg>
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          <bdi>{summary}</bdi>
        </span>
      </button>
      </div>
      <div id={contentId} hidden={!open} style={open ? { marginTop: 3 } : undefined}>
        {open && (
          <>
            <div style={{ marginBottom: 3, color: "var(--text-muted)", fontSize: 11 }}>
              {parts.map((part, index) => <Fragment key={index}>{index > 0 && " · "}<bdi>{part}</bdi></Fragment>)}
              {cacheMissText && <span style={{ color: TRANSCRIPT_NOTICE_WARNING_COLOR }}>{` · ${cacheMissText}`}</span>}
            </div>
            {children}
          </>
        )}
      </div>
    </div>
  );
}

function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === "auto" || overflowY === "scroll") return parent;
  }
  return null;
}
