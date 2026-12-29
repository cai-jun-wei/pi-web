import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { GET: list } = await jiti.import("./route.ts");
const { PUT: saveModels } = await jiti.import("../models-config/route.ts");
const { GET: running } = await jiti.import("../agent/running/route.ts");

test("catalogue refreshes saved provider labels without changing session model IDs", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pi-web-provider-label-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });

  const files = join(dir, "sessions", "project");
  await mkdir(files, { recursive: true });
  const selected = { provider: "gateway", modelId: "my-model" };
  const timestamp = "2026-01-01T00:00:00.000Z";
  await writeFile(join(files, "sample.jsonl"), [
    { type: "session", id: "sample", cwd: dir, version: 3, timestamp },
    { type: "model_change", id: "model", parentId: null, timestamp, ...selected },
  ].map((entry) => JSON.stringify(entry) + "\n").join(""));

  const saveLabel = async (name) => {
    const response = await saveModels(new Request("http://test/api/models-config", {
      method: "PUT",
      body: JSON.stringify({ providers: { gateway: { name, apiKey: "test-not-a-real-credential" } } }),
    }));
    assert.equal(response.status, 200, await response.text());
  };
  const catalogue = async (query = "") => {
    const response = await list(new Request(`http://test/api/sessions${query}`));
    assert.equal(response.status, 200);
    const payload = await response.text();
    assert.doesNotMatch(payload, /test-not-a-real-credential|apiKey/);
    return JSON.parse(payload);
  };

  await saveLabel("旧渠道");
  const before = await catalogue();
  assert.deepEqual(before.providerNames, { gateway: "旧渠道" });
  assert.deepEqual(before.sessions[0].model, selected);

  await saveLabel(" 新渠道 ");
  const snapshot = await (await running()).json();
  assert.ok(snapshot.sessionListVersion > before.sessionListVersion);
  const updated = await catalogue("?summary=1");
  assert.deepEqual(updated.providerNames, { gateway: "新渠道" });
  assert.deepEqual(updated.sessions[0].model, selected);

  await saveLabel("");
  assert.deepEqual((await catalogue()).providerNames, {});
  await writeFile(join(dir, "models.json"), "invalid json");
  assert.deepEqual((await catalogue()).sessions[0].model, selected);
});
