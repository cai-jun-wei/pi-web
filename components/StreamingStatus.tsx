"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { selectStreamingMessage, useStreamingSelector } from "@/hooks/useStreamingSelector";
import type { StreamingStore } from "@/lib/streaming-message";
import type { AssistantMessage } from "@/lib/types";
import { estimateUpdatedTokens, getTokenEstimateText, type TokenEstimateCacheEntry } from "@/lib/stream-token-estimate";
import { streamRateKey, streamRateStart, streamTokensPerSecond, type StreamRateStart } from "@/lib/stream-token-rate";

/** A stable status row above the composer, separate from transcript layout. */
export function StreamingMetrics({ estimatedTokens = 0, tps = null }: { estimatedTokens?: number; tps?: number | null }) {
  const { t } = useI18n();
  return (
    <div data-streaming-metrics style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 20, fontSize: 11, lineHeight: 1.5, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
      <span>{t("chat.generating")}</span>
      {estimatedTokens > 0 && (
        <span title={t("i18n.estimatedTokens")} style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span data-stream-token-count>{estimatedTokens}</span>
          {tps !== null && (
            <span data-stream-token-rate style={{ minWidth: "calc(8ch + 1px)", textAlign: "right" }}>{tps.toFixed(1)} t/s</span>
          )}
        </span>
      )}
    </div>
  );
}

function StreamingMessageStatus({ message }: { message: AssistantMessage }) {
  const cacheRef = useRef(new Map<number, TokenEstimateCacheEntry>());
  const estimatedTokens = useMemo(() => {
    const nextCache = new Map<number, TokenEstimateCacheEntry>();
    let total = 0;
    message.content.forEach((block, index) => {
      const text = getTokenEstimateText(block);
      if (text === null) return;
      const tokens = estimateUpdatedTokens(cacheRef.current.get(index), text);
      nextCache.set(index, { text, tokens });
      total += tokens;
    });
    cacheRef.current = nextCache;
    return total;
  }, [message.content]);
  const tokensRef = useRef(estimatedTokens);
  tokensRef.current = estimatedTokens;
  const startRef = useRef<StreamRateStart | null>(null);
  const [tps, setTps] = useState<number | null>(null);
  const rateKey = streamRateKey(message);
  useEffect(() => {
    const tick = () => {
      const tokens = tokensRef.current;
      if (tokens === 0) return;
      const now = Date.now();
      startRef.current ??= streamRateStart(rateKey, tokens, now);
      const rate = streamTokensPerSecond(startRef.current, tokens, now);
      if (rate !== null) setTps(rate);
    };
    tick();
    const timer = setInterval(tick, 300);
    return () => clearInterval(timer);
  }, [rateKey]);
  return <StreamingMetrics estimatedTokens={Math.round(estimatedTokens)} tps={tps} />;
}

export function StreamingStatus({ store }: { store: StreamingStore }) {
  const message = useStreamingSelector(store, selectStreamingMessage);
  return message ? <StreamingMessageStatus key={streamRateKey(message)} message={message} /> : null;
}
