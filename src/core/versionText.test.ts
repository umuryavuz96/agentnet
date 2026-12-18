// AGENT-1316: a dev build never passes for a release.
import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devCommit, versionText, VERSION } from "./config";
import { isStale } from "../net/pluginStale";
import { fromPackage } from "../update/version";
import { verParts } from "../../web/src/verText";

test("a release says its number; a dev build says the next number, dev and its commit", () => {
  expect(versionText("0.8.22", null)).toBe("0.8.22");
  expect(versionText("0.8.22", "0d28de2a")).toBe("0.8.23-dev+0d28de2a");
});
test("a folder with no .git is a release; a checkout on the tag of its version is that release; any other commit is dev", () => {
  const release = mkdtempSync(join(tmpdir(), "ver-rel-")), repo = mkdtempSync(join(tmpdir(), "ver-repo-")); mkdirSync(join(repo, ".git"));
  const asked: string[][] = [];
  expect(devCommit(release, "0.8.22", (a) => { asked.push(a); return "x"; })).toBeNull(); expect(asked).toEqual([]); // git is not even asked
  expect(devCommit(repo, "0.8.22", (a) => (a[0] === "describe" ? "v0.8.22" : "0d28de2a"))).toBeNull();
  expect(devCommit(repo, "0.8.22", (a) => (a[0] === "describe" ? "v0.8.21" : "0d28de2a"))).toBe("0d28de2a"); // an older tag on a newer package: not this release
  expect(devCommit(repo, "0.8.22", (a) => (a[0] === "describe" ? null : "0d28de2a"))).toBe("0d28de2a");
  expect(devCommit(repo, "0.8.22", () => null)).toBeNull(); // no git: nothing is claimed
});
test("the old-plugin check and the update check give no false warning for a dev build", () => {
  const live = { life: "live" as const, asleepAt: null };
  expect(isStale({ ...live, plugin: VERSION })).toBe(false); // the plugin's own files say the package number
  expect(isStale({ ...live, plugin: "0.0.1" })).toBe(true);
  expect(fromPackage(VERSION)).not.toBeNull(); // the update check compares the package number, which has no dev text
});
test("the page splits the text: the number, the dev mark, the commit", () => {
  expect(verParts("0.8.22")).toEqual({ num: "0.8.22", dev: false, commit: null });
  expect(verParts("0.8.23-dev+0d28de2a")).toEqual({ num: "0.8.23", dev: true, commit: "0d28de2a" });
  expect(verParts(undefined)).toBeNull();
});
