"use client";

import { Fragment, useId, useLayoutEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useFoldInPlace } from "@/hooks/useFoldInPlace";
import type { Translate } from "@/lib/i18n/types";
import { formatTurnDuration } from "@/lib/turn-duration";
import type { CacheMissSummary } from "@/lib/transcript-notices";
import { cacheMissSummaryText, TRANSCRIPT_NOTICE_WARNING_COLOR } from "./TranscriptNotices";

/** Consecutive tool calls and thinking share one disclosure; prose stays outside. */
export function ProcessDetailsGroup({ messageCount, toolCallCount, durationMs, cost, turnCost, cacheMisses, defaultExpanded = false, reveal = false, children, t }: {
  messageCount: number;
  toolCallCount: number;
  durationMs?: number;
  cost?: number;
  turnCost?: number;
  defaultExpanded?: boolean;
  cacheMisses?: CacheMissSummary;
  reveal?: boolean;
  children: ReactNode;
  t: Translate;
}) {
  const [manual, setExpanded] = useState<boolean>();
  const expanded = manual ?? defaultExpanded;
  const contentId = useId();
  const open = expanded || reveal;
  const { ref: headerRef, holdPlace } = useFoldInPlace<HTMLDivElement>(open);
  useLayoutEffect(() => {
    if (reveal) setExpanded(true);
  }, [reveal]);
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
        style={open ? { position: "sticky", top: "calc(var(--spacing) * -4)", zIndex: 3, background: "var(--bg)" } : undefined}
      >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        aria-label={`${t("chat.processDetails")} · ${summary}`}
        onClick={() => {
          if (expanded) holdPlace();
          setExpanded(!expanded);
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
        title={open ? t("chat.collapseProcess") : `${t("chat.expandProcess")}${turnCost === undefined ? "" : ` · $${turnCost.toFixed(4)}`}`}
      >
        <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, transform: open ? "rotate(90deg)" : "none" }}>
          <polyline points="4 2.5 7.5 6 4 9.5" />
        </svg>
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          <bdi>{summary}</bdi>
        </span>
      </button>
      </div>
      <div id={contentId} hidden={!open} style={open ? {
        marginTop: 3,
        "--stuck-top": "calc(24px - var(--spacing) * 4)",
        "--card-stuck-top": "calc(24px - var(--spacing) * 4)",
      } as CSSProperties : undefined}>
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
