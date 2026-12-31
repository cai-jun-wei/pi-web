import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

// Exercise the production transcript and SSE handling with browser-local fixtures.
// This needs neither a live model nor access to the running dev server's sessions.
const require = createRequire(import.meta.url);
const { webpack } = require("next/dist/compiled/webpack/webpack");
const root = fileURLToPath(new URL("..", import.meta.url));
const scratch = await mkdtemp(path.join(tmpdir(), "pi-transcript-process-"));
const session = { id: "process-fixture", filePath: "/fixture/session.jsonl", cwd: "/fixture", created: "2026-01-01", modified: "2026-01-01", messageCount: 5, firstMessage: "Inspect the project" };
const assistant = (content, extra = {}) => ({ role: "assistant", provider: "fixture", model: "model", timestamp: 1000, content, ...extra });
const tool = (id) => ({ type: "toolCall", toolCallId: id, toolName: "bash", input: { command: `echo ${id}` } });
const messages = [
  { role: "user", content: "Inspect the project", timestamp: 1000 },
  assistant([{ type: "text", text: "First progress update" }, tool("first")]),
  assistant([{ type: "thinking", thinking: "Detailed reasoning" }, tool("second")]),
  assistant([{ type: "text", text: "Second progress update" }, tool("third")]),
  assistant([{ type: "text", text: "Finished checking" }], { stopReason: "stop", durationMs: 1000 }),
];
const context = { messages, entryIds: messages.map((_, index) => `entry-${index}`), oldestEntryId: "entry-0", hasMore: false, turnsBefore: 0, thinkingLevel: "off", model: null };
let browser;
try {
  const loader = path.join(scratch, "typescript-loader.cjs");
  await writeFile(loader, `const ts = require(${JSON.stringify(require.resolve("typescript"))}); module.exports = source => ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;`);
  const entry = path.join(scratch, "fixture.tsx");
  const cssLoader = path.join(scratch, "css-loader.cjs");
  await writeFile(cssLoader, `module.exports = source => {
    const names = Object.fromEntries([...source.matchAll(/\\.([\\w-]+)/g)].map(match => [match[1], match[1]]));
    return "const style = document.createElement('style'); style.textContent = " + JSON.stringify(source) + "; document.head.appendChild(style); export default " + JSON.stringify(names);
  };`);
  await writeFile(entry, `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { ChatWindow } from '@/components/ChatWindow';
    import { I18nProvider } from '@/hooks/useI18n';
    class FixtureEventSource extends EventTarget {
      readyState = 1;
      constructor(url) { super(); window.fixtureStream = this; }
      close() { this.readyState = 2; }
    }
    // Exercise the direct EventSource path: this fixture has no shared worker server.
    window.SharedWorker = undefined;
    window.EventSource = FixtureEventSource;
    window.emitAgentEvent = event => window.fixtureStream.onmessage({ data: JSON.stringify(event) });
    createRoot(document.getElementById('fixture')).render(<I18nProvider>
      <ChatWindow session={${JSON.stringify(session)}} newSessionCwd={null} newSessionDraftKey={null} soundEnabled={false} />
    </I18nProvider>);
  `);
  await new Promise((resolve, reject) => {
    const compiler = webpack({
      mode: "development", target: "web", devtool: false, context: root, entry,
      output: { path: scratch, filename: "bundle.js" },
      plugins: [new webpack.DefinePlugin({ "process.env": JSON.stringify({ NODE_ENV: "development" }) })],
      resolve: { extensions: [".tsx", ".ts", ".js"], alias: { "@": root }, modules: [path.join(root, "node_modules"), "node_modules"] },
      module: { rules: [
        { test: /\.tsx?$/, exclude: /node_modules/, use: loader },
        { test: /\.css$/, use: cssLoader },
      ] },
    });
    compiler.run((error, stats) => compiler.close(() => {
      if (error) reject(error);
      else if (stats.hasErrors()) reject(new Error(stats.toString({ all: false, errors: true })));
      else resolve();
    }));
  });
  const bundle = await readFile(path.join(scratch, "bundle.js"));
  const css = (await readFile(path.join(root, "app/globals.css"), "utf8")).replace(/^@import[^;]+;/gm, "");
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || "msedge" });
  for (const { width, side } of [
    { width: 1280, side: false }, { width: 375, side: false },
    { width: 1280, side: true }, { width: 375, side: true },
  ]) {
    const activeMessages = side ? [
      { role: "user", content: "Inherited parent question", timestamp: 500 },
      assistant([{ type: "text", text: "Inherited parent answer" }], { model: "parent-model", stopReason: "stop" }),
      { role: "custom", customType: "pi-web:side-boundary", display: false, content: "Side chat", timestamp: 900 },
      ...messages,
    ] : messages;
    const activeContext = { ...context, messages: activeMessages, entryIds: activeMessages.map((_, index) => `entry-${index}`) };
    const page = await browser.newPage({ viewport: { width, height: 800 }, locale: "en-US" });
    const errors = [];
    page.on("pageerror", error => {
      errors.push(error.message);
      console.error(error.stack);
    });
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/bundle.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: bundle });
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: `<meta charset="utf-8"><style>${css}\n* { box-sizing: border-box; } :root { --font-mono: Consolas, monospace; } body { margin: 0; } #fixture { height: 100vh; display: flex; }</style><div id="fixture"></div><script src="/bundle.js"></script>` });
      if (url.pathname === `/api/sessions/${session.id}`) return route.fulfill({ json: { sessionId: session.id, filePath: session.filePath, totalActiveMs: 0, tree: [], leafId: activeContext.entryIds.at(-1), context: activeContext } });
      if (url.pathname === "/api/models") return route.fulfill({ json: { models: {}, modelList: [] } });
      if (url.pathname.endsWith("/context")) return route.fulfill({ json: { context: activeContext } });
      return route.fulfill({ json: { state: {}, running: false, commands: [], tools: [] } });
    });
    await page.goto("http://transcript-process.test/");
    await page.getByText("Finished checking", { exact: true }).waitFor({ timeout: 10_000 }).catch(async error => {
      throw new Error(`${error.message}\nBrowser errors: ${errors.join("; ")}\nPage text: ${await page.locator("body").innerText()}`);
    });
    if (side) {
      assert.equal(await page.getByText("Inherited parent answer", { exact: true }).count(), 0);
      assert.equal(await page.locator("[data-model-change]").count(), 0, "a hidden parent model does not mark the side chat's first reply as a switch");
      const toggle = page.getByRole("button", { name: "Show parent history", exact: true });
      await toggle.focus();
      await toggle.press("Enter");
      await page.getByText("Inherited parent answer", { exact: true }).waitFor();
      assert.equal(await page.locator("[data-model-change]").count(), 1, "expanded history includes the switch from the parent model");
      await page.getByRole("button", { name: "Hide parent history", exact: true }).press("Space");
      assert.equal(await page.getByText("Inherited parent answer", { exact: true }).count(), 0);
      assert.equal(await page.locator("[data-model-change]").count(), 0);
    }
    const groups = page.locator("[data-process-details]");
    const disclosures = groups.locator("[data-process-header] > button");
    assert.equal(await groups.count(), 2, "consecutive calls across messages share a fold");
    assert.equal(await page.getByText("First progress update", { exact: true }).isVisible(), true);
    assert.equal(await page.getByText("Second progress update", { exact: true }).isVisible(), true);
    assert.equal(await page.getByText("echo first", { exact: true }).count(), 0);
    assert.equal(await page.getByText("Detailed reasoning", { exact: true }).count(), 0);
    assert.equal(await page.locator("[data-model-change]").count(), 0, "a single-model history has no repeated model labels");
    assert.match(await disclosures.first().innerText(), /^2 tool calls$/);
    assert.doesNotMatch(await disclosures.first().innerText(), /messages|\$/);
    await disclosures.first().focus();
    await disclosures.first().press("Enter");
    await page.getByText("echo second", { exact: true }).waitFor();
    await disclosures.first().press("Space");
    assert.equal(await page.getByText("echo second", { exact: true }).count(), 0);

    // Append calls while the agent runs: the group grows and retains a manual toggle.
    await page.evaluate(message => {
      window.emitAgentEvent({ type: "connected" });
      window.emitAgentEvent({ type: "agent_start" });
      window.emitAgentEvent({ type: "message_end", message });
    }, assistant([tool("live-first")]));
    await page.waitForFunction(() => document.querySelectorAll("[data-process-details]").length === 3);
    await groups.last().getByRole("button", { name: /^Process details/ }).waitFor();
    const live = groups.last().locator("[data-process-header] > button");
    await live.click();
    await page.getByText("echo live-first", { exact: true }).waitFor();
    await page.evaluate(message => window.emitAgentEvent({ type: "message_end", message }), assistant([tool("live-second")]));
    await page.getByText("echo live-second", { exact: true }).waitFor();
    assert.equal(await live.getAttribute("aria-expanded"), "true");
    await live.click();
    assert.equal(await page.getByText("echo live-second", { exact: true }).count(), 0);

    // Stream a mixed response: the prose stays visible, activity stays collapsed.
    const streamed = assistant([
      { type: "thinking", thinking: "Streaming private reasoning" },
      { type: "text", text: "Streaming progress update" },
      tool("streaming-call"),
    ], { timestamp: 2000, model: "second-model" });
    await page.evaluate(message => {
      window.emitAgentEvent({ type: "message_start", message });
      window.emitAgentEvent({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 1, delta: " continued" } });
    }, streamed);
    await page.getByText("Streaming progress update continued", { exact: true }).waitFor();
    assert.equal(await page.getByText("Streaming private reasoning", { exact: true }).count(), 0);
    assert.equal(await page.getByText("echo streaming-call", { exact: true }).count(), 0);
    await page.locator("[data-generation-status] [data-streaming-metrics]").waitFor();
    await page.locator("[data-stream-token-rate]").waitFor();
    assert.equal(await page.locator("[data-message-role='assistant'] [data-streaming-metrics]").count(), 0);
    assert.equal(await page.locator("[data-model-change]").count(), 1);
    assert.equal(await page.getByText("Switched to fixture/second-model", { exact: true }).isVisible(), true);
    await page.evaluate(message => {
      window.emitAgentEvent({ type: "message_end", message });
      window.emitAgentEvent({ type: "message_start", message: { ...message, timestamp: 3000, content: [{ type: "text", text: "Continuing with the same model" }] } });
    }, streamed);
    await page.getByText("Continuing with the same model", { exact: true }).waitFor();
    assert.equal(await page.locator("[data-model-change]").count(), 1, "a switch is marked once across streamed and completed messages");
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    console.log(`PASS: ${width}px ${side ? "side chat with inherited history" : "main chat"}, transcript text, grouped activity, keyboard toggles, live append, and streaming`);
    await page.close();
  }
} finally {
  await browser?.close();
  await rm(scratch, { recursive: true, force: true });
}
