import { NextResponse } from "next/server";
import {
  attachSessionProjectInfo,
  getSessionListVersion,
  listAllSessions,
  listSessionSummaries,
  mergeSessionLists,
} from "@/lib/session-reader";
import {
  getAwaitingInputRpcSessionIds,
  getCompletionNotificationSuppressedRpcSessionIds,
  getRpcSessionInfos,
  getRunningRpcSessionIds,
  withSubagentDisplayStatus,
} from "@/lib/rpc-manager";
import { sessionListAnswer, sessionListRows } from "@/lib/session-list-answer";
import type { SessionInfo } from "@/lib/types";
import { startServerPerf } from "@/lib/perf";
import { readConfiguredProviderNames } from "@/lib/models-config-store";

export const dynamic = "force-dynamic";

// The cached persisted list (one array per generation), sorted and with its ids, once.
const sortedPersisted = new WeakMap<SessionInfo[], { sorted: SessionInfo[]; ids: Set<string> }>();

function persistedView(persisted: SessionInfo[]) {
  let view = sortedPersisted.get(persisted);
  if (!view) {
    view = { sorted: mergeSessionLists(persisted, []), ids: new Set(persisted.map((session) => session.id)) };
    sortedPersisted.set(persisted, view);
  }
  return view;
}

export async function GET(req: Request) {
  const perf = startServerPerf("GET /api/sessions");
  try {
    const searchParams = new URL(req.url).searchParams;
    const force = searchParams.get("force") === "1";
    // `summary=1` serves header/stat metadata so the sidebar can paint without
    // waiting for every session transcript to be parsed.
    const summary = searchParams.get("summary") === "1";
    perf?.span("start");
    const persistedSessionsPromise = summary
      ? listSessionSummaries()
      : listAllSessions({ force });
    // Capture before awaiting: mutations during the scan still require a later refresh.
    const sessionListVersion = getSessionListVersion();
    const persisted = persistedView(await persistedSessionsPromise);
    // Keep the live model even for listed rows, without scanning their entries again.
    const liveModels = new Map<string, NonNullable<SessionInfo["model"]>>();
    const runtimeSessions = await attachSessionProjectInfo(getRpcSessionInfos({ listed: persisted.ids, liveModels }));
    perf?.span("scan+projects");
    const sorted = runtimeSessions.length > 0 ? mergeSessionLists(persisted.sorted, runtimeSessions) : persisted.sorted;
    const sessions = withSubagentDisplayStatus(liveModels.size ? sorted.map((row) => {
      const model = liveModels.get(row.id);
      if (!model || (row.model?.provider === model.provider && row.model.modelId === model.modelId)) return row;
      return { ...row, model };
    }) : sorted);
    // A summary has its token too: the page then asks for what changed since it, the rows
    // still waiting for their details among them, not for the whole list a second time.
    const answer = sessionListAnswer(sessions);
    const { array, removed, after } = sessionListRows(answer, searchParams.get("since"));
    const rest = JSON.stringify({
      ...(removed ? { removedSessionIds: removed, afterSessionIds: after } : {}),
      listToken: answer.token,
      providerNames: readConfiguredProviderNames(),
      sessionListVersion,
      runningSessionIds: getRunningRpcSessionIds(),
      awaitingInputSessionIds: getAwaitingInputRpcSessionIds(),
      completionNotificationSuppressedSessionIds: getCompletionNotificationSuppressedRpcSessionIds(),
    });
    const response = new NextResponse(`{"sessions":${array},${rest.slice(1)}`, {
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
    return perf?.attach(response) ?? response;
  } catch (error) {
    return NextResponse.json(
      { error: String(error) },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
