import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// These commands return their output to the browser, not a desktop console.
// Inspect the call options so the regression is checked on every platform.
const backgroundCommands = new Map([
  ["lib/git-changes.ts", 1],
  ["lib/worktree.ts", 1],
  ["lib/file-tree-visibility.ts", 1],
  ["app/api/file-index/route.ts", 1],
  ["lib/npx.ts", 1],
  ["lib/plugin-updates.ts", 1],
  ["lib/skill-updates.ts", 3],
  ["app/api/sessions/[id]/export/route.ts", 1],
]);

for (const [file, expectedCalls] of backgroundCommands) {
  test(`${file} hides its background command windows`, () => {
    const source = ts.createSourceFile(
      file,
      readFileSync(new URL(`../${file}`, import.meta.url), "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    let calls = 0;
    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)
        && ["execFile", "execFileAsync"].includes(node.expression.text)) {
        calls++;
        const options = node.arguments[2];
        assert.ok(options && ts.isObjectLiteralExpression(options), `${file}: explicit process options`);
        const hidden = options.properties.find((property) => ts.isPropertyAssignment(property)
          && property.name.getText(source) === "windowsHide");
        assert.equal(hidden?.initializer.kind, ts.SyntaxKind.TrueKeyword,
          `${file}: background commands must pass windowsHide: true`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    assert.equal(calls, expectedCalls, `${file}: all command call sites were inspected`);
  });
}
