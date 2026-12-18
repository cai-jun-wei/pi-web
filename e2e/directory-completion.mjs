import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { chromium } from "playwright";

// Mount the production picker and serve its actual browse handler over real
// temporary folders. No running agent or changes to .next are needed.
const require = createRequire(import.meta.url);
const { webpack } = require("next/dist/compiled/webpack/webpack");
const root = fileURLToPath(new URL("..", import.meta.url));
const scratch = await mkdtemp(path.join(tmpdir(), "pi-directory-completion-"));
const jiti = createJiti(import.meta.url, { alias: { "@": root } });
const { GET } = await jiti.import("../app/api/cwd/browse/route.ts");
const { NextRequest } = await jiti.import("next/server");
let browser;
try {
  const fixtures = path.join(scratch, "folders");
  for (const folder of ["alpha/alpha-one", "alpha/alpha-two", "beta/beta-only", "项目 文件/测试"]) {
    await mkdir(path.join(fixtures, folder), { recursive: true });
  }
  await writeFile(path.join(fixtures, "alpha-file.txt"), "not a directory");
  const fixtureRoot = await realpath(fixtures);
  const alpha = path.join(fixtureRoot, "alpha");
  const beta = path.join(fixtureRoot, "beta");
  const loader = path.join(scratch, "typescript-loader.cjs");
  await writeFile(loader, `const ts = require(${JSON.stringify(require.resolve("typescript"))}); module.exports = source => ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;`);
  const entry = path.join(scratch, "fixture.tsx");
  await writeFile(entry, `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { DirectoryPicker } from '@/components/DirectoryPicker';
    import { I18nProvider } from '@/hooks/useI18n';
    window.cancelCount = 0;
    createRoot(document.getElementById('fixture')).render(<I18nProvider>
      <DirectoryPicker initialPath={${JSON.stringify(fixtureRoot)}} onCancel={() => window.cancelCount++} onSelect={value => window.selectedPath = value} />
    </I18nProvider>);
  `);
  await new Promise((resolve, reject) => {
    const compiler = webpack({
      mode: "development", target: "web", devtool: false, context: root, entry,
      output: { path: scratch, filename: "bundle.js" },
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
  const css = (await readFile(path.join(root, "app/globals.css"), "utf8")).replace(/^@import[^;]+;/gm, "");
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || "msedge" });
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, locale: "en-US" });
    const errors = [];
    const requests = [];
    page.on("pageerror", error => errors.push(error.message));
    let holdPath;
    let releaseHeld;
    let heldAnswer;
    let heldRequest;
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/bundle.js") return route.fulfill({ contentType: "text/javascript", body: bundle });
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: `<style>${css}\n* { box-sizing: border-box; } :root { --font-mono: Consolas, monospace; }</style><div id="fixture"></div><script src="/bundle.js"></script>` });
      if (url.pathname === "/api/cwd/browse") {
        requests.push(url.searchParams.get("path"));
        const response = await GET(new NextRequest(url));
        const body = await response.text();
        if (url.searchParams.get("path") === holdPath) {
          heldRequest?.();
          await heldAnswer;
        }
        return route.fulfill({ status: response.status, contentType: "application/json", body });
      }
      return route.abort();
    });
    await page.goto("http://directory-picker.test/");
    const input = page.getByRole("combobox");
    const options = page.getByRole("option");
    const listbox = page.getByRole("listbox");
    const browsed = page.locator(".directory-picker-entry");
    await browsed.filter({ hasText: "alpha" }).waitFor();
    await page.waitForFunction(expected => document.querySelector("input.directory-picker-path")?.value === expected, fixtureRoot);

    await input.fill(path.join(fixtureRoot, "AL"));
    await options.getByText("alpha", { exact: true }).waitFor();
    assert.equal(await options.count(), 1, "only real directories matching the prefix are offered, ignoring case");
    assert.equal(await browsed.count(), 3, "completion leaves the browsed list intact");
    const requestCount = requests.length;
    await input.press("p");
    await options.getByText("alpha", { exact: true }).waitFor();
    await page.waitForTimeout(200);
    assert.equal(requests.length, requestCount, "typing within one parent filters the same directory listing");
    await input.press("ArrowDown");
    assert.equal(await input.getAttribute("aria-activedescendant"), await options.first().getAttribute("id"));
    await input.press("Enter");
    assert.equal(await input.inputValue(), alpha + path.sep, "Enter completes the active folder");
    await options.getByText("alpha-one", { exact: true }).waitFor();
    await input.press("ArrowUp");
    assert.equal(await options.last().getAttribute("aria-selected"), "true");
    await input.press("Escape");
    await listbox.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => window.cancelCount), 0, "Escape dismisses suggestions first");
    await input.press("Escape");
    assert.equal(await page.evaluate(() => window.cancelCount), 1, "a second Escape dismisses the picker");

    await input.fill(path.join(fixtureRoot, "be"));
    await options.getByText("beta", { exact: true }).waitFor();
    await input.press("Tab");
    assert.equal(await input.inputValue(), beta + path.sep, "Tab accepts the first match");
    await options.getByText("beta-only", { exact: true }).waitFor();
    await options.first().click();
    assert.equal(await input.inputValue(), path.join(beta, "beta-only") + path.sep, "click completes the directory");
    await page.getByRole("button", { name: "Select this folder", exact: true }).click();
    await page.waitForFunction(expected => window.selectedPath === expected, await realpath(path.join(beta, "beta-only")));

    await input.fill(path.join(alpha, "al"));
    await options.getByText("alpha-one", { exact: true }).waitFor();
    await input.press("Shift+Tab");
    await listbox.waitFor({ state: "detached" });
    assert.equal(await input.evaluate(element => element === document.activeElement), false, "Shift+Tab leaves the input");

    // An aborted, late answer must not replace the new parent's suggestions.
    await input.fill("");
    holdPath = alpha + path.sep;
    heldAnswer = new Promise(resolve => { releaseHeld = resolve; });
    const started = new Promise(resolve => { heldRequest = resolve; });
    await input.fill(path.join(alpha, "al"));
    await Promise.race([started, new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error("completion request did not start")), 10_000);
      timer.unref();
    })]);
    await input.fill(path.join(beta, "be"));
    await options.getByText("beta-only", { exact: true }).waitFor();
    releaseHeld();
    holdPath = undefined;
    await page.waitForTimeout(100);
    assert.deepEqual(await options.allTextContents(), ["beta-only"], "a late result from the old parent stays hidden");

    await input.fill(path.join(fixtureRoot, "missing", "child"));
    await listbox.waitFor({ state: "detached" });
    await page.waitForTimeout(250);
    assert.equal(await page.getByText("Directory does not exist", { exact: true }).count(), 0, "a missing completion parent is quiet");
    await input.press("Escape");
    assert.equal(await page.evaluate(() => window.cancelCount), 2, "Escape without visible suggestions dismisses the picker immediately");
    await input.press("Enter");
    await page.getByText("Directory does not exist", { exact: true }).waitFor();

    await input.fill(path.join(fixtureRoot, "项目"));
    await options.getByText("项目 文件", { exact: true }).waitFor();
    await input.press("Tab");
    await options.getByText("测试", { exact: true }).waitFor();
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const box = await listbox.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width, `${theme}: suggestions fit at ${width}px`);
      if (width === 375) assert.ok((await options.first().boundingBox()).height >= 44, "phone suggestions have a 44px touch target");
    }
    assert.deepEqual(errors, [], "the picker has no browser errors");
    console.log(`PASS: directory completion, real browse handler, keyboard, mouse, races, missing paths and themes at ${width}px`);
    await page.close();
  }
} finally {
  await browser?.close();
  await rm(scratch, { recursive: true, force: true });
}
