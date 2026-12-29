import { realpath, stat } from "fs/promises";
import { isAbsolute } from "path";
import { getAllowedFileRoots, isExistingFilePathAllowed, isFilePathAllowed } from "@/lib/file-access";
import { canOpenFile } from "@/lib/file-open-policy";
import { hasParentDirectorySegment, hasWindowsStreamSegment } from "@/lib/path-security";
import { isFileManagerSupported, isLoopbackHost } from "@/lib/open-in-file-manager";
import { launchDefaultApplication } from "@/lib/open-file";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isLoopbackHost(request.headers.get("host"))) return Response.json({ error: "remote" }, { status: 403 });
  if (!isFileManagerSupported(process.platform)) return Response.json({ error: "unsupported-platform" }, { status: 403 });

  let body: unknown;
  try { body = await request.json(); }
  catch { return Response.json({ error: "invalid-request" }, { status: 400 }); }
  const requested = body && typeof body === "object" && "path" in body ? body.path : undefined;
  if (typeof requested !== "string" || !requested.trim() || !isAbsolute(requested) || requested.includes("\0")) {
    return Response.json({ error: "path-required" }, { status: 400 });
  }
  // Keep the original path until authorization: resolving first hides `..`
  // segments and can change which link the filesystem follows.
  if (hasParentDirectorySegment(requested) || hasWindowsStreamSegment(requested)) {
    return Response.json({ error: "access-denied" }, { status: 403 });
  }
  try {
    const roots = await getAllowedFileRoots();
    const allowed = isExistingFilePathAllowed(requested, roots);
    if (!allowed && !isFilePathAllowed(requested, roots)) {
      return Response.json({ error: "access-denied" }, { status: 403 });
    }
    // Only a lexically allowed missing file can reach this read and get 404.
    const target = await realpath(requested);
    if (!allowed || !isExistingFilePathAllowed(target, roots)) {
      return Response.json({ error: "access-denied" }, { status: 403 });
    }
    if (!(await stat(target)).isFile()) return Response.json({ error: "not-a-file" }, { status: 400 });
    if (!canOpenFile(requested) || !canOpenFile(target)) {
      return Response.json({ error: "unsupported-file-type" }, { status: 400 });
    }
    await launchDefaultApplication(target);
    return Response.json({ opened: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return Response.json({ error: "file-not-found" }, { status: 404 });
    if (code === "EACCES" || code === "EPERM") return Response.json({ error: "access-denied" }, { status: 403 });
    return Response.json({ error: error instanceof Error && error.message === "no-associated-application" ? error.message : "open-failed" }, { status: 500 });
  }
}
