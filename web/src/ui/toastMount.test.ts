// G594: every toast drew twice in a chat window (two components read the one toast state). One component draws it,
// and only a window's root mounts it.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = join(import.meta.dir, "..");
const files = [...new Bun.Glob("**/*.vue").scanSync(src)].sort();
const read = (f: string) => readFileSync(join(src, f), "utf8");

test("one component draws the toast", () => {
  expect(files.filter((f) => read(f).includes("toastMsg"))).toEqual(["ui/Toast.vue"]);
});
test("each window root mounts it once, and nothing else does", () => {
  const mounts = files.flatMap((f) => Array.from(read(f).matchAll(/<Toast\b/g), () => f));
  expect(mounts).toEqual(["App.vue", "next/ChatWindow.vue", "next/SidekickWindow.vue"]);
});
