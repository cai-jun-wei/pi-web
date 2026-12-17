import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { chromium } from "playwright";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { MessageView } = await jiti.import("../components/MessageView.tsx");
const { MarkdownBody } = await jiti.import("../components/MarkdownBody.tsx");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");

const prose = "我先查金融机构列表和详情接口的后端实现、前端调用页面及现有权限配置，再整理修复方案。";
const denseList = [
  '- The root keeps the document scroll lock at 100%: `html, body` have `overflow: hidden` and `overscroll-behavior: none`, so a pane boundary cannot move the app shell. A zoomed page uses `html[data-zoomed]` and `overflow: visible`.',
  '- The keyboard layout uses `@media (max-width: 640px), (pointer: coarse) and (max-height: 500px)` to hide `.chat-input-controls`, `.extension-status-shelf` and `.new-session-context`, while preserving the model picker and its keyboard focus.',
  `- 中文和 English 混排，长代码也要换行：\`${'html[data-keyboard-open] .chat-content .markdown-inline-code '.repeat(6)}\`，后续文字仍然清晰。`,
].join('\n');
const cases = [
  { role: "user", content: "继续" },
  { role: "user", content: "看一下 `1.1` 列表及详情接口鉴权与数据权限，出个修复方案。" },
  { role: "assistant", content: [{ type: "text", text: prose }] },
  { role: "assistant", content: [{ type: "text", text: `${prose}\n\n**核对结果**\n\n| 内容 | 核对结果 |\n| --- | --- |\n| SQL 注入 | 检查 \`orderColumn\` 参数。 |\n\n1. 已核对。\n2. 待修复。\n\n已记录至工作日报。` }] },
  { role: "assistant", content: [{ type: "text", text: denseList }] },
  { role: "user", content: Array.from({ length: 80 }, (_, i) => `${i + 1}. ${prose}`).join("\n") },
];
const markup = cases.map((message) => renderToStaticMarkup(React.createElement(
  I18nProvider, null, React.createElement(MessageView, { message }),
)));

const previewMarkup = renderToStaticMarkup(React.createElement(
  I18nProvider, null, React.createElement(MarkdownBody, { className: "markdown-file-preview" }, denseList),
));

// Real font metrics and scroll geometry matter: a 1–2px overflow is enough
// to put an almost full-height scrollbar beside an otherwise short message.
export async function checkChatMarkdownOverflow(page) {
  const failures = await page.evaluate(({ markup, previewMarkup }) => {
    const fixture = document.createElement("div");
    fixture.style.cssText = "position:fixed;top:0;left:0;width:min(820px, calc(100vw - 32px));visibility:hidden";
    fixture.innerHTML = `<div class="chat-content">${markup.map((html, i) => `<section data-case="${i}">${html}</section>`).join("")}</div><section data-case="preview">${previewMarkup}</section>`;
    document.body.append(fixture);
    const failures = [];
    try {
      for (const font of ["monospace", "Consolas, monospace", '"Microsoft YaHei", sans-serif', '"Segoe UI", sans-serif', "serif"]) {
        fixture.style.fontFamily = font;
        for (const size of [12, 14, 16, 18, 24]) {
          fixture.style.setProperty("--chat-content-font-size", `${size}px`);
          for (const body of fixture.querySelectorAll(".markdown-body")) {
            const label = `${font}, ${size}px, case ${body.closest("section").dataset.case}`;
            if (getComputedStyle(body).overflowY !== "visible") failures.push(`${label}: Markdown became a vertical scroll container`);
            if (body.scrollHeight > body.clientHeight) failures.push(`${label}: text exceeds its box`);
            for (const item of body.querySelectorAll("li")) {
              const fragments = [...item.querySelectorAll(".markdown-inline-code")]
                .flatMap(code => [...code.getClientRects()])
                .filter(rect => rect.width > 0)
                .sort((a, b) => a.top - b.top);
              for (let i = 1; i < fragments.length; i++) {
                const previous = fragments[i - 1];
                const current = fragments[i];
                if (current.top > previous.top + 1 && current.top < previous.bottom - 0.5) {
                  failures.push(`${label}: inline code backgrounds overlap between wrapped lines`);
                }
              }
            }
            if (body.matches(".markdown-user-message")) {
              const cap = body.parentElement;
              if (body.closest("section").dataset.case === String(markup.length - 1)) {
                if (cap.clientHeight > 300 || cap.scrollHeight <= cap.clientHeight) failures.push(`${label}: long message lost its height cap`);
                cap.scrollTop = 40;
                if (cap.scrollTop === 0) failures.push(`${label}: long message cannot scroll`);
              } else if (cap.scrollHeight > cap.clientHeight) {
                failures.push(`${label}: short user message has a scrollbar`);
              }
            }
          }
        }
      }
    } finally {
      fixture.remove();
    }
    return failures;
  }, { markup, previewMarkup });
  assert.deepEqual(failures, []);
  console.log("PASS: Markdown inline code does not overlap; short messages have no spurious scrollbars; long messages scroll");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  const browser = await chromium.launch({ channel: process.argv[2] });
  try {
    for (const width of [1280, 375, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      await page.setContent("<!doctype html><body></body>");
      await page.addStyleTag({ content: css.replace(/^@import[^;]+;/gm, "") });
      await checkChatMarkdownOverflow(page);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
