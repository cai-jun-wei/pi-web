"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { copyText } from "@/lib/clipboard";
import { CheckIcon } from "./SidebarIcons";

/** One copy action for text files, current drafts and converted documents. */
export function FileCopyButton({ readText, onError }: {
  readText: (signal: AbortSignal) => string | Promise<string>;
  onError: (error: unknown) => void;
}) {
  const { t } = useI18n();
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => {
    requestRef.current?.abort();
    clearTimeout(timerRef.current);
  }, []);

  const copy = async () => {
    if (requestRef.current) return;
    const request = new AbortController();
    requestRef.current = request;
    clearTimeout(timerRef.current);
    setCopied(false);
    setCopying(true);
    try {
      await copyText(readText(request.signal));
      if (request.signal.aborted) return;
      setCopied(true);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      if (!request.signal.aborted) onError(error);
    } finally {
      if (!request.signal.aborted) setCopying(false);
      request.abort();
      if (requestRef.current === request) requestRef.current = null;
    }
  };

  const label = copied ? t("files.copied") : t("files.copyAll");
  return (
    <button
      type="button"
      className="file-viewer-icon-button"
      title={label}
      aria-label={label}
      aria-busy={copying}
      disabled={copying}
      onClick={() => void copy()}
      style={copied ? { color: "var(--success)" } : undefined}
    >
      {copied ? <CheckIcon size={14} /> : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="8" y="8" width="12" height="13" rx="2" />
          <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3" />
        </svg>
      )}
    </button>
  );
}
