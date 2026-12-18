// AGENT-1314: each release in its own folder, one of them in use.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { currentVersion, installVersion, listVersions, previousVersion, pruneVersions, useVersion, versionDir, versionsDir } from "./versions";

const home = () => mkdtempSync(join(tmpdir(), "an-ver-"));
/** A whole release tree, as a fetch and a build leave it. `skip`: one part that is missing. */
const tree = (v: string, skip = "") => (dir: string) => {
  for (const d of ["src", "plugin", "bin", "web/dist", "node_modules"]) mkdirSync(join(dir, d), { recursive: true });
  for (const [f, text] of [["package.json", JSON.stringify({ version: v })], ["src/server.ts", ""], ["bin/agentnet", ""], ["web/dist/index.html", ""]] as const) if (f !== skip) writeFileSync(join(dir, f), text);
};

test("install, use, switch to another version and back", async () => {
  const h = home();
  expect(listVersions(h)).toEqual([]); expect(currentVersion(h)).toBeNull();
  expect((await installVersion(h, "0.8.22", tree("0.8.22"))).fresh).toBe(true);
  expect((await installVersion(h, "0.8.22", () => { throw new Error("not asked again"); })).fresh).toBe(false); // a whole version is never filled again
  await installVersion(h, "0.8.23", tree("0.8.23"));
  expect(listVersions(h)).toEqual(["0.8.23", "0.8.22"]);
  expect(useVersion(h, "0.8.22")).toEqual({ current: "0.8.22", previous: null });
  expect(useVersion(h, "0.8.23")).toEqual({ current: "0.8.23", previous: "0.8.22" });
  expect(readlinkSync(join(versionsDir(h), "current"))).toBe("0.8.23"); // a link beside the folders: the home can move
  expect(useVersion(h, "0.8.22")).toEqual({ current: "0.8.22", previous: "0.8.23" }); // and back
  expect(existsSync(join(versionsDir(h), "current", "src", "server.ts"))).toBe(true);
  expect(() => useVersion(h, "0.9.0")).toThrow(/not installed/);
});

test("a half-finished install never becomes a version: a failed step, a missing part, a wrong number", async () => {
  const h = home();
  await expect(installVersion(h, "0.8.22", () => { throw new Error("the download failed"); })).rejects.toThrow("the download failed");
  await expect(installVersion(h, "0.8.22", tree("0.8.22", "web/dist/index.html"))).rejects.toThrow("the release has no web/dist/index.html");
  await expect(installVersion(h, "0.8.22", tree("0.8.21"))).rejects.toThrow("the files say version 0.8.21, not 0.8.22");
  await expect(installVersion(h, "main", tree("main"))).rejects.toThrow("not a release number");
  expect(listVersions(h)).toEqual([]); expect(existsSync(versionDir(h, "0.8.22"))).toBe(false); expect(existsSync(join(versionsDir(h), ".incoming", "0.8.22"))).toBe(false);
  mkdirSync(versionDir(h, "0.8.20"), { recursive: true }); // a folder with no .complete (a stop in the middle of an old install)
  expect(listVersions(h)).toEqual([]); expect(() => useVersion(h, "0.8.20")).toThrow(/not installed/);
});

test("the last 3 versions stay; older ones go, never the one in use or the one before it", async () => {
  const h = home();
  for (const v of ["0.8.18", "0.8.19", "0.8.20", "0.8.21", "0.8.22", "0.8.23"]) await installVersion(h, v, tree(v));
  useVersion(h, "0.8.18"); useVersion(h, "0.8.19"); // in use: 0.8.19, before it: 0.8.18
  expect(pruneVersions(h)).toEqual(["0.8.20"]);
  expect(listVersions(h)).toEqual(["0.8.23", "0.8.22", "0.8.21", "0.8.19", "0.8.18"]);
  expect(currentVersion(h)).toBe("0.8.19"); expect(previousVersion(h)).toBe("0.8.18");
  expect(pruneVersions(h)).toEqual([]);
});
