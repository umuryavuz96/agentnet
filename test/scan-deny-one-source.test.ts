// One deny list for the adopt scan: plugin/shared/scanDeny.ts. The server (adopt-safe.ts) and the plugin hook (register.ts) read it;
// neither types a second copy. The tree grep fails on the old copies.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { denyReason } from "../src/net/adopt-safe";
import { SCAN_DENY_HOME, SCAN_DENY_NAMES } from "../plugin/shared/scanDeny";
import { read } from "./helpers-read";

test("the home folders and files of the scan deny list are typed once", () => {
  for (const f of ["src/net/adopt-safe.ts", "plugin/claude/hooks/register.ts"]) {
    const text = read(f);
    for (const lit of [".npmrc", ".netrc", "Library/Keychains", ".gnupg"]) expect([f, text.includes(lit)]).toEqual([f, false]);
  }
  expect(SCAN_DENY_HOME).toEqual(expect.arrayContaining([".ssh", ".aws", ".gnupg", "Library/Keychains", ".config/gcloud", ".docker/config.json", ".npmrc", ".netrc"]));
  expect(SCAN_DENY_HOME.length).toBe(8);
});
test("the server refuses .npmrc, .netrc and .docker/config.json under the owner's home", () => {
  const home = mkdtempSync(join(tmpdir(), "scan-deny-")), prev = process.env.HOME;
  process.env.HOME = home;
  try {
    mkdirSync(join(home, ".docker"), { recursive: true });
    for (const f of [".npmrc", ".netrc", ".docker/config.json"]) { writeFileSync(join(home, f), "x"); expect(denyReason(join(home, f), [home])).toContain(f); }
  } finally { if (prev === undefined) delete process.env.HOME; else process.env.HOME = prev; }
});
test("the deny names are the shared ones", () => { expect(SCAN_DENY_NAMES.length).toBeGreaterThan(5); });
