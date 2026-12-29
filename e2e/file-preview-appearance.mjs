import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { chromium } from "playwright";

// Mount the production file viewer in isolation, with local file responses.
// The temporary browser bundle never touches the app's .next directory.
const require = createRequire(import.meta.url);
const { webpack, LimitChunkCountPlugin } = require("next/dist/compiled/webpack/webpack");
const root = fileURLToPath(new URL("..", import.meta.url));
const scratch = await mkdtemp(path.join(tmpdir(), "pi-file-appearance-"));
const jiti = createJiti(import.meta.url);
const { wrapDocxPreviewHtml } = await jiti.import("../lib/docx-preview.ts");
const { HTML_PREVIEW_SANDBOX } = await jiti.import("../lib/html-preview-sandbox.ts");
const { IMAGE_EXT_TO_MIME, AUDIO_EXT_TO_MIME, VIDEO_EXT_TO_MIME } = await jiti.import("../lib/file-types.ts");
const csv = "Name,内容\n" + Array.from({ length: 10_000 }, (_, i) => `row ${i + 1},第 ${i + 1} 条数据`).join("\n");
const largeChunks = ["first chunk 第一段\n", "middle chunk 中间\n", "last chunk 最后一段\n"];
const docx = wrapDocxPreviewHtml("<h1>Document heading</h1><table><tr><td>Table cell</td></tr></table>" + "<p>Document body 文档正文</p>".repeat(100), "report.docx");
const css = (await Promise.all(["app/globals.css", "app/sidebar-menu.css"].map(file => readFile(path.join(root, file), "utf8")))).join("\n").replace(/^@import[^;]+;/gm, "");
let browser;
try {
  const loader = path.join(scratch, "typescript-loader.cjs");
  await writeFile(loader, `const ts = require(${JSON.stringify(require.resolve("typescript"))}); module.exports = function(source) { return ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText; };`);
  const entry = path.join(scratch, "fixture.tsx");
  await writeFile(entry, `
    import React, { useEffect, useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { FileViewer } from '@/components/FileViewer';
    import { I18nProvider } from '@/hooks/useI18n';
    import { useChatAppearance } from '@/hooks/useChatAppearance';
    import { useFontPreferences, setFontPreference } from '@/hooks/useFontPreferences';
    function App() {
      const [file, setFile] = useState({ path: '/fixtures/sample.txt', mode: 'source' });
      const { setFontSize } = useChatAppearance();
      useFontPreferences();
      useEffect(() => { Object.assign(window, { showFile: (path, mode = 'source') => setFile({ path, mode }), setPreviewSize: setFontSize, setPreviewFont: value => setFontPreference('ui', value), previewReady: true }); }, [setFontSize]);
      return <I18nProvider><div style={{ height: 500 }}><FileViewer key={file.path + file.mode} filePath={file.path} initialDisplayMode={file.mode} cwd="/fixtures" watchEnabled={file.path.endsWith('.diff')} /></div></I18nProvider>;
    }
    createRoot(document.getElementById('fixture')).render(<App />);
  `);
  await new Promise((resolve, reject) => {
    const compiler = webpack({
      mode: "development", target: "web", devtool: false, context: root, entry,
      output: { path: scratch, filename: "bundle.js" },
      resolve: { extensions: [".tsx", ".ts", ".js"], alias: { "@": root }, modules: [path.join(root, "node_modules"), "node_modules"] },
      module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: loader }] },
      externals: { mermaid: "var undefined" },
      plugins: [new LimitChunkCountPlugin({ maxChunks: 1 })],
    });
    compiler.run((error, stats) => compiler.close(() => {
      if (error) reject(error);
      else if (stats.hasErrors()) reject(new Error(stats.toString({ all: false, errors: true })));
      else resolve();
    }));
  });
  const bundle = await readFile(path.join(scratch, "bundle.js"));
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || "msedge" });
  for (const width of [1280, 375, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    const errors = [];
    const sourceContents = new Map();
    const nativeCalls = [];
    let localAvailable = true;
    let nativeFailure = null;
    let holdNative = false;
    let releaseNative;
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/bundle.js") return route.fulfill({ contentType: "text/javascript", body: bundle });
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: `<style>${css}\n* { box-sizing: border-box; } :root { --font-mono: Consolas, monospace; } body { margin: 0; }</style><div id="fixture"></div><script src="/bundle.js"></script>` });
      if (url.pathname === "/api/open-in-explorer" || url.pathname === "/api/open-file") {
        if (route.request().method() === "GET") return route.fulfill({ json: { supported: localAvailable, platform: "win32" } });
        nativeCalls.push({ url: url.pathname, body: route.request().postDataJSON() });
        const failure = nativeFailure;
        if (holdNative) await new Promise(resolve => { releaseNative = resolve; });
        return route.fulfill({ status: failure ? 500 : 200, json: failure ? { error: failure } : { opened: true } });
      }
      if (url.pathname === "/api/git/diff") return route.fulfill({ json: url.searchParams.get("path")?.endsWith(".diff")
        ? { supported: true, patch: "--- a/sample.diff\n+++ b/sample.diff\n@@ -1 +1 @@\n-old content\n+new content\n" }
        : { supported: false } });
      if (url.searchParams.get("type") === "watch") return route.fulfill({ contentType: "text/event-stream", body: "event: connected\ndata: {}\n\n" });
      if (url.searchParams.get("type") === "preview") return route.fulfill({ contentType: "text/html", body: docx });
      if (url.searchParams.get("type") === "meta") return route.fulfill({ json: { size: 128, mtime: "test" } });
      if (url.pathname.startsWith("/api/files/")) {
        const ext = url.pathname.split(".").pop();
        if (Object.hasOwn(IMAGE_EXT_TO_MIME, ext)) return route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64") });
        if (Object.hasOwn(AUDIO_EXT_TO_MIME, ext) || Object.hasOwn(VIDEO_EXT_TO_MIME, ext) || ext === "pdf") return route.fulfill({ body: "" });
        if (ext === "large") {
          const index = Number(url.searchParams.get("offset") || 0) / 256;
          return route.fulfill({ json: { content: largeChunks[index], nextOffset: (index + 1) * 256, truncated: index < largeChunks.length - 1, size: largeChunks.length * 256, mtime: "same", language: "text" } });
        }
        if (ext === "bin") return route.fulfill({ json: { content: "", language: "text", size: 128, nextOffset: 128, truncated: false, binary: true } });
        const isTable = ext === "csv" || ext === "tsv";
        const content = isTable ? (ext === "tsv" ? csv.replaceAll(",", "\t") : csv) : ext === "md" ? "---\ntitle: Metadata\ntags: [one, two]\nlong_metadata_key_that_must_wrap_without_overflow: value\n---\n\n# Heading\n\nBody text `inline code`." : ext === "html" ? '<style>body { font: 22px Georgia; line-height: 2; }</style><p>Original HTML layout</p>' : "First line 第一行\nSecond line 第二行\n";
        const language = { js: "javascript", ts: "typescript", tsx: "tsx", py: "python", json: "json", yaml: "yaml", xml: "xml", sql: "sql", html: "html", ini: "ini", md: "markdown" }[ext] || "text";
        sourceContents.set(ext, content);
        return route.fulfill({ json: { content, language, size: content.length, nextOffset: content.length, truncated: false, edit: { editable: true, sha256: "test" } } });
      }
      return route.fulfill({ json: { supported: false } });
    });
    await page.goto("https://file-preview.test/");
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async text => {
        if (window.copyDenied) throw new Error("Clipboard permission denied");
        window.lastCopied = text;
      },
      write: async items => {
        if (window.copyDenied) throw new Error("Clipboard permission denied");
        window.lastCopied = await (await items[0].getType("text/plain")).text();
      },
    } }));
    await page.waitForFunction(() => window.previewReady);
    const show = async (ext, mode = "source") => {
      const filePath = `/fixtures/${"long-folder/".repeat(8)}sample.${ext}`;
      await page.evaluate(({ filePath, mode }) => window.showFile(filePath, mode), { filePath, mode });
      await page.locator(`.file-viewer-path[title="${filePath}"]`).waitFor();
    };
    const nativeTarget = async name => {
      await page.locator(".file-open-actions").waitFor();
      if (await page.locator(".file-open-more").isVisible()) {
        await page.getByRole("button", { name: "More actions", exact: true }).click();
        return page.getByRole("menuitem", { name, exact: true });
      }
      return page.getByRole("button", { name, exact: true });
    };
    const activateNative = async name => {
      const target = await nativeTarget(name);
      await target.focus();
      await target.press("Enter");
    };
    console.log(`Checking file previews at ${width}px`);
    for (const ext of ["txt", "log", "js", "ts", "tsx", "py", "json", "yaml", "xml", "ini", "sql", "csv", "tsv", "html", "md"]) {
      await show(ext);
      await page.locator(".file-source-line-content").first().waitFor();
      assert.equal(await page.locator(".file-source-line-content").first().evaluate(el => getComputedStyle(el).fontSize), "12px", ext);
      await page.getByRole("button", { name: "Copy all", exact: true }).click();
      await page.getByRole("button", { name: "Copied", exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.lastCopied), sourceContents.get(ext), `${ext}: copies source without line numbers or rendered markup`);
    }
    await show("txt");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.locator(".file-text-editor").fill("Unsaved draft 草稿\nsecond line");
    await page.getByRole("button", { name: "Copy all", exact: true }).click();
    await page.getByRole("button", { name: "Copied", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.lastCopied), "Unsaved draft 草稿\nsecond line", "editing copies the current unsaved draft");
    console.log(`Checking draft/native actions at ${width}px`);
    const beforeDraftOpen = nativeCalls.length;
    page.once("dialog", dialog => dialog.dismiss());
    await activateNative("Open file in default app");
    assert.equal(nativeCalls.length, beforeDraftOpen, "cancelling keeps the draft without opening the disk version");
    page.once("dialog", dialog => dialog.accept());
    const draftOpenResponse = page.waitForResponse(response => response.url().endsWith("/api/open-file"));
    await activateNative("Open file in default app");
    await draftOpenResponse;
    assert.equal(await page.locator(".file-text-editor").inputValue(), "Unsaved draft 草稿\nsecond line", "opening externally never saves or discards the draft");
    await show("large");
    await page.getByRole("button", { name: "Copy all", exact: true }).click();
    await page.getByRole("button", { name: "Copied", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.lastCopied), largeChunks.join(""), "copy fetches all chunks without loading them into the viewer");
    await show("js");
    await page.evaluate(() => { window.copyDenied = true; });
    await page.getByRole("button", { name: "Copy all", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Clipboard permission denied" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Copied", exact: true }).count(), 0, "a refused write never reports success");
    await page.evaluate(() => { window.copyDenied = false; });
    await show("diff", "diff");
    await page.locator(".file-diff-line-content").first().waitFor();
    for (const size of [12, 24, 12]) {
      await page.evaluate(size => window.setPreviewSize(size), size);
      await page.waitForFunction(size => {
        const style = getComputedStyle(document.querySelector(".file-diff-line-content"));
        return style.fontSize === `${size}px` && style.lineHeight === `${size * 1.5}px`;
      }, size);
    }
    for (const ext of ["csv", "tsv"]) {
      await show(ext, "preview");
      const table = page.getByRole("table");
      await table.waitFor();
      for (const size of [12, 18, 24, 12]) {
        await page.evaluate(size => window.setPreviewSize(size), size);
        await page.waitForFunction(size => {
          const rows = [...document.querySelectorAll('[role="table"] [role="row"]')];
          return rows.length > 1 && parseFloat(getComputedStyle(rows[0]).fontSize) === size && Math.abs(rows[0].getBoundingClientRect().height - rows[1].getBoundingClientRect().height) < 0.1;
        }, size);
        assert.ok(await table.getByRole("row").count() < 120, "large tables stay virtualized");
        await page.locator(".file-viewer-content").evaluate(el => { el.scrollTop = el.scrollHeight; });
        await page.getByRole("cell", { name: "row 10000", exact: true }).waitFor();
        assert.equal(await page.getByRole("cell", { name: "row 10000", exact: true }).evaluate(el => el.scrollHeight <= el.clientHeight), true, "large text fits its row");
      }
      await page.getByRole("button", { name: "Copy all", exact: true }).click();
      await page.getByRole("button", { name: "Copied", exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.lastCopied), sourceContents.get(ext), "table preview copies the raw file including offscreen rows");
    }
    await show("md", "preview");
    for (const size of [12, 24]) {
      await page.evaluate(size => window.setPreviewSize(size), size);
      const metadata = page.locator(".markdown-frontmatter-rows");
      await page.waitForFunction(size => getComputedStyle(document.querySelector(".markdown-frontmatter-rows")).fontSize === `${size}px`, size);
      assert.equal(await metadata.evaluate(el => el.scrollWidth <= el.clientWidth), true, "metadata keys fit narrow previews");
      assert.equal(await page.locator(".markdown-frontmatter-tag").first().evaluate(el => getComputedStyle(el).fontSize), `${size}px`);
    }
    await show("html", "preview");
    const htmlFrame = page.frameLocator("iframe");
    await htmlFrame.getByText("Original HTML layout").waitFor();
    await page.evaluate(() => window.setPreviewSize(24));
    assert.equal(await htmlFrame.locator("body").evaluate(el => getComputedStyle(el).fontSize), "22px", "HTML keeps its source document's typography");
    assert.equal(await page.locator("iframe").getAttribute("sandbox"), HTML_PREVIEW_SANDBOX);
    console.log(`Checking DOCX native actions at ${width}px`);
    // DOCX uses the same native actions as text, including narrow-pane menus.
    await show("docx", "preview");
    for (const [name, url, key] of [["Open containing folder", "/api/open-in-explorer", "reveal"], ["Open file in default app", "/api/open-file", "path"]]) {
      const response = page.waitForResponse(response => new URL(response.url()).pathname === url && response.request().method() === "POST");
      await activateNative(name);
      await response;
      assert.deepEqual(nativeCalls.at(-1), { url, body: { [key]: `/fixtures/${"long-folder/".repeat(8)}sample.docx` } });
    }
    if (width === 1280) {
      await page.locator("#fixture").evaluate(el => { el.style.width = "360px"; });
      assert.equal(await page.locator(".file-open-more").isVisible(), true, "a narrow desktop pane folds its actions too");
      const response = page.waitForResponse(response => response.url().endsWith("/api/open-file"));
      await activateNative("Open file in default app");
      await response;
      await page.locator("#fixture").evaluate(el => { el.style.width = ""; });
    }
    nativeFailure = "no-associated-application";
    await activateNative("Open file in default app");
    await page.getByRole("alert").filter({ hasText: "No default application" }).waitFor();
    await page.getByRole("alert").getByRole("button", { name: "Close", exact: true }).click();
    nativeFailure = null;
    holdNative = true;
    const countBeforePending = nativeCalls.length;
    const pendingResponse = page.waitForResponse(response => response.url().endsWith("/api/open-file"));
    const pendingRequest = page.waitForRequest(request => request.url().endsWith("/api/open-file"));
    await page.locator(".file-open-direct button").last().evaluate(el => { el.click(); el.click(); });
    await pendingRequest;
    assert.equal(nativeCalls.length, countBeforePending + 1, "rapid activation launches once");
    assert.equal(await page.locator(".file-open-direct button").first().isDisabled(), true);
    assert.equal(await page.locator(".file-open-more").isDisabled(), true);
    holdNative = false;
    releaseNative();
    await pendingResponse;
    await page.waitForFunction(() => !document.querySelector(".file-open-more").disabled);
    await show("bin");
    if (await page.locator(".file-open-more").isVisible()) {
      await page.getByRole("button", { name: "More actions", exact: true }).click();
      assert.equal(await page.getByRole("menuitem", { name: "Open file in default app", exact: true }).count(), 0, "unsupported types still have reveal but no external open");
      await page.keyboard.press("Escape");
    } else {
      assert.equal(await page.getByRole("button", { name: "Open file in default app", exact: true }).count(), 0);
    }
    const binaryNotice = page.locator(".file-viewer-message");
    await binaryNotice.waitFor();
    assert.equal(await binaryNotice.evaluate(el => getComputedStyle(el).fontSize), "24px", "binary status follows reading size");
    await page.evaluate(() => window.setPreviewSize(12));
    await show("docx", "preview");
    const docFrame = page.frameLocator("iframe");
    await docFrame.locator("p").first().waitFor();
    const frameElement = await page.locator("iframe").elementHandle();
    const contentFrame = await frameElement.contentFrame();
    for (const size of [12, 18, 24]) {
      await page.evaluate(size => window.setPreviewSize(size), size);
      await contentFrame.waitForFunction(size => getComputedStyle(document.body).fontSize === `${size}px`, size);
      assert.equal(await docFrame.locator("p").first().evaluate(el => getComputedStyle(el).lineHeight), `${size * 1.5}px`);
      assert.equal(await frameElement.evaluate(el => el === document.querySelector("iframe")), true, "reading size does not reload DOCX");
    }
    await page.getByRole("button", { name: "Copy all", exact: true }).click();
    await page.getByRole("button", { name: "Copied", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.lastCopied), await docFrame.locator(".docx-content").innerText(), "DOCX copies document text without the filename header");
    await page.evaluate(() => { window.setPreviewFont("serif"); document.documentElement.dataset.theme = "dark"; });
    await page.waitForFunction(() => {
      const body = document.querySelector("iframe").contentDocument.body;
      const style = getComputedStyle(body);
      return style.fontFamily.startsWith("serif,") && style.backgroundColor === getComputedStyle(document.body).backgroundColor;
    });
    await page.evaluate(() => { window.setPreviewSize(12); window.setPreviewFont(""); });
    const heights = [];
    for (const ext of [...Object.keys(IMAGE_EXT_TO_MIME), ...Object.keys(AUDIO_EXT_TO_MIME), ...Object.keys(VIDEO_EXT_TO_MIME), "pdf", "docx"]) {
      await show(ext, "preview");
      const toolbar = page.locator(".file-viewer-toolbar");
      heights.push(await toolbar.evaluate(el => {
        if (el.scrollWidth > el.clientWidth) throw new Error("toolbar overflows");
        return el.getBoundingClientRect().height;
      }));
      assert.equal(await toolbar.getByRole("link").count(), 1);
      if (ext === "pdf") assert.equal(await page.locator("iframe").getAttribute("sandbox"), null);
      if (ext === "docx") assert.equal(await page.locator("iframe").getAttribute("sandbox"), "allow-same-origin");
    }
    assert.equal(new Set(heights).size, 1, "media and document toolbars have a common height");
    localAvailable = false;
    for (const ext of ["txt", "docx"]) {
      const availability = page.waitForResponse(response => response.url().endsWith("/api/open-in-explorer") && response.request().method() === "GET");
      await show(ext);
      await availability;
      assert.equal(await page.locator(".file-open-actions").count(), 0, "remote browsers retain preview/download without local actions");
    }
    assert.deepEqual(errors, []);
    console.log(`PASS: source formats, native open/reveal/menu/pending/drafts/refusal/remote, copy-all, tables, DOCX live typography/theme, media headers at ${width}px`);
    await page.close();
  }
} finally {
  await browser?.close();
  await rm(scratch, { recursive: true, force: true });
}
