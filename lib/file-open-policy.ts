import { getFileExt, isAudioPath, isImagePath, isVideoPath } from "./file-types";

// Default applications may execute scripts and shortcuts. Only document/data
// formats belong to this action; everything else can still be revealed.
const DOCUMENT_EXTENSIONS = new Set([
  "doc", "docx", "odt", "rtf", "pdf", "xls", "xlsx", "ods", "ppt", "pptx", "odp",
  "txt", "log", "md", "markdown", "mdown", "mkd", "rst", "adoc",
  "csv", "tsv", "json", "yaml", "yml", "xml", "ini", "cfg", "conf", "toml",
  "html", "htm", "css", "sql",
]);

/** Shared by the toolbar and server; the server also checks the resolved path. */
export function canOpenFile(filePath: string): boolean {
  return DOCUMENT_EXTENSIONS.has(getFileExt(filePath))
    || isImagePath(filePath) || isAudioPath(filePath) || isVideoPath(filePath);
}
