import { expect, test } from "bun:test";
import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { webBuild } from "./webBuild";

test("webBuild names the entry script of index.html and follows a new build", () => {
  const d = mkdtempSync(join(tmpdir(), "wb-"));
  expect(webBuild(d)).toBe(""); // no build
  writeFileSync(join(d, "index.html"), '<html><script type="module" crossorigin src="./assets/index-AAA.js"></script><link href="./assets/index-x.css"></html>');
  expect(webBuild(d)).toBe("assets/index-AAA.js");
  writeFileSync(join(d, "index.html"), '<html><script type="module" crossorigin src="./assets/index-BBB.js"></script></html>'); utimesSync(join(d, "index.html"), new Date(), new Date(Date.now() + 5000));
  expect(webBuild(d)).toBe("assets/index-BBB.js");
});
