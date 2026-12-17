import { fileVersion } from "./file-version";

/** Read every text chunk independently of the viewer's loaded/virtualized rows. */
export async function readFileTextForCopy(url: string, signal: AbortSignal): Promise<string> {
  const parts: string[] = [];
  let offset = 0;
  let version: string | null | undefined;
  while (true) {
    signal.throwIfAborted();
    const response = await fetch(offset ? `${url}&offset=${offset}` : url, { signal });
    const chunk = await response.json() as {
      content: string; nextOffset: number; truncated: boolean; binary?: boolean;
      size?: number; mtime?: string; error?: string;
    };
    if (!response.ok || chunk.error) throw new Error(chunk.error || response.statusText);
    if (chunk.binary || typeof chunk.content !== "string") throw new Error("This file is not text");
    const nextVersion = fileVersion(chunk);
    if (version !== undefined && version !== nextVersion) throw new Error("File changed while copying. Try again.");
    version = nextVersion;
    parts.push(chunk.content);
    if (!chunk.truncated) return parts.join("");
    if (!Number.isSafeInteger(chunk.nextOffset) || chunk.nextOffset <= offset) throw new Error("Could not read the rest of the file");
    offset = chunk.nextOffset;
  }
}
