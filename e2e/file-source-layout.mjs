import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { chromium } from "playwright";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { highlightedSourceView, lightweightSourceRows } = await jiti.import("../components/FileViewer.tsx");
const { FILE_CODE_STYLE, FILE_LINE_NUMBER_STYLE } = await jiti.import("../lib/file-viewer-source.ts");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { MarkdownBody } = await jiti.import("../components/MarkdownBody.tsx");
const { CodeBlock } = await jiti.import("../components/MermaidBlock.tsx");
const sourceCss = (await readFile(new URL("../app/globals.css", import.meta.url), "utf8")).replace(/^@import[^;]+;/gm, "");
const chat = renderToStaticMarkup(React.createElement(I18nProvider, null,
  React.createElement("div", { className: "chat-content", style: { position: "absolute", visibility: "hidden", width: 300 } },
    React.createElement(MarkdownBody, null, "字体大小 Typography `inline code`\n\n| Column |\n| --- |\n| 内容 |\n\n```text\nfirst line\nsecond line\n```"),
    React.createElement(CodeBlock, { code: "first line\nsecond line", lang: "text", isStreaming: true }),
    React.createElement("textarea", { className: "file-text-editor", defaultValue: "first line\nsecond line" }),
  ),
));

// The production source renderer and its actual CSS, without a running agent
// or dev server. A DOM-only test cannot measure the strip below EOF or sticky
// positioning after sideways scrolling.
export async function checkFileSourceLayout(page) {
  for (const isDark of [false, true]) {
    for (const lightweight of [false, true]) {
      for (const wrapLines of [false, true]) {
        for (const longFile of [false, true]) {
          const lines = longFile ? Array.from({ length: lightweight ? 1001 : 1000 }, (_, i) => `line ${i + 1}`) : ["# Default ignored files", "/shelf/", ""];
          lines[1] = "long source line ".repeat(20);
          const content = lines.join("\n");
          const source = lightweight
            ? React.createElement("div", {
              className: `file-source-view is-lightweight${wrapLines ? " is-wrapped" : ""}`,
              style: { ...FILE_CODE_STYLE, width: wrapLines ? "100%" : "max-content", minWidth: "100%", minHeight: "100%" },
            }, React.createElement("div", { className: "file-source-lines" }, lightweightSourceRows(lines, { start: 2, end: 2 })))
            : highlightedSourceView({ content, language: "text", prismReady: false, isDark, wrapLines, targetLines: { start: 2, end: 2 } });
          await page.setContent(`<style>
            ${sourceCss}
            * { box-sizing: border-box; }
            :root { --font-mono: monospace; --font-mono-weight: 400; --accent: #6699ee;
              --bg: ${isDark ? "#1e1f22" : "#ffffff"}; --bg-panel: ${isDark ? "#27282b" : "#f3f4f5"};
              --border: ${isDark ? "#414348" : "#d0d2d6"}; --text-dim: ${isDark ? "#aaaaaa" : "#555555"}; }
            body { margin: 0; background: var(--bg); }
            .file-viewer-content { height: 500px; overflow: auto; }
          </style><div class="file-viewer-content">${renderToStaticMarkup(source)}</div>${chat}`);
          const measure = () => page.evaluate(() => {
            const box = document.querySelector(".file-viewer-content");
            const view = box.firstElementChild;
            const rows = [...box.querySelectorAll(".file-source-line")];
            const first = rows[0];
            const number = first.firstElementChild;
            const text = first.lastElementChild;
            const gutter = getComputedStyle(view, "::before");
            const range = document.createRange();
            range.selectNodeContents(text);
            return {
              stripHeight: parseFloat(gutter.height),
              viewHeight: view.getBoundingClientRect().height,
              viewportHeight: box.clientHeight,
              gutterWidth: parseFloat(gutter.width),
              numberWidth: number.getBoundingClientRect().width,
              numberLeft: number.getBoundingClientRect().left,
              fontStyle: getComputedStyle(number).fontStyle,
              color: getComputedStyle(number).color,
              gap: range.getBoundingClientRect().left - number.getBoundingClientRect().right,
              lineHeight: first.getBoundingClientRect().height,
              codeFontSize: parseFloat(getComputedStyle(text).fontSize),
              numberFontSize: parseFloat(getComputedStyle(number).fontSize),
              numberLineHeight: parseFloat(getComputedStyle(number).lineHeight),
              chatType: [...document.querySelectorAll(".chat-content :is(.markdown-body, .markdown-inline-code, table, pre), .file-text-editor")].map(element => {
                const style = getComputedStyle(element);
                return { editor: element.matches(".file-text-editor"), fontSize: parseFloat(style.fontSize), lineHeight: parseFloat(style.lineHeight) };
              }),
              nextTop: rows[1].getBoundingClientRect().top - first.getBoundingClientRect().top,
              highlighted: getComputedStyle(rows[1]).backgroundColor !== "rgba(0, 0, 0, 0)",
              overflows: box.scrollWidth > box.clientWidth,
              text: rows.map(row => row.lastElementChild.textContent.replace(/\n$/, "")).join("\n"),
            };
          });
          const before = await measure();
          const label = JSON.stringify({ isDark, lightweight, wrapLines, longFile, width: page.viewportSize().width });
          assert.ok(before.stripHeight >= before.viewportHeight, `gutter fills the viewport: ${label}`);
          assert.ok(Math.abs(before.stripHeight - before.viewHeight) < 1, `gutter fills the file: ${label}`);
          assert.equal(before.gutterWidth, FILE_LINE_NUMBER_STYLE.width, label);
          assert.equal(before.numberWidth, before.gutterWidth, label);
          assert.equal(before.fontStyle, "normal", label);
          assert.equal(before.color, isDark ? "rgb(170, 170, 170)" : "rgb(85, 85, 85)", label);
          assert.equal(before.gap, 8, label);
          assert.equal(before.lineHeight, before.nextTop, label);
          assert.equal(before.highlighted, true, label);
          assert.equal(before.overflows, !wrapLines, label);
          assert.equal(before.text, content, `source text and blank lines survive: ${label}`);
          if (!wrapLines) {
            await page.locator(".file-viewer-content").evaluate(box => { box.scrollLeft = 160; });
            const after = await measure();
            assert.equal(after.numberLeft, before.numberLeft - (lightweight ? 160 : 0), `gutter scroll policy: ${label}`);
            const hit = await page.evaluate(() => {
              const element = document.elementFromPoint(24, 10);
              return element?.textContent;
            });
            if (!lightweight) assert.equal(hit, "1", `sticky strip must leave numbers visible: ${label}`);
          }
          if (!longFile) {
            for (const fontSize of [12, 18, 24, 14]) {
              await page.evaluate(size => document.documentElement.style.setProperty("--chat-content-font-size", `${size}px`), fontSize);
              const resized = await measure();
              assert.equal(resized.codeFontSize, fontSize, `source follows chat size ${fontSize}: ${label}`);
              assert.equal(resized.numberFontSize, fontSize - 2, `gutter scales with code: ${label}`);
              const sharedLineHeight = resized.chatType[0].lineHeight;
              for (const type of resized.chatType) {
                const expectedSize = type.editor && page.viewportSize().width <= 640 ? Math.max(16, fontSize) : fontSize;
                assert.equal(type.fontSize, expectedSize, `chat and editor follow the reading size: ${label}`);
                assert.ok(Math.abs(type.lineHeight - sharedLineHeight * expectedSize / fontSize) < 0.01, `chat and editor share the line height: ${label}`);
              }
              assert.equal(resized.numberLineHeight, sharedLineHeight, `gutter shares the chat line box: ${label}`);
              assert.ok(Math.abs(resized.lineHeight - sharedLineHeight) < 0.02, `source shares the chat line box: ${label}`);
              assert.equal(resized.lineHeight, resized.nextTop, `resized rows stay aligned: ${label}`);
            }
          }
        }
      }
    }
  }
  console.log(`PASS: source gutter, spacing, wrapping and scrolling at ${page.viewportSize().width}px in light and dark`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
  try {
    for (const width of [760, 375]) {
      const page = await browser.newPage({ viewport: { width, height: 600 } });
      await checkFileSourceLayout(page);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
