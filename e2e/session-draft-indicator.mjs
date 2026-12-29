import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

// Bundle the production sidebar and composer in an isolated browser fixture.
// No server sessions, authentication or model calls are involved.
const require = createRequire(import.meta.url);
const { webpack } = require("next/dist/compiled/webpack/webpack");
const root = fileURLToPath(new URL("..", import.meta.url));
const scratch = await mkdtemp(path.join(tmpdir(), "pi-session-draft-"));
let browser;
try {
  const loader = path.join(scratch, "typescript-loader.cjs");
  await writeFile(loader, `const ts = require(${JSON.stringify(require.resolve("typescript"))}); module.exports = source => ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;`);
  const entry = path.join(scratch, "fixture.tsx");
  await writeFile(entry, `
    import React, { useMemo, useRef, useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { SessionTree } from '@/components/SessionTree';
    import { ChatInput } from '@/components/ChatInput';
    import { I18nProvider } from '@/hooks/useI18n';
    import * as drafts from '@/lib/draft-store';
    window.drafts = drafts;
    const noop = () => {};
    const ids = ['alpha', 'beta', 'running'];
    const defaults = {
      emptyLabel: null, loading: false, error: null,
      renamingRootId: null, renamingProjectKey: null, confirmDeleteRootId: null, activeMenuRowKey: null,
      onToggleGroup: noop, onShowMore: noop, onShowLess: noop, onTogglePinned: noop,
      onArchiveFamily: noop, onRestoreFamily: noop, onOpenRowMenu: noop, onRowContextMenu: noop,
      onRenameCommit: noop, onRenameCancel: noop, onDeleteConfirm: noop, onDeleteCancel: noop,
      onGroupNew: noop, onGroupMenu: noop, onPinEmptyGroup: noop, onOpenOtherProject: noop,
      onOpenArchive: noop, onPrefetchFamily: noop, onPrefetchCancel: noop,
    };
    function App() {
      const [selected, select] = useState('alpha');
      const [context, setContext] = useState('group');
      const input = useRef(null);
      window.setRowContext = setContext;
      window.restoreSubmission = text => input.current.restoreSubmission(text);
      const rows = useMemo(() => ids.map(id => {
        const session = { id, cwd: '/fixture', path: '/fixture/' + id, name: id + ' long session title that should truncate',
          created: '2026-01-01', modified: '2026-01-01', messageCount: 2, isWorktree: true, branch: 'feature/drafts' };
        return { kind: 'session', key: 'session:' + context + ':' + id,
          family: { root: session, subagents: [], latestModified: session.modified }, context,
          project: { key: '/fixture', root: '/fixture', name: 'Fixture', pinned: false, current: true },
          status: { running: id === 'running', awaiting: false, unread: id === 'beta',
            selected: id === selected, transient: false, bookmarked: id === 'alpha', bookmarkColor: 'amber' } };
      }), [selected, context]);
      return <I18nProvider>
        <div id="sidebar" style={{ width: innerWidth > 640 ? 260 : Math.min(340, innerWidth - 16), height: 240, background: 'var(--bg-panel)' }}>
          <SessionTree {...defaults} rows={rows} layout={innerWidth > 640 ? 'desktop' : 'mobile'} onSelectFamily={family => select(family.root.id)} />
        </div>
        <ChatInput key={selected} ref={input} draftKey={selected} isStreaming={false} onAbort={noop}
          onSend={noop} onBuiltinCommand={() => new Promise(resolve => { window.finishCommand = resolve; })} />
      </I18nProvider>;
    }
    createRoot(document.getElementById('fixture')).render(<App />);
  `);
  await new Promise((resolve, reject) => {
    const compiler = webpack({
      mode: "development", target: "web", devtool: false, context: root, entry,
      output: { path: scratch, filename: "bundle.js" },
      plugins: [new webpack.DefinePlugin({ "process.env": JSON.stringify({ NODE_ENV: "development" }) })],
      resolve: { extensions: [".tsx", ".ts", ".js"], alias: { "@": root }, modules: [path.join(root, "node_modules"), "node_modules"] },
      module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: loader }] },
    });
    compiler.run((error, stats) => compiler.close(() => {
      if (error) reject(error);
      else if (stats.hasErrors()) reject(new Error(stats.toString({ all: false, errors: true })));
      else resolve();
    }));
  });
  const bundle = await readFile(path.join(scratch, "bundle.js"));
  const css = (await Promise.all(["app/globals.css", "app/sidebar.css"].map(file => readFile(path.join(root, file), "utf8"))))
    .join("\n").replace(/^@import[^;]+;/gm, "");
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || "msedge" });
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, locale: "en-US" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/bundle.js") return route.fulfill({ contentType: "text/javascript", body: bundle });
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: `<meta charset="utf-8"><style>${css}\n* { box-sizing: border-box; } body { margin: 0; background: var(--bg); color: var(--text); } #fixture { display: flex; flex-direction: column; gap: 24px; }</style><div id="fixture"></div><script src="/bundle.js"></script>` });
      return route.fulfill({ json: {} });
    });
    await page.goto("http://session-draft.test/");
    const input = page.locator(".chat-input-textarea");
    const row = id => page.locator(`.session-tree-session[data-row-key$=":${id}"]`);
    const marker = id => row(id).locator(".session-tree-draft");
    await input.waitFor();
    assert.equal(await marker("alpha").count(), 0);
    await input.fill(" \n");
    assert.equal(await marker("alpha").count(), 0);
    await input.fill("unfinished prompt");
    await marker("alpha").waitFor();
    assert.equal(await marker("alpha").getByRole("img", { name: "Unsent draft" }).count(), 1);
    assert.equal(await marker("beta").count(), 0);
    await row("alpha").hover();
    assert.equal(await marker("alpha").isVisible(), true, "hover actions keep the marker visible");
    await row("alpha").locator("a").focus();
    assert.equal(await marker("alpha").isVisible(), true, "keyboard actions keep the marker visible");
    assert.equal(await row("alpha").locator(".session-tree-bookmark").isVisible(), true);
    await input.focus();
    await page.keyboard.type(" more text".repeat(20));
    assert.equal(await input.inputValue(), "unfinished prompt" + " more text".repeat(20));
    await row("beta").locator("a").click();
    assert.equal(await input.inputValue(), "");
    assert.equal(await marker("alpha").isVisible(), true, "switching sessions preserves the original marker");
    await input.fill("beta draft");
    await marker("beta").waitFor();
    assert.equal(await row("beta").locator(".session-tree-unread").count(), 1);
    await row("alpha").locator("a").click();
    assert.match(await input.inputValue(), /^unfinished prompt/);
    await input.press("Control+Enter");
    await marker("alpha").waitFor({ state: "detached" });
    await page.evaluate(() => window.restoreSubmission("failed send restored"));
    await marker("alpha").waitFor();
    assert.equal(await input.inputValue(), "failed send restored");

    // Already-issued commands stay in the editor, but do not show as unsent.
    await input.fill("/compact");
    await input.press("Control+Enter");
    await marker("alpha").waitFor({ state: "detached" });
    assert.equal(await input.isDisabled(), true);
    await page.evaluate(() => window.finishCommand({ handled: true, error: "refused" }));
    await marker("alpha").waitFor();
    assert.equal(await input.inputValue(), "/compact");
    await input.press("Control+Enter");
    await marker("alpha").waitFor({ state: "detached" });
    await page.evaluate(() => window.finishCommand({ handled: true }));
    await page.waitForFunction(() => document.querySelector(".chat-input-textarea").value === "");
    assert.equal(await marker("alpha").count(), 0);

    await page.evaluate(() => {
      window.drafts.setDraft("running", { value: "next step", images: [] });
      window.drafts.setDraft("alpha", { value: "", images: [{ data: "AAAA", mimeType: "image/png" }] });
    });
    await marker("running").waitFor();
    await marker("alpha").waitFor();
    assert.equal(await row("running").getByRole("img", { name: "Agent running…" }).count(), 1);
    for (const context of ["pinned", "recent", "archive", "group"]) {
      await page.evaluate(context => window.setRowContext(context), context);
      await marker("running").waitFor();
      for (const theme of ["light", "dark"]) {
        await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
        for (const sidebarWidth of [180, 260]) {
          await page.locator("#sidebar").evaluate((el, size) => el.style.width = size + "px", sidebarWidth);
          const bounds = await marker("running").evaluate(el => {
            const icon = el.getBoundingClientRect();
            const row = el.closest(".session-tree-session").getBoundingClientRect();
            return { width: icon.width, height: icon.height, inside: icon.left >= row.left && icon.right <= row.right };
          });
          assert.deepEqual(bounds, { width: 12, height: 12, inside: true });
        }
      }
    }
    // An unopened row restores its stored text and marker after a real reload.
    await page.evaluate(() => window.drafts.flushStoredDrafts());
    await page.reload();
    await input.waitFor();
    await marker("beta").waitFor();
    await marker("running").waitFor();
    assert.equal(await marker("alpha").count(), 0, "image-only drafts follow the existing memory-only persistence");
    await page.evaluate(() => window.drafts.clearDraft("beta"));
    await marker("beta").waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS: ${width}px draft markers follow composer state, reloads, commands and all sidebar views`);
  }
} finally {
  await browser?.close();
  await rm(scratch, { recursive: true, force: true });
}
