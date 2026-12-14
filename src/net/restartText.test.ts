// Owner words 13681 and 14 Dec: Restart fresh shows no 90 s timer and no text about one. The watcher acts when the handoff is complete.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..");
const FILES = ["src/net/agentRestart.ts", "src/net/director.ts", "src/net/agentFresh.ts", "web/src/next/agents/actions.ts", "web/src/ui/banners.ts", "web/src/ui/useBanners.ts"];

test("no restart file names a 90 s wait, in a text or a constant", () => {
  for (const f of FILES) expect({ f, hits: readFileSync(join(root, f), "utf8").match(/\b90(_000)?\s*(s\b|sec|seconds)|\b90_000\b|\bat most \d+ seconds\b/gi) }).toEqual({ f, hits: null });
});
