import assert from "node:assert/strict";
import childProcess from "node:child_process";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { canOpenFile } = await jiti.import("./file-open-policy.ts");
const { fileOpenCommand, launchDefaultApplication } = await jiti.import("./open-file.ts");

function windowsScript(spec) {
  assert.equal(spec.command, "powershell.exe");
  assert.deepEqual(spec.args.slice(0, -1), ["-NoProfile", "-NonInteractive", "-EncodedCommand"]);
  return Buffer.from(spec.args.at(-1), "base64").toString("utf16le");
}

function pathInScript(script) {
  const encoded = script.match(/FromBase64String\('([A-Za-z0-9+/=]+)'\)/)?.[1];
  assert.ok(encoded, "the file path is encoded data");
  return Buffer.from(encoded, "base64").toString("utf8");
}

test("opens documents, data and preview media, excluding programs, scripts and shortcuts", () => {
  for (const ext of ["DOCX", "doc", "pdf", "txt", "md", "csv", "json", "yaml", "xlsx", "pptx", "png", "svg", "mp3", "mp4"]) {
    assert.equal(canOpenFile(`D:\\报告 文件\\test.${ext}`), true, ext);
  }
  for (const name of ["a.exe", "a.cmd", "a.bat", "a.ps1", "a.js", "a.ts", "a.py", "a.sh", "a.lnk", "a.url", "a.desktop", "a.app", "a.docm", "a.bin", "README", "a.docx.exe", "a.docx."]) {
    assert.equal(canOpenFile(name), false, name);
  }
});

test("passes Windows filenames as data, with Unicode and shell metacharacters intact", () => {
  const target = "D:\\中文 长目录\\report '$(Write-Error injected) & %PATH% ` [1].docx";
  const script = windowsScript(fileOpenCommand("win32", target));
  assert.equal(pathInScript(script), target);
  assert.ok(!script.includes(target));
  assert.match(script, /UseShellExecute = \$true/);
  assert.match(script, /Verb = 'open'/);
  assert.match(script, /no-associated-application/);
});

test("uses native association commands on macOS and Linux, and translates WSL paths", () => {
  for (const [platform, command] of [["darwin", "open"], ["linux", "xdg-open"]]) {
    assert.deepEqual(fileOpenCommand(platform, "/work/中文 (1).pdf", {}), { command, args: ["/work/中文 (1).pdf"] });
  }
  assert.equal(pathInScript(windowsScript(fileOpenCommand("linux", "/mnt/d/中文/report.docx", { WSL_DISTRO_NAME: "Ubuntu" }))), "D:\\中文\\report.docx");
  assert.equal(pathInScript(windowsScript(fileOpenCommand("linux", "/home/me/report.docx", { WSL_DISTRO_NAME: "Ubuntu" }))), "\\\\wsl$\\Ubuntu\\home\\me\\report.docx");
  assert.equal(fileOpenCommand("aix", "/work/a.txt"), null);
});

test("launches with argument arrays, a deadline and no background console or server password", async (t) => {
  const calls = [];
  t.mock.method(childProcess, "execFile", (command, args, options, callback) => {
    calls.push({ command, args, options });
    callback(null, "", "");
  });
  await launchDefaultApplication("D:\\报告.docx", "win32", { PATH: "system", PI_WEB_PASSWORD: "secret", NEXT_TEST: "hidden", NODE_ENV: "test", PORT: "30141" });
  assert.equal(calls.length, 1);
  assert.equal(pathInScript(windowsScript(calls[0])), "D:\\报告.docx");
  assert.equal(calls[0].options.windowsHide, true);
  assert.equal(calls[0].options.timeout, 15_000);
  assert.equal(calls[0].options.shell, undefined);
  assert.deepEqual(calls[0].options.env, { PATH: "system" });
});

test("reports association and launcher failures without claiming the file opened", async (t) => {
  let failure = { code: 1, stderr: "no-associated-application" };
  t.mock.method(childProcess, "execFile", (_command, _args, _options, callback) => {
    callback(Object.assign(new Error("launcher failed"), { code: failure.code }), "", failure.stderr);
  });
  await assert.rejects(launchDefaultApplication("C:\\a.txt", "win32", {}), /no-associated-application/);
  failure = { code: 3, stderr: "no method available" };
  await assert.rejects(launchDefaultApplication("/work/a.txt", "linux", {}), /no-associated-application/);
  failure = { code: 1, stderr: "OSStatus -10814" };
  await assert.rejects(launchDefaultApplication("/work/a.txt", "darwin", {}), /no-associated-application/);
  failure = { code: "ENOENT", stderr: "" };
  await assert.rejects(launchDefaultApplication("/work/a.txt", "linux", {}), /open-failed/);
  await assert.rejects(launchDefaultApplication("/work/a.txt", "aix", {}), /unsupported-platform/);
});
