import type { CSSProperties } from "react";
import vscDarkPlus from "react-syntax-highlighter/dist/esm/styles/prism/vsc-dark-plus";

// Both chat fences and file/diff views use these semantic colors. A palette
// can override them through CSS without retokenizing an unchanged code block.
const tokenGroups: Record<string, string[]> = {
  text: ["punctuation", "operator", "class-name", "maybe-class-name", "console", "parameter", "interpolation", "variable", "imports.maybe-class-name", "exports.maybe-class-name", "namespace", "attr-value.punctuation.attr-equals", "tag.punctuation", "atrule.url.punctuation", ".language-html .language-css .token.punctuation", ".language-html .language-javascript .token.punctuation", ".language-html .token.punctuation"],
  comment: ["comment", "prolog", "cdata"],
  keyword: ["keyword", "keyword.module", "keyword.control-flow", "boolean", "builtin", "operator.arrow", "important", "escape", "punctuation.interpolation-punctuation", "doctype.doctype-tag"],
  string: ["string", "char", "attr-value", "attr-value.punctuation", "regex", "inserted"],
  number: ["number", "unit", "symbol"],
  function: ["function", "function.maybe-class-name", "atrule.url.function", ".language-regex .token.anchor"],
  property: ["property", "constant", "attr-name"],
  metadata: ["tag", "selector", "entity", "atrule", "atrule.rule", "atrule.url", "doctype.name"],
};
const tokenColors = new Map(Object.entries(tokenGroups).flatMap(([group, tokens]) => tokens.map((token) => [token, group] as const)));

export const darkCodeTheme: Record<string, CSSProperties> = Object.fromEntries(
  Object.entries(vscDarkPlus).map(([selector, style]) => {
    const next = { ...style };
    const group = /^(pre|code)\[/.test(selector) ? "text" : tokenColors.get(selector);
    if (group && next.color) next.color = `var(--code-${group}, ${next.color})`;
    // The views own the pre background. Dropping the dark shorthand also
    // avoids React clearing it beside the light theme's backgroundColor.
    if (selector === 'pre[class*="language-"]') delete next.background;
    return [selector, next];
  }),
);
