// Sign in again on this computer (signin.ts resignIn, spec §8) on the FAKE Chrome: a leftover record of the removed sealed box moves to a
// native profile. Signed in: the staged folder becomes `profile/` and `kind` and `volume` go. Cancelled or failed: the staged folder goes
// and nothing else changes. A record with no signed-in service converts at once. No real Chrome and no container service starts.
import { afterAll, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const s = await import("./store"), si = await import("./signin");
const { BrowserError } = await import("./types");

const h = await import("./holder"), { chromeLauncher } = await import("./chrome");
// The holder keeps the launcher of the last test file in this process (browser.test.ts leaves a stand-in with no CDP: the check ended in "failed" on Linux CI order).
h.configureBrowsers({ launcher: chromeLauncher }); // AGENTNET_CHROME is the fake (test/preload.ts)
si.configureSignIn({ pollMs: 40, addressRule: () => null });
afterAll(async () => { await si.endSignIns(); rmSync(s.browsersDir(), { recursive: true, force: true }); });

const ADDRESS = "http://shop.test/account";
const LEGACY = "box"; // the old value that the removed sealed browser wrote as `kind` into browser.json
/** A record as the removed box left it: `kind` and `volume` in browser.json. */
function leftover(name: string) {
  s.addBrowser({ name });
  const f = join(s.browsersDir(), name, "browser.json");
  writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), kind: LEGACY, volume: "agentnet-browser-0123456789abcdef" }), { mode: 0o600 });
}
function box(name: string) {
  leftover(name);
  const dir = join(s.browsersDir(), name), f = join(dir, "browser.json"), j = JSON.parse(readFileSync(f, "utf8"));
  writeFileSync(f, JSON.stringify({ ...j, services: { "shop.test": { state: "signed-in", reason: null, signedOutAt: null, at: 1 } }, addresses: { "shop.test": { start: ADDRESS, check: ADDRESS, sites: ["shop.test"] } } }));
  writeFileSync(join(s.profileDir(name), "box-marker"), "old");
  return dir;
}
const record = (name: string) => JSON.parse(readFileSync(join(s.browsersDir(), name, "browser.json"), "utf8")) as Record<string, any>;
const names = (dir: string) => readdirSync(dir).filter((n) => n.startsWith("profile")).sort();
async function until(f: () => boolean, ms = 20_000) { for (const t = Date.now(); !f() && Date.now() - t < ms;) await Bun.sleep(50); }

test("signed in: profile.next becomes profile, kind and volume go, the old profile is kept aside", async () => {
  const dir = box("r-ok");
  expect(record("r-ok").kind).toBe(LEGACY); expect(typeof record("r-ok").volume).toBe("string");
  expect((await si.resignIn("r-ok", {})).converted).toBe(false);
  expect(names(dir)).toEqual(["profile", "profile.next"]);
  writeFileSync(join(s.stagingDir("r-ok"), "fake-signed-in"), "1"); // the owner signs in, in the staged folder
  si.doneSignIn("r-ok");
  await until(() => si.signInOf("r-ok")?.ended != null);
  expect(si.signInOf("r-ok")?.state).toBe("signed-in");
  const after = record("r-ok");
  expect(after.kind).toBeUndefined(); expect(after.volume).toBeUndefined();
  expect(after.name).toBe("r-ok"); expect(after.services["shop.test"].state).toBe("signed-in");
  expect(names(dir)).toEqual(["profile", "profile.box-old"]);
  expect(existsSync(join(s.profileDir("r-ok"), "fake-signed-in"))).toBe(true);
  expect(existsSync(join(dir, "profile.box-old", "box-marker"))).toBe(true);
});

