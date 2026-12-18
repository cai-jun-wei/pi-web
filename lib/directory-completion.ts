/** The existing folder to list and the unfinished final segment to match. */
export function splitDirectoryCompletion(input: string): { directory: string; namePrefix: string } | null {
  const value = input.trim();
  if (!value) return null;
  if (value === "~" || value === "." || value === "..") {
    return { directory: value, namePrefix: "" };
  }
  // A bare drive letter must list its root, not Windows' per-drive cwd.
  if (/^[a-zA-Z]:$/.test(value)) return { directory: `${value}\\`, namePrefix: "" };
  const separator = Math.max(value.lastIndexOf("/"), value.lastIndexOf("\\"));
  return {
    directory: separator < 0 ? "." : value.slice(0, separator + 1),
    namePrefix: value.slice(separator + 1),
  };
}

/** Keep the server's native separator and make the next segment ready to type. */
export function completedDirectoryPath(directory: string): string {
  if (/[\\/]$/.test(directory)) return directory;
  return directory + (directory.includes("\\") ? "\\" : "/");
}
