// codexLimits: the app-server read with a fake `codex app-server` (a shell script), the window names by length, the background refresh.
import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _resetLimits, _waitLimits, keptLimits, limitsOf, readLimits } from "./codexLimits";

// The shape of a live answer (free plan, 2026-12-15): one monthly window as primary, secondary null.
const FREE = { rateLimits: { primary: { usedPercent: 2, windowDurationMins: 43200, resetsAt: 1799876805 }, secondary: null, planType: "free" } };
const PAID = { rateLimits: { primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 1 }, secondary: { usedPercent: 7, windowDurationMins: 10080, resetsAt: 2 }, planType: "plus" } };

function fake(answer: object): { bin: string; home: string; done(): void } {
  const d = mkdtempSync(join(tmpdir(), "an-cxl-")), bin = join(d, "codex"), home = join(d, "home");
  writeFileSync(bin, `#!/bin/sh\n[ "$1" = app-server ] || exit 2\nwhile read -r l; do case "$l" in *'"id":1'*) echo '{"id":1,"result":{}}';; *'"id":2'*) echo '${JSON.stringify({ id: 2, result: answer })}';; esac; done\n`);
  chmodSync(bin, 0o755);
  return { bin, home, done: () => rmSync(d, { recursive: true, force: true }) };
}
afterEach(() => _resetLimits());

test("limitsOf: names come from windowDurationMins; free has one monthly window, a paid plan (fixture only) has 5-hour and weekly", () => {
  expect(limitsOf(FREE, 9)).toEqual({ windows: [{ key: "primary", pct: 2, resetsAt: 1799876805, hours: 720 }], plan: "free", at: 9 });
  expect(limitsOf(PAID, 9)!.windows.map((w) => w.hours)).toEqual([5, 168]);
  expect(limitsOf({}, 9)).toBeNull();
  expect(limitsOf({ rateLimits: { primary: null, secondary: null } }, 9)).toBeNull();
});

test("readLimits: initialize, initialized, account/rateLimits/read on a fake app server; no turn is sent", async () => {
  const f = fake(FREE);
  try {
    const l = await readLimits(f.bin, f.home, 5000);
    expect(l!.windows).toEqual([{ key: "primary", pct: 2, resetsAt: 1799876805, hours: 720 }]);
    expect(l!.plan).toBe("free");
    expect(await readLimits("/nonexistent/codex", f.home, 2000)).toBeNull();
  } finally { f.done(); }
});

test("keptLimits: no login file, no read; with one, a background read is kept and served until it is 15 minutes old", async () => {
  const f = fake(FREE);
  try {
    expect(keptLimits(f.bin, f.home)).toBeNull(); await _waitLimits();
    expect(keptLimits(f.bin, f.home)).toBeNull(); // still no auth.json: nothing was read
    require("node:fs").mkdirSync(f.home, { recursive: true }); writeFileSync(join(f.home, "auth.json"), "{}");
    _resetLimits();
    expect(keptLimits(f.bin, f.home)).toBeNull(); // the first call starts the read
    await _waitLimits();
    const now = Date.now() / 1000, k = keptLimits(f.bin, f.home, now);
    expect(k!.windows[0]!.hours).toBe(720);
    expect(keptLimits(f.bin, f.home, now + 15 * 60 + 1)).toBeNull(); // too old: not served
  } finally { f.done(); }
});
