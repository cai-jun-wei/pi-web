/** The app's converted DOCX view; source HTML/PDF documents keep their own layout. */
export function wrapDocxPreviewHtml(bodyHtml: string, fileName: string): string {
  const escapes: Record<string, string> = {
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  };
  const title = fileName.replace(/[&<>"']/g, char => escapes[char]);
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { color-scheme: light; }
  html, body { margin: 0; min-height: 100%; background: var(--bg, #fff); color: var(--text, #1a1a1a); }
  body {
    font-family: var(--font-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    font-size: var(--chat-content-font-size, 12px);
    font-weight: var(--font-ui-weight, 400);
    line-height: var(--chat-content-line-height, 1.5);
  }
  main { box-sizing: border-box; max-width: var(--chat-content-max-width, 820px); margin: 0 auto; padding: 12px 16px; overflow-wrap: anywhere; }
  .file-title { margin: 0 0 8px; padding-bottom: 6px; border-bottom: 1px solid var(--border, #e0e0e0); color: var(--text-dim, #5e6673); }
  h1, h2, h3, h4, h5, h6 { line-height: 1.35; margin: 8px 0 3px; font-weight: 600; }
  h1 { font-size: 1.16em; } h2 { font-size: 1.08em; } h3 { font-size: 0.98em; }
  h4, h5, h6 { font-size: 1em; }
  p { margin: 0 0 2px; }
  ul, ol { margin: 3px 0 5px; padding-inline-start: 22px; }
  li { margin: 1px 0; padding-inline-start: 2px; }
  li > p { margin: 0; }
  table { border-collapse: collapse; max-width: 100%; margin: 4px 0; font: inherit; }
  th, td { border: 1px solid var(--border, #e0e0e0); padding: 4px 8px; vertical-align: top; overflow-wrap: anywhere; }
  th { background: var(--bg-panel, #f5f5f5); font-weight: 650; }
  img { max-width: 100%; height: auto; }
  code { font: inherit; }
  pre { margin: 4px 0; padding: 8px 10px; background: var(--bg-panel, #f5f5f5); white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--font-mono, Consolas, monospace); font-size: inherit; font-weight: var(--font-mono-weight, 400); line-height: inherit; }
  a { color: var(--accent, #245bce); }
</style>
</head>
<body>
<main>
<div class="file-title">${title}</div>
<div class="docx-content">${bodyHtml}</div>
</main>
</body>
</html>`;
}

/** Copy only display settings into the same-origin, script-disabled DOCX frame. */
export function syncDocxPreviewAppearance(frame: HTMLIFrameElement, source: Document): void {
  const root = frame.contentDocument?.documentElement;
  const view = source.defaultView;
  if (!root || !view) return;
  const style = view.getComputedStyle(source.documentElement);
  for (const name of [
    "--chat-content-font-size", "--chat-content-line-height", "--chat-content-max-width",
    "--font-ui", "--font-ui-weight", "--font-mono", "--font-mono-weight",
    "--bg", "--bg-panel", "--text", "--text-dim", "--border", "--accent",
  ]) {
    const value = style.getPropertyValue(name).trim();
    if (value) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  }
  root.style.colorScheme = style.colorScheme;
}
