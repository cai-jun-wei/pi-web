import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createJiti } from "jiti";

// The hook runs against the React stand-in and a scripted fetch: each request
// takes the next answer in line.
const shimPath = fileURLToPath(new URL("./__fixtures__/react-hook-shim.mjs", import.meta.url));
const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { react: shimPath } });
const { renderHook } = await import(pathToFileURL(shimPath).href);
const { useSessionUiState } = await jiti.import("./useSessionUiState.ts");

const answers = [];
const requests = [];
globalThis.fetch = async (url, init = {}) => {
  const method = init.method ?? "GET";
  requests.push({ url, method, body: init.body === undefined ? undefined : JSON.parse(init.body) });
  const answer = answers.shift();
  if (!answer) throw new Error(`no answer scripted for ${method} ${url}`);
  return answer();
};

const json = (status, body) => () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const served = (state) => json(200, { state });
const refused = (status, error) => json(status, { error });
const offline = () => () => Promise.reject(new TypeError("fetch failed"));
const uiState = (revision, extra = {}) => ({ version: 1, revision, sessions: {}, projects: {}, ...extra });

/** Lets the scripted fetches and their JSON bodies resolve, then renders what they set. */
async function settle(hook) {
  for (let index = 0; index < 5; index++) await new Promise((resolve) => setImmediate(resolve));
  hook.flush();
}

const mounted = [];
test.afterEach(() => {
  for (const hook of mounted.splice(0)) hook.unmount();
  assert.equal(answers.length, 0, "every scripted answer was used");
  requests.length = 0;
});

function render() {
  const hook = renderHook(useSessionUiState);
  mounted.push(hook);
  return hook;
}

test("a failed first GET settles loaded but not synced; a write response syncs it for good", async () => {
  answers.push(refused(500, "disk on fire"));
  const hook = render();
  await settle(hook);
  assert.equal(hook.result.loaded, true);
  assert.equal(hook.result.synced, false, "an empty local state is no server state");
  assert.equal(hook.result.error, "disk on fire");

  // An accepted write adopts the server's answer: synced.
  answers.push(served(uiState(4, { projectOrder: ["/new", "/old"] })));
  const write = hook.result.apply({ action: "add-projects", keys: ["/new"] });
  hook.flush();
  assert.deepEqual(hook.result.state.projectOrder, ["/new"], "applied at once");
  assert.equal(hook.result.synced, false, "not before the server answered");
  assert.equal(await write, true);
  hook.flush();
  assert.equal(hook.result.synced, true);
  assert.equal(hook.result.error, null);
  assert.deepEqual(hook.result.state.projectOrder, ["/new", "/old"]);

  // A refused write whose rollback GET fails too, then a failed refresh: synced stays.
  answers.push(refused(400, "nope"), offline());
  assert.equal(await hook.result.apply({ action: "move-project", projectKey: "/old", anchorKey: "/new", position: "before", add: [] }), false);
  hook.flush();
  assert.equal(hook.result.synced, true);
  assert.equal(hook.result.error, "fetch failed");
  answers.push(offline());
  hook.result.noteRevision(9);
  await settle(hook);
  assert.equal(hook.result.synced, true);
  assert.deepEqual(requests.map(({ method }) => method), ["GET", "POST", "POST", "GET", "GET"]);
});

test("bookmarks update optimistically, roll back on refusal and arrive from another browser", async () => {
  answers.push(served(uiState(1)));
  const hook = render();
  await settle(hook);
  answers.push(served(uiState(2, { sessions: { a: { bookmarkedAt: 42 } } })));
  const add = hook.result.apply({ action: "set", ids: ["a"], bookmarked: true });
  hook.flush();
  assert.equal(typeof hook.result.state.sessions.a.bookmarkedAt, "number");
  assert.equal(await add, true);
  hook.flush();
  assert.equal(hook.result.state.sessions.a.bookmarkedAt, 42);

  answers.push(refused(409, "locked"), served(uiState(2, { sessions: { a: { bookmarkedAt: 42 } } })));
  const remove = hook.result.apply({ action: "set", ids: ["a"], bookmarked: false });
  hook.flush();
  assert.equal(hook.result.state.sessions.a, undefined);
  assert.equal(await remove, false);
  await settle(hook);
  assert.equal(hook.result.state.sessions.a.bookmarkedAt, 42, "failed removal restores the server state");

  answers.push(served(uiState(3)));
  hook.result.noteRevision(3);
  await settle(hook);
  assert.deepEqual(hook.result.state.sessions, {}, "another browser's removal arrives through the revision poll");
  assert.deepEqual(requests.filter((entry) => entry.method === "POST").map((entry) => entry.body), [
    { action: "set", ids: ["a"], bookmarked: true },
    { action: "set", ids: ["a"], bookmarked: false },
  ]);
});

test("queued recolors replay over server answers, roll back on refusal and synchronize by revision", async () => {
  const stored = (revision, bookmarkColor) => uiState(revision, { sessions: { a: { bookmarkedAt: 42, bookmarkColor } } });
  answers.push(served(stored(1, "amber")));
  const hook = render();
  await settle(hook);
  answers.push(served(stored(2, "blue")), refused(409, "locked"), served(stored(2, "blue")));
  const blue = hook.result.apply({ action: "set", ids: ["a"], bookmarked: true, bookmarkColor: "blue" });
  const red = hook.result.apply({ action: "set", ids: ["a"], bookmarked: true, bookmarkColor: "red" });
  hook.flush();
  assert.equal(hook.result.state.sessions.a.bookmarkColor, "red", "the last queued choice is visible immediately");
  assert.equal(hook.result.state.sessions.a.bookmarkedAt, 42);
  assert.equal(await blue, true);
  assert.equal(await red, false);
  await settle(hook);
  assert.deepEqual(hook.result.state, stored(2, "blue"));
  answers.push(served(stored(3, "purple")));
  hook.result.noteRevision(3);
  await settle(hook);
  assert.deepEqual(hook.result.state, stored(3, "purple"), "a color-only change in another browser arrives");
});

test("a successful first GET sets loaded and synced together and adopts the server's state", async () => {
  answers.push(served(uiState(2, { projectOrder: ["/b", "/a"] })));
  const hook = render();
  assert.equal(hook.result.loaded, false);
  assert.equal(hook.result.synced, false);
  await settle(hook);
  assert.equal(hook.result.loaded, true);
  assert.equal(hook.result.synced, true);
  assert.equal(hook.result.error, null);
  assert.deepEqual(hook.result.state.projectOrder, ["/b", "/a"]);

  // A later GET that fails keeps both, and the state it had.
  answers.push(refused(503, "busy"));
  hook.result.noteRevision(3);
  await settle(hook);
  assert.equal(hook.result.loaded, true);
  assert.equal(hook.result.synced, true);
  assert.equal(hook.result.error, "busy");
  assert.deepEqual(hook.result.state.projectOrder, ["/b", "/a"]);
});
