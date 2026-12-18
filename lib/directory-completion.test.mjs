import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { splitDirectoryCompletion, completedDirectoryPath } = await createJiti(import.meta.url).import("./directory-completion.ts");

test("directory completion lists the parent of an unfinished Windows, UNC or POSIX segment", () => {
  for (const [input, directory, namePrefix] of [
    ["D:\\project\\tem", "D:\\project\\", "tem"],
    ["D:/project/tem", "D:/project/", "tem"],
    ["D:\\", "D:\\", ""],
    ["D:", "D:\\", ""],
    ["\\\\server\\share\\tem", "\\\\server\\share\\", "tem"],
    ["/Users/alex/pro", "/Users/alex/", "pro"],
    ["/", "/", ""],
    ["~/pro", "~/", "pro"],
    ["~\\pro", "~\\", "pro"],
    ["../pro", "../", "pro"],
    ["./pro", "./", "pro"],
    ["project", ".", "project"],
    ["~", "~", ""],
    [".", ".", ""],
    ["..", "..", ""],
    [" D:\\项目 文件\\测 ", "D:\\项目 文件\\", "测"],
  ]) {
    assert.deepEqual(splitDirectoryCompletion(input), { directory, namePrefix }, input);
  }
  assert.equal(splitDirectoryCompletion("   "), null);
});

test("accepting a directory leaves its native separator ready for another segment", () => {
  assert.equal(completedDirectoryPath("D:\\project\\templates"), "D:\\project\\templates\\");
  assert.equal(completedDirectoryPath("D:\\"), "D:\\");
  assert.equal(completedDirectoryPath("\\\\server\\share"), "\\\\server\\share\\");
  assert.equal(completedDirectoryPath("/tmp/project"), "/tmp/project/");
  assert.equal(completedDirectoryPath("/"), "/");
});
