"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { canOpenFile } from "@/lib/file-open-policy";
import { getFileDraft, isFileDraftDirty } from "@/lib/file-drafts";
import { errorMessage } from "@/lib/errors";
import type { MessageKey } from "@/lib/i18n/types";

const ERROR_KEYS: Record<string, MessageKey> = {
  remote: "sidebar.openInExplorerRemoteOnly",
  "unsupported-platform": "sidebar.openInExplorerUnsupported",
  "file-not-found": "files.openFileMissing",
  "access-denied": "files.openFileAccessDenied",
  "no-associated-application": "files.openFileNoApplication",
  "unsupported-file-type": "files.openFileUnsupportedType",
  "not-a-file": "files.openFileMissing",
  "open-failed": "files.openFileFailed",
};

type OpenAction = "reveal" | "open";

/** One pending guard for both toolbar and binary-notice actions. */
export function useLocalFileActions(filePath: string) {
  const { t } = useI18n();
  const [available, setAvailable] = useState(false);
  const [pending, setPending] = useState<{ path: string; action: OpenAction } | null>(null);
  const [failure, setFailure] = useState<{ path: string; message: string } | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/open-in-explorer", { signal: controller.signal })
      .then(res => res.ok ? res.json() as Promise<{ supported: boolean }> : null)
      .then(result => { if (!controller.signal.aborted) setAvailable(result?.supported === true); })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => () => {
    requestRef.current?.abort();
    requestRef.current = null;
  }, [filePath]);

  const setError = (message: string | null) => setFailure(message ? { path: filePath, message } : null);
  const run = async (action: OpenAction) => {
    if (!available || requestRef.current || (action === "open" && !canOpenFile(filePath))) return;
    // Read at activation time: textarea input updates the draft in place.
    if (action === "open" && isFileDraftDirty(getFileDraft(filePath)) && !window.confirm(t("files.openOnDiskConfirm"))) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setPending({ path: filePath, action });
    setError(null);
    try {
      const response = await fetch(action === "reveal" ? "/api/open-in-explorer" : "/api/open-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "reveal" ? { reveal: filePath } : { path: filePath }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({})) as { error?: string };
        const code = data.error ?? `HTTP ${response.status}`;
        if (!controller.signal.aborted) setError(ERROR_KEYS[code] ? t(ERROR_KEYS[code]) : t("files.openFailed", { error: code }));
      }
    } catch (error) {
      if (!controller.signal.aborted) setError(t("files.openFailed", { error: errorMessage(error) }));
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (!controller.signal.aborted) setPending(null);
    }
  };

  return {
    available,
    canOpen: canOpenFile(filePath),
    pending: pending?.path === filePath ? pending.action : null,
    error: failure?.path === filePath ? failure.message : null,
    setError,
    revealLabel: t("files.openDirectory"),
    reveal: () => run("reveal"),
    open: () => run("open"),
  };
}

export type LocalFileActions = ReturnType<typeof useLocalFileActions>;
