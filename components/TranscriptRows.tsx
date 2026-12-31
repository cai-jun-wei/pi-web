"use client";

import { Fragment, memo, useLayoutEffect, useMemo, useState, type ReactNode, type RefObject } from "react";
import { EntryLabelMark } from "@/components/EntryLabel";
import { getModelDisplayName, haveSameRelevantToolEntries, MessageView, type OpenSubagent } from "@/components/MessageView";
import { ProcessDetailsGroup } from "./ProcessDetailsGroup";
import { TranscriptNoticeLines } from "@/components/TranscriptNotices";
import { useI18n } from "@/hooks/useI18n";
import type { FileLinkTarget } from "@/lib/file-links";
import {
  countToolCallBlocks, getAssistantErrorMessage, getAssistantModelChanges, getDisplayableAssistantBlocks,
  hasAssistantAnswer, hasTurnRef, isAssistantAborted, isAssistantTextBlock, isAssistantTruncated,
  isHiddenMessage, sumCost,
} from "@/lib/message-display";
import { TRANSCRIPT_STEPS_CLASS } from "@/lib/chat-lazy-load";
import { SIDE_BOUNDARY_MESSAGE_TYPE } from "@/lib/session-family";
import type { ToolClocks } from "@/lib/tool-clock";
import { getTranscriptNotices, summarizeCacheMisses } from "@/lib/transcript-notices";
import { createTranscriptKeys, transcriptPieces, transcriptTurns, type TranscriptKeys } from "@/lib/transcript-segments";
import { getTurnDurationMs } from "@/lib/turn-duration";
import { getFinalAnswerViews, keepWrittenFiles, type FinalAnswerViews } from "@/lib/turn-views";
import { extractTurnWrittenFiles, type WrittenFile } from "@/lib/turn-written-files";
import type { AgentMessage, AssistantContentBlock, AssistantMessage, ToolResultMessage, UserMessage } from "@/lib/types";

export function ModelChangeNotice({ message, modelNames }: { message: AssistantMessage; modelNames: Record<string, string> }) {
  const { t } = useI18n();
  return <div data-model-change style={{ marginBottom: 3, fontSize: 11, color: "var(--text-muted)", overflowWrap: "anywhere" }}>{t("chat.modelChanged", { model: getModelDisplayName(message.provider, message.model, modelNames) })}</div>;
}

function SideChatDivider({ context }: { context: TranscriptContext }) {
  const { t } = useI18n();
  return (
    <div role="separator" className="mb-4 flex items-center gap-3 text-xs" style={{ color: "var(--text-dim)" }}>
      <span className="h-px flex-1" style={{ background: "var(--border)" }} />
      {context.sideHasInherited ? (
        <button type="button" onClick={context.onToggleSide} aria-expanded={context.sideExpanded}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-transparent px-2 py-0.5 text-xs transition-colors hover:border-[var(--border)] hover:text-[var(--text)]"
          style={{ color: "var(--text-dim)", background: "transparent" }}>
          <span aria-hidden="true">{context.sideExpanded ? "▾" : "▸"}</span>
          <span>{context.sideExpanded ? t("sideChat.hideInherited") : t("sideChat.showInherited")}</span>
        </button>
      ) : <span>{t("sideChat.divider")}</span>}
      <span className="h-px flex-1" style={{ background: "var(--border)" }} />
    </div>
  );
}

export interface TranscriptContext {
  modelNames: Record<string, string>;
  cwd?: string;
  sessionId?: string;
  onOpenFile?: (filePath: string, target?: FileLinkTarget) => void;
  onOpenSubagent?: OpenSubagent;
  onFork?: (entryId: string, message: UserMessage) => void;
  forkingEntryId: string | null;
  liveUserEntryIds: ReadonlyMap<AgentMessage, string>;
  onEditContent?: (message: UserMessage, entryId: string) => void;
  onCancelEdit?: () => void;
  editEntryId: string | null;
  searchEntryId?: string;
  searchBlock?: AssistantContentBlock;
  sideHasInherited: boolean;
  sideExpanded: boolean;
  onToggleSide: () => void;
  rowElements: Map<string, HTMLDivElement>;
}

export interface TranscriptRecovery {
  onRetry?: () => void;
  onCompact: () => void;
  isCompacting: boolean;
  compactError: string | null;
}

interface TranscriptData {
  context: TranscriptContext;
  messages: readonly AgentMessage[];
  entryIds: readonly string[];
  messageKeys: readonly string[];
  labels?: readonly (readonly string[] | undefined)[];
  toolResults: Map<string, ToolResultMessage>;
  toolClocks: ToolClocks;
}

