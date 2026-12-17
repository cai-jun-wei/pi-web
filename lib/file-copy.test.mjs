import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { readFileTextForCopy } = await createJiti(import.meta.url).import("./file-copy.ts");
const chunk = (content, nextOffset, truncated, mtime = "same") => ({ content, nextOffset, truncated, size: 100, mtime });

function mockRead(t, chunks) {
  let index = 0;
  return t.mock.method(globalThis, "fetch", async () => ({ ok: true, json: async () => chunks[index++] }));
}

test("copy reads the full file across byte offsets and keeps source-session authorization", async t => {
  const fetch = mockRead(t, [chunk("第一段\n", 30, true), chunk("middle\n", 70, true), chunk("last", 100, false)]);
  const signal = new AbortController().signal;
  assert.equal(await readFileTextForCopy("/api/files/data?type=read&sessionId=source", signal), "第一段\nmiddle\nlast");
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0]), [
    "/api/files/data?type=read&sessionId=source",
    "/api/files/data?type=read&sessionId=source&offset=30",
    "/api/files/data?type=read&sessionId=source&offset=70",
  ]);
  assert.ok(fetch.mock.calls.every(call => call.arguments[1].signal === signal));
});

test("copy rejects mixed file versions instead of joining different contents", async t => {
  mockRead(t, [chunk("old", 30, true), chunk("new", 100, false, "changed")]);
  await assert.rejects(readFileTextForCopy("/api/files/data?type=read", new AbortController().signal), /changed/i);
});

test("copy refuses a failed, binary or stalled read instead of silently copying part of a file", async t => {
  const fetch = mockRead(t, [{ error: "Access denied" }]);
  await assert.rejects(readFileTextForCopy("/api/files/data?type=read", new AbortController().signal), /Access denied/);
  fetch.mock.mockImplementation(async () => ({ ok: true, json: async () => ({ binary: true }) }));
  await assert.rejects(readFileTextForCopy("/api/files/data?type=read", new AbortController().signal), /not text/);
  fetch.mock.mockImplementation(async () => ({ ok: true, json: async () => chunk("partial", 0, true) }));
  await assert.rejects(readFileTextForCopy("/api/files/data?type=read", new AbortController().signal), /rest of the file/);
});

test("switching away can abort a large copy before requesting another chunk", async t => {
  const controller = new AbortController();
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    controller.abort();
    return { ok: true, json: async () => chunk("partial", 30, true) };
  });
  await assert.rejects(readFileTextForCopy("/api/files/data?type=read", controller.signal), { name: "AbortError" });
  assert.equal(fetch.mock.callCount(), 1);
});
