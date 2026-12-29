import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const scratch = await mkdtemp(path.join(os.tmpdir(), "pi-web-open-file-"));
const root = path.join(scratch, "project");
const outside = path.join(scratch, "outside");
await mkdir(root);
await mkdir(outside);
process.env.PI_CODING_AGENT_DIR = path.join(scratch, "agent");
const launcher = path.join(scratch, "launcher.cjs");
await writeFile(launcher, `exports.launchDefaultApplication = async target => {
  globalThis.__fileOpenCalls.push(target);
  if (globalThis.__fileOpenFailure) throw new Error(globalThis.__fileOpenFailure);
};`);
const jiti = createJiti(import.meta.url, {
  alias: { "@/lib/open-file": launcher, "@": process.cwd() },
  moduleCache: false,
});
const { POST } = await jiti.import("./route.ts");
const file = path.join(root, "中文 报告 (1).docx");
await writeFile(file, "fixture");
const externalFile = path.join(outside, "outside.docx");
await writeFile(externalFile, "outside");

function request(body, host = "localhost:30141", raw = false) {
  return POST(new Request("http://localhost/api/open-file", {
    method: "POST", headers: { "Content-Type": "application/json", Host: host },
    body: raw ? body : JSON.stringify(body),
  }));
}

test.beforeEach(() => {
  globalThis.__piAllowedRootsCache = { roots: new Set([root]), expiresAt: Number.MAX_SAFE_INTEGER };
  globalThis.__fileOpenCalls = [];
  globalThis.__fileOpenFailure = null;
});
test.after(async () => {
  delete globalThis.__piAllowedRootsCache;
  delete globalThis.__fileOpenCalls;
  delete globalThis.__fileOpenFailure;
  await rm(scratch, { recursive: true, force: true });
});

test("opens the authorized canonical original without downloading or copying it", async () => {
  const response = await request({ path: file });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { opened: true });
  assert.deepEqual(globalThis.__fileOpenCalls, [await realpath(file)]);
});

test("rejects remote access and malformed requests without launching an app", async () => {
  const remote = await request({ path: file }, "192.168.1.10:30141");
  assert.equal(remote.status, 403);
  assert.deepEqual(await remote.json(), { error: "remote" });
  for (const body of [null, {}, [], { path: "" }, { path: 42 }, { path: "relative.docx" }, { path: file + "\0" }]) {
    assert.equal((await request(body)).status, 400);
  }
  assert.equal((await request("{", "localhost", true)).status, 400);
  assert.deepEqual(globalThis.__fileOpenCalls, []);
});

test("refuses outside files regardless of existence, traversal and links escaping the roots", async () => {
  for (const requested of [externalFile, path.join(outside, "missing.docx"), root + path.sep + ".." + path.sep + "outside" + path.sep + "outside.docx"]) {
    const response = await request({ path: requested });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: "access-denied" });
  }
  const link = path.join(root, "outside-link");
  await symlink(outside, link, process.platform === "win32" ? "junction" : "dir");
  assert.equal((await request({ path: path.join(link, "outside.docx") })).status, 403);
  assert.deepEqual(globalThis.__fileOpenCalls, []);
});

test("reports a missing allowed file, and refuses directories, scripts and shortcuts", async () => {
  const missing = await request({ path: path.join(root, "deleted.docx") });
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "file-not-found" });
  assert.equal((await request({ path: root })).status, 400);
  for (const name of ["run.exe", "run.js", "run.ps1", "run.sh", "run.lnk", "run.desktop", "report.docx.exe"]) {
    const target = path.join(root, name);
    await writeFile(target, "fixture");
    const response = await request({ path: target });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "unsupported-file-type" });
  }
  assert.deepEqual(globalThis.__fileOpenCalls, []);
});

test("checks the resolved extension as well as the displayed filename", async (t) => {
  const executable = path.join(root, "target.exe");
  const link = path.join(root, "disguised.docx");
  await writeFile(executable, "fixture");
  try { await symlink(executable, link, "file"); }
  catch (error) { if (error.code === "EPERM") return t.skip("file symlinks require Windows Developer Mode"); throw error; }
  const response = await request({ path: link });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "unsupported-file-type" });
  assert.deepEqual(globalThis.__fileOpenCalls, []);
});

test("returns an association error and never reports success after a failed launch", async () => {
  globalThis.__fileOpenFailure = "no-associated-application";
  let response = await request({ path: file });
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "no-associated-application" });
  globalThis.__fileOpenFailure = "unexpected launcher details";
  response = await request({ path: file });
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "open-failed" });
});