interface RowsProps extends TranscriptData {
  start: number;
  end: number;
  anchored: boolean;
  changes: ReadonlySet<number>;
}

function timestampBefore({ messages }: TranscriptData, index: number) {
  return index > 0 ? (messages[index - 1] as AgentMessage & { timestamp?: number }).timestamp : undefined;
}

// Older pages can move a piece without changing what it shows.
function sameRows(prev: RowsProps, next: RowsProps): boolean {
  const count = next.end - next.start;
  if (prev.context !== next.context || prev.anchored !== next.anchored || prev.end - prev.start !== count
    || timestampBefore(prev, prev.start) !== timestampBefore(next, next.start)) return false;
  for (let i = 0; i < count; i++) {
    const before = prev.start + i;
    const after = next.start + i;
    const message = next.messages[after];
    const a = prev.labels?.[before];
    const b = next.labels?.[after];
    if (prev.messages[before] !== message || prev.entryIds[before] !== next.entryIds[after]
      || prev.messageKeys[before] !== next.messageKeys[after] || prev.changes.has(before) !== next.changes.has(after)
      || (a !== b && (!a || !b || a.length !== b.length || a.some((label, j) => label !== b[j])))
      || !haveSameRelevantToolEntries(message, prev.toolResults, next.toolResults)
      || !haveSameRelevantToolEntries(message, prev.toolClocks, next.toolClocks)) return false;
  }
  return true;
}

function rowRef(context: TranscriptContext, key: string) {
  return (element: HTMLDivElement | null) => {
    if (!element) return;
    context.rowElements.set(key, element);
    return () => {
      if (context.rowElements.get(key) === element) context.rowElements.delete(key);
    };
  };
}

// Holding every previous turn's full map in memoized messages costs quadratic space.
const ownResults = new WeakMap<AgentMessage, Map<string, ToolResultMessage>>();
export function ownToolResults(message: AgentMessage, all: Map<string, ToolResultMessage>): Map<string, ToolResultMessage> | undefined {
  if (message.role !== "assistant" || !Array.isArray(message.content)) return undefined;
  const own = new Map<string, ToolResultMessage>();
  for (const block of message.content) {
    const result = block.type === "toolCall" ? all.get(block.toolCallId) : undefined;
    if (result) own.set(result.toolCallId, result);
  }
  const held = ownResults.get(message);
  if (held?.size === own.size && [...own].every(([id, result]) => held.get(id) === result)) return held;
  ownResults.set(message, own);
  return own;
}

interface RowOptions {
  assistantView?: "text" | "process";
  showTimestamp?: boolean;
  writtenFiles?: WrittenFile[];
  recovery?: TranscriptRecovery;
  onRetry?: () => void;
  turnDurationMs?: number;
  withNotices?: boolean;
}

function renderRow(rows: RowsProps, idx: number, options: RowOptions = {}): ReactNode {
  const { context, messages, entryIds } = rows;
  const msg = messages[idx];
  const key = rows.messageKeys[idx];
  if (msg.role === "custom" && msg.customType === SIDE_BOUNDARY_MESSAGE_TYPE) return <SideChatDivider key={key} context={context} />;
  if (isHiddenMessage(msg)) return null;
  const process = options.assistantView === "process";
  const notices = options.withNotices === false ? [] : getTranscriptNotices(msg);
  const entryId = entryIds[idx];
  const isUser = msg.role === "user";
  const liveEntryId = isUser && entryId === undefined ? context.liveUserEntryIds.get(msg) : undefined;
  const labels = process ? undefined : rows.labels?.[idx];
  const content = <>
    {labels && <EntryLabelMark labels={labels} align={isUser ? "end" : "start"} />}
    <MessageView
      message={msg} assistantView={options.assistantView}
      toolResults={ownToolResults(msg, rows.toolResults)} toolClocks={rows.toolClocks}
      modelNames={context.modelNames} cwd={context.cwd} onOpenFile={context.onOpenFile} onOpenSubagent={context.onOpenSubagent}
      entryId={entryId} searchBlock={entryId === context.searchEntryId ? context.searchBlock : undefined}
      onFork={isUser ? context.onFork : undefined} forkEntryId={liveEntryId}
      forking={isUser && context.forkingEntryId === (entryId ?? liveEntryId)}
      onEditContent={isUser ? context.onEditContent : undefined} onCancelEdit={isUser ? context.onCancelEdit : undefined}
      isEditing={isUser && context.editEntryId === entryId}
      showTimestamp={options.showTimestamp} prevTimestamp={timestampBefore(rows, idx)} sessionId={context.sessionId}
      writtenFiles={options.writtenFiles} turnDurationMs={options.turnDurationMs}
      onRetry={options.onRetry} onCompact={options.recovery?.onCompact}
      isCompacting={options.recovery?.isCompacting} compactError={options.recovery?.compactError}
    />
    {notices.length > 0 && <TranscriptNoticeLines notices={notices} />}
  </>;
  if (process || !hasTurnRef(msg, rows.anchored && idx === rows.start)) return <Fragment key={key}>{content}</Fragment>;
  return <div key={key} data-entry-id={entryId} ref={rowRef(context, key)}>{content}</div>;
}

