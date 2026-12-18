// AGENT-1319: the one-time move of a service from its checkout to version folders, and the way back.
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adopt, plistFor, unadopt } from "./adopt";
import type { ServiceApi } from "./service";
import { currentVersion, installVersion, versionDir, versionsDir } from "./versions";
import { adoptedFrom, fromAdopted, outOfBundle } from "../runtime/pluginDir";

const REPO = "/Users/x/projects/agentnet";
const PLIST = `<plist><dict>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${REPO}/node_modules/.bin:/opt/homebrew/bin:/usr/bin</string></dict>
  <key>ProgramArguments</key><array><string>/Users/x/.bun/bin/bun</string><string>run</string><string>src/server.ts</string></array>
  <key>WorkingDirectory</key><string>${REPO}</string>
</dict></plist>`;
const tree = (v: string) => (dir: string) => {
  for (const d of ["src", "plugin", "bin", "web/dist", "node_modules"]) mkdirSync(join(dir, d), { recursive: true });
  for (const [f, text] of [["package.json", JSON.stringify({ version: v })], ["src/server.ts", ""], ["bin/agentnet", ""], ["web/dist/index.html", ""]] as const) writeFileSync(join(dir, f), text);
};
async function home() {
  const h = mkdtempSync(join(tmpdir(), "an-adopt-"));
  await installVersion(h, "1.0.1", tree("1.0.1"));
  mkdirSync(join(h, "data"), { recursive: true });
  const d = new Database(join(h, "data", "agentnet.db"), { create: true }); d.run("PRAGMA journal_mode = WAL"); d.run("CREATE TABLE notes (body TEXT)"); d.run("INSERT INTO notes VALUES ('one')"); d.close();
  const plist = join(h, "service.plist"); writeFileSync(plist, PLIST);
  return { h, plist };
}
function deps(plist: string, o: { healthy?: (v: string) => boolean; whileStopped?: () => void } = {}) {
  const calls: string[] = []; let up = true;
  const service: ServiceApi = {
    detectMode: async () => "launchd", restart: async () => {},
    waitHealth: async (v) => { calls.push(`health ${v}`); return (o.healthy ?? (() => true))(v); },
    stopped: async () => { calls.push("stop"); up = false; return () => { o.whileStopped?.(); calls.push("start"); up = true; }; },
  };
  return { calls, isUp: () => up, d: { service, plist, healthMs: 5 } };
}
const opts = (h: string) => ({ home: h, repo: REPO, to: "1.0.1", host: "127.0.0.1", port: 1, fromText: "1.0.1-dev+abc1234" });

test("the service file points at versions/current: its folder and its PATH entry, nothing else", () => {
  const out = plistFor(PLIST, REPO, "/h");
  expect(out).toContain("<string>/h/versions/current</string>");
  expect(out).toContain("/h/versions/current/node_modules/.bin:/opt/homebrew/bin");
  expect(out).not.toContain(REPO);
  expect(out).toContain("<string>src/server.ts</string>");
});

test("adopt: the databases and the service file are kept, the link and the file change while the service is stopped, the new version answers", async () => {
  const { h, plist } = await home(), { calls, d } = deps(plist);
  const r = await adopt({ ...opts(h), deps: d });
  expect(r.outcome).toBe("adopted");
  expect(calls).toEqual(["stop", "start", "health 1.0.1"]);
  expect(currentVersion(h)).toBe("1.0.1");
  expect(readFileSync(plist, "utf8")).toContain(`<string>${join(versionsDir(h), "current")}</string>`);
  expect(readFileSync(join(r.backup!, "service.plist"), "utf8")).toBe(PLIST);
  expect(existsSync(join(r.backup!, "agentnet.db"))).toBe(true);
  expect(adoptedFrom(h)).toBe(REPO); // the new service maps old plugin paths from it
  expect((JSON.parse(readFileSync(join(h, "run", "update-move.json"), "utf8")) as { to: string }).to).toBe("1.0.1"); // and moves every session
  expect((await adopt({ ...opts(h), deps: d })).outcome).toBe("refused"); // once only
});

test("after the move a restarted session takes the plugin and the status line script from the version, and a work folder in the checkout stays", async () => {
  const { h, plist } = await home(); await adopt({ ...opts(h), deps: deps(plist).d });
  const mine = versionDir(h, "1.0.1");
  expect(outOfBundle(`${REPO}/plugin/claude`, h, mine)).toBe(`${mine}/plugin/claude`);
  expect(fromAdopted(`{"statusLine":{"command":"python3 ${REPO}/hooks/agentnet-statusline.py"}}`, h, mine)).toBe(`{"statusLine":{"command":"python3 ${mine}/hooks/agentnet-statusline.py"}}`);
  expect(fromAdopted(`${REPO}/plugin/claude`, h, REPO)).toBe(`${REPO}/plugin/claude`); // the dev service, still in the checkout, maps nothing
  expect(outOfBundle("/Users/x/projects/other/plugin", h, mine)).toBe("/Users/x/projects/other/plugin");
});

test("a new version that never answers: everything is back, with the database as the checkout's version wrote it", async () => {
  const { h, plist } = await home();
  let first = true; // the new version changes the table at its one start; the start of the way back is the checkout's version
  const migrate = () => { if (!first) return; first = false; const d = new Database(join(h, "data", "agentnet.db")); d.run("ALTER TABLE notes RENAME COLUMN body TO text"); d.close(); };
  const { calls, d } = deps(plist, { healthy: (v) => v !== "1.0.1", whileStopped: migrate });
  const r = await adopt({ ...opts(h), deps: d });
  expect(r.outcome).toBe("rolled-back");
  expect(calls).toEqual(["stop", "start", "health 1.0.1", "stop", "start", "health 1.0.1-dev+abc1234"]);
  expect(currentVersion(h)).toBeNull(); expect(readFileSync(plist, "utf8")).toBe(PLIST); expect(adoptedFrom(h)).toBeNull();
  expect(existsSync(join(h, "run", "update-move.json"))).toBe(false);
  expect(new Database(join(h, "data", "agentnet.db"), { readonly: true }).query("SELECT body FROM notes").all()).toEqual([{ body: "one" }]);
});

test("unadopt: back to the checkout later, from what adopt kept", async () => {
  const { h, plist } = await home(), a = deps(plist);
  expect((await unadopt({ home: h, host: "127.0.0.1", port: 1, deps: a.d })).outcome).toBe("refused"); // nothing kept yet
  await adopt({ ...opts(h), deps: a.d });
  const b = deps(plist), r = await unadopt({ home: h, host: "127.0.0.1", port: 1, deps: b.d });
  expect(r.outcome).toBe("rolled-back");
  expect(b.calls).toEqual(["stop", "start", "health 1.0.1-dev+abc1234"]);
  expect(readFileSync(plist, "utf8")).toBe(PLIST); expect(currentVersion(h)).toBeNull(); expect(adoptedFrom(h)).toBeNull();
});

test("refused before anything changes: a version that is not installed, a service file that does not name the checkout", async () => {
  const { h, plist } = await home();
  expect((await adopt({ ...opts(h), to: "9.9.9", deps: deps(plist).d })).reason).toContain("not installed");
  writeFileSync(plist, PLIST.split(REPO).join("/somewhere/else"));
  expect((await adopt({ ...opts(h), deps: deps(plist).d })).reason).toContain("does not name");
  expect(currentVersion(h)).toBeNull();
});
