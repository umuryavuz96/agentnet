// Sign in again on this computer (signin.ts resignIn, spec §8) on the FAKE Chrome: a box record moves to a native profile. Signed in: the
// staged folder becomes `profile/` and `kind` and `volume` go. Cancelled or failed: the staged folder goes and nothing else changes.
// A record with no signed-in service converts at once. No real Chrome and no container service starts.
import { afterAll, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const s = await import("./store"), si = await import("./signin");
const { BrowserError } = await import("./types");

si.configureSignIn({ pollMs: 40, addressRule: () => null });
afterAll(async () => { await si.endSignIns(); rmSync(s.browsersDir(), { recursive: true, force: true }); });

const ADDRESS = "http://shop.test/account";
function box(name: string) {
  s.addBrowser({ name, kind: "box" });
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
  expect(record("r-ok").kind).toBe("box"); expect(typeof record("r-ok").volume).toBe("string");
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
  expect(record("r-time").kind).toBe("box");
});

test("a check that cannot run (the address is refused as a site): nothing changes", async () => {
  const dir = box("r-fail"), before = readFileSync(join(dir, "browser.json"), "utf8");
  await expect(si.resignIn("r-fail", { address: "not an address" })).rejects.toBeInstanceOf(BrowserError);
  expect(readFileSync(join(dir, "browser.json"), "utf8")).toBe(before);
  expect(existsSync(s.stagingDir("r-fail"))).toBe(false);
  expect(readFileSync(join(s.profileDir("r-fail"), "box-marker"), "utf8")).toBe("old");
});

test("a record with no signed-in service converts at once on an empty profile", async () => {
  s.addBrowser({ name: "r-empty", kind: "box" });
  const dir = join(s.browsersDir(), "r-empty");
  writeFileSync(join(s.profileDir("r-empty"), "box-marker"), "old");
  const r = await si.resignIn("r-empty", {});
  expect(r.converted).toBe(true);
  expect(record("r-empty").kind).toBeUndefined(); expect(record("r-empty").volume).toBeUndefined();
  expect(names(dir)).toEqual(["profile", "profile.box-old"]);
  expect(existsSync(join(s.profileDir("r-empty"), "Default", "Preferences"))).toBe(true);
  await expect(si.resignIn("r-empty", {})).rejects.toMatchObject({ status: 409 }); // now native
});