// The disclosure mounts these pieces only while open. An appended tool result or clock
// then renders only its own piece, not all steps of a long run.
const StepRows = memo(function StepRows(rows: RowsProps) {
  const views: ReactNode[] = [];
  for (let i = rows.start; i < rows.end; i++) {
    if (rows.messages[i].role === "assistant") views.push(renderRow(rows, i, { assistantView: "process" }));
  }
  return <div className={TRANSCRIPT_STEPS_CLASS}>{views}</div>;
}, sameRows);

interface TurnProps extends RowsProps {
  known: TranscriptKeys;
  live: boolean;
  streaming: boolean;
  expandUnanswered: boolean;
  recovery?: TranscriptRecovery;
}

// Keep prose in place as a run settles. Only consecutive thinking and tool activity
// share a fold, and a mixed message retains its original block indices in both views.
const TurnRows = memo(function TurnRows({ known, recovery, live, streaming, expandUnanswered, ...rows }: TurnProps) {
  const { messages, entryIds, messageKeys, start, end, context } = rows;
  const { t } = useI18n();
  const [views] = useState(() => new WeakMap<AssistantMessage, FinalAnswerViews>());
  const rendered: ReactNode[] = [];
  const first = rows.anchored ? start + 1 : start;
  if (rows.anchored) rendered.push(renderRow(rows, start));
  let last = end - 1;
  while (last >= first && messages[last].role !== "assistant") last--;
  const turnCost = live ? undefined : sumCost(messages.slice(first, end));
  let toolCount = 0;
  let groupStart = -1;
  let groupTools = 0;
  let reveal = false;
  let refKey: string | undefined;
  let labels: string[] = [];
  let steps: AssistantMessage[] = [];
  const flush = (until: number) => {
    if (groupStart < 0) return;
    const pieces = transcriptPieces(messages, messageKeys, groupStart, until, known);
    rendered.push(
      <div key={`process-${messageKeys[groupStart]}`} data-entry-id={entryIds[groupStart]} ref={refKey ? rowRef(context, refKey) : undefined}>
        {labels.length > 0 && <EntryLabelMark labels={labels} align="start" />}
        <ProcessDetailsGroup defaultExpanded={expandUnanswered} messageCount={steps.length} toolCallCount={groupTools} cost={sumCost(steps)} turnCost={turnCost} cacheMisses={summarizeCacheMisses(steps)} reveal={reveal} t={t}>
          {pieces.map(piece => <StepRows key={piece.group ?? messageKeys[piece.start]} {...rows} start={piece.start} end={piece.end} anchored={false} />)}
        </ProcessDetailsGroup>
      </div>,
    );
    groupStart = -1;
    groupTools = 0;
    reveal = false;
    refKey = undefined;
    labels = [];
    steps = [];
  };
  for (let i = first; i < end; i++) {
    const message = messages[i];
    if (message.role === "custom" && message.customType === SIDE_BOUNDARY_MESSAGE_TYPE) {
      flush(i);
      rendered.push(renderRow(rows, i));
      continue;
    }
    if (message.role === "toolResult" || isHiddenMessage(message)) {
      if (groupStart >= 0) labels.push(...(rows.labels?.[i] ?? []));
      continue;
    }
    if (message.role !== "assistant") {
      flush(i);
      rendered.push(renderRow(rows, i));
      continue;
    }
    if (rows.changes.has(i)) {
      flush(i);
      rendered.push(<ModelChangeNotice key={`model-${messageKeys[i]}`} message={message} modelNames={context.modelNames} />);
    }
    const blocks = getDisplayableAssistantBlocks(message);
    const process = blocks.filter(block => !isAssistantTextBlock(block));
    const calls = countToolCallBlocks(process);
    toolCount += calls;
    const error = getAssistantErrorMessage(message);
    const hasText = blocks.some(block => block.type === "image" || (block.type === "text" && block.text.trim().length > 0));
    const showText = hasText || error || isAssistantTruncated(message) || isAssistantAborted(message) || !process.length;
    if (showText) {
      if (hasText || !process.length) flush(i);
      const final = i === last && !live;
      let writtenFiles: WrittenFile[] | undefined;
      if (final) {
        const content: AssistantContentBlock[] = [];
        for (let j = first; j <= last; j++) {
          const step = messages[j];
          if (step.role === "assistant") content.push(...step.content);
        }
        writtenFiles = keepWrittenFiles(getFinalAnswerViews(views, message), extractTurnWrittenFiles(content, rows.toolResults, context.cwd));
      }
      rendered.push(renderRow(rows, i, {
        assistantView: "text", withNotices: !process.length, writtenFiles,
        showTimestamp: i === last && !streaming,
        turnDurationMs: final && rows.anchored && entryIds[start] ? getTurnDurationMs(messages, start, end) : undefined,
        recovery: final && !hasAssistantAnswer(message) ? recovery : undefined,
        onRetry: final && rows.anchored && messages[start].role === "user" && entryIds[start] && !toolCount && error ? recovery?.onRetry : undefined,
      }));
    }
    if (process.length) {
      if (groupStart < 0) groupStart = i;
      if (!showText) {
        refKey ??= messageKeys[i];
        labels.push(...(rows.labels?.[i] ?? []));
      }
      steps.push(message);
      groupTools += calls;
      reveal ||= context.searchEntryId !== undefined && context.searchEntryId === entryIds[i]
        && (!context.searchBlock ? !showText : process.includes(context.searchBlock));
    }
  }
  flush(end);
  return <>{rendered}</>;
}, (prev, next) => prev.live === next.live && prev.streaming === next.streaming && prev.expandUnanswered === next.expandUnanswered && prev.recovery === next.recovery && prev.known === next.known && sameRows(prev, next));

