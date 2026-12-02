// Run by test/run-tmp.test.ts as its own `bun test`: makes temp folders the way the suite does and never removes them.
import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("leaves temp homes behind", () => {
  for (const p of ["an-home-", "an-data-", "an-x-"]) writeFileSync(join(mkdtempSync(join(tmpdir(), p)), "f"), "x");
  expect(tmpdir()).toContain("an-run-");
});
