import { useCallback, useSyncExternalStore } from "react";
import { hasChatDraft, subscribeChatDraft } from "@/lib/draft-store";

const getServerSnapshot = () => false;

/** Subscribe only to this session's draft presence, not its changing contents. */
export function useHasChatDraft(key: string): boolean {
  const subscribe = useCallback((listener: () => void) => subscribeChatDraft(key, listener), [key]);
  const getSnapshot = useCallback(() => hasChatDraft(key), [key]);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