interface TranscriptRowsProps extends TranscriptData {
  from: number;
  turnAnchors: readonly boolean[];
  boundaryIndex: number;
  live: boolean;
  isStreaming: boolean;
  recovery: TranscriptRecovery;
  lastUserRowRef: RefObject<HTMLDivElement | null>;
  attachRows: (element: HTMLElement | null) => void;
}

export const TranscriptRows = memo(function TranscriptRows({
  from, turnAnchors, boundaryIndex, live, isStreaming, recovery, lastUserRowRef, attachRows, ...data
}: TranscriptRowsProps) {
  const { context, messages, messageKeys } = data;
  const [known] = useState(createTranscriptKeys);
  const turns = useMemo(
    () => transcriptTurns(messageKeys, from, index => Boolean(turnAnchors[index - from]), boundaryIndex, known),
    [messageKeys, from, turnAnchors, boundaryIndex, known],
  );
  // A stopped run stays inspectable until another prompt is delivered. An answer
  // after a compaction also finishes the steps from before that summary.
  const expanded = useMemo(() => {
    const result = new Set<string>();
    let continued = false;
    for (let i = turns.length - 1; i >= 0; i--) {
      const { start, end, key, loose } = turns[i];
      const anchor = messages[start];
      const next = messages[end];
      let last = end - 1;
      while (last >= start && messages[last].role !== "assistant") last--;
      const reply = last >= start ? messages[last] : undefined;
      const stopped = reply?.role === "assistant" && reply.stopReason === "aborted";
      const answered = reply?.role === "assistant" && reply.content.some(block => block.type === "image" || (block.type === "text" && block.text.trim()));
      const delivered = next?.role === "user" && !isHiddenMessage(next) && (data.entryIds[end] !== undefined || context.liveUserEntryIds.has(next));
      if (!loose && !continued && !answered && (stopped ? !delivered : !live || !!next)) result.add(key);
      continued = anchor.role === "custom" && anchor.customType === "compaction" && (continued || answered);
    }
    return result;
  }, [turns, messages, data.entryIds, context.liveUserEntryIds, live]);
  const changes = useMemo(() => {
    const offset = context.sideExpanded ? 0 : Math.max(0, boundaryIndex);
    const indexes = getAssistantModelChanges(offset ? messages.slice(offset) : messages);
    return offset ? new Set([...indexes].map(index => index + offset)) : indexes;
  }, [messages, context.sideExpanded, boundaryIndex]);
  useLayoutEffect(() => {
    let index = messages.length - 1;
    while (index >= from && (messages[index].role !== "user" || isHiddenMessage(messages[index]))) index--;
    lastUserRowRef.current = index >= from ? context.rowElements.get(messageKeys[index]) ?? null : null;
  });
  return (
    <div ref={attachRows} className="transcript-rows">
      {turns.map(turn => {
        const last = turn.end === messages.length;
        return <TurnRows key={turn.key} {...data} known={known} changes={changes}
          start={turn.start} end={turn.end} anchored={turn.anchored}
          expandUnanswered={expanded.has(turn.key)} live={last && live} streaming={last && isStreaming} recovery={last && !isStreaming ? recovery : undefined} />;
      })}
    </div>
  );
});