test("cancelled: profile.next is deleted, browser.json and profile stay as they were", async () => {
  const dir = box("r-cancel"), before = readFileSync(join(dir, "browser.json"), "utf8");
  await si.resignIn("r-cancel", {});
  expect(existsSync(s.stagingDir("r-cancel"))).toBe(true);
  await expect(si.resignIn("r-cancel", {})).rejects.toBeInstanceOf(BrowserError); // one open sign-in a browser
  await si.cancelSignIn("r-cancel");
  expect(existsSync(s.stagingDir("r-cancel"))).toBe(false);
  expect(readFileSync(join(dir, "browser.json"), "utf8")).toBe(before);
  expect(readFileSync(join(s.profileDir("r-cancel"), "box-marker"), "utf8")).toBe("old");
});

test("no sign-in before the time ends: the check cannot tell, nothing changes, profile.next is deleted", async () => {
  const dir = box("r-time"), before = readFileSync(join(dir, "browser.json"), "utf8");
  si.configureSignIn({ openMs: 300 });
  try {
    await si.resignIn("r-time", {});
    await until(() => si.signInOf("r-time")?.ended != null);
  } finally { si.configureSignIn({ openMs: null as never }); }
  expect(si.signInOf("r-time")?.state).toBe("cannot-tell");
  expect(existsSync(s.stagingDir("r-time"))).toBe(false);
  expect(readFileSync(join(dir, "browser.json"), "utf8")).toBe(before);
  expect(record("r-time").kind).toBe(LEGACY);
});

test("a check that takes too long ends in failed with a reason, so the dialog offers Retry and never stays on Checking (G1097)", async () => {
  const dir = box("r-slow"), before = readFileSync(join(dir, "browser.json"), "utf8");
  si.configureSignIn({ checkMs: 1 });
  try {
    await si.resignIn("r-slow", {});
    si.doneSignIn("r-slow");
    await until(() => si.signInOf("r-slow")?.ended != null);
  } finally { si.configureSignIn({ checkMs: undefined }); }
  expect(si.signInOf("r-slow")?.state).toBe("failed");
  expect(si.signInOf("r-slow")?.reason).toMatch(/too long/);
  expect(readFileSync(join(dir, "browser.json"), "utf8")).toBe(before);
});

test("a check that cannot run (the address is refused as a site): nothing changes", async () => {
  const dir = box("r-fail"), before = readFileSync(join(dir, "browser.json"), "utf8");
  await expect(si.resignIn("r-fail", { address: "not an address" })).rejects.toBeInstanceOf(BrowserError);
  expect(readFileSync(join(dir, "browser.json"), "utf8")).toBe(before);
  expect(existsSync(s.stagingDir("r-fail"))).toBe(false);
  expect(readFileSync(join(s.profileDir("r-fail"), "box-marker"), "utf8")).toBe("old");
});

test("a record with no signed-in service converts at once on an empty profile", async () => {
  leftover("r-empty");
  const dir = join(s.browsersDir(), "r-empty");
  writeFileSync(join(s.profileDir("r-empty"), "box-marker"), "old");
  const r = await si.resignIn("r-empty", {});
  expect(r.converted).toBe(true);
  expect(record("r-empty").kind).toBeUndefined(); expect(record("r-empty").volume).toBeUndefined();
  expect(names(dir)).toEqual(["profile", "profile.box-old"]);
  expect(existsSync(join(s.profileDir("r-empty"), "Default", "Preferences"))).toBe(true);
  await expect(si.resignIn("r-empty", {})).rejects.toMatchObject({ status: 409 }); // now native
});

test("a leftover record is shown as sign-in again, with no kind or volume; a native record is not", async () => {
  leftover("r-view"); s.addBrowser({ name: "r-native" });
  const { holderOf } = await import("./holder");
  const v = holderOf("r-view").view() as unknown as Record<string, unknown>;
  expect(v.signInAgain).toBe(true); expect(v.kind).toBeUndefined(); expect(v.volume).toBeUndefined();
  expect(holderOf("r-native").view().signInAgain).toBeUndefined();
  expect(s.getBrowser("r-view")).toMatchObject({ kind: LEGACY }); // the record on disk keeps it until the sign-in
});
