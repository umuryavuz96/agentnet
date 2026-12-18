// The one-time move of a service that runs from a checkout (its work folder) to version folders (AGENT-1319): from then on
// it runs `<home>/versions/current`, an update switches folders (versionUpdate.ts), and an edit in the checkout reaches
// nothing that runs. `unadopt` puts everything back from what `adopt` kept: the service file and the databases.
// launchd only: the service file is a plist whose folder and PATH name the checkout.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { adoptedFile } from "../runtime/pluginDir";
import { acquire, readLock, release } from "./lock";
import { makeService, serviceLabel, type Mode, type ServiceApi } from "./service";
import { currentVersion, listVersions, useVersion, versionsDir } from "./versions";
import { backupDatabases, restoreDatabases } from "./versionUpdate";

export interface AdoptDeps { service: ServiceApi; plist: string; healthMs: number; now: () => number }
export interface AdoptOpts { home: string; repo: string; to: string; host: string; port: number; /** what the running service says its version is, for the way back */ fromText: string; deps?: Partial<AdoptDeps>; say?: (l: string) => void }
export interface AdoptResult { outcome: "adopted" | "refused" | "rolled-back" | "rollback-failed"; reason?: string; backup?: string; manual?: string[] }
const KEPT = "adopt.json";

/** The service file with the checkout's paths pointed at `versions/current`: its folder, and every PATH entry inside the checkout. */
export function plistFor(text: string, repo: string, home: string): string {
  const cur = join(versionsDir(home), "current");
  return text.split(`${repo}/`).join(`${cur}/`).split(`<string>${repo}</string>`).join(`<string>${cur}</string>`);
}

export async function adopt(o: AdoptOpts): Promise<AdoptResult> {
  const { home, repo, to } = o, say = o.say ?? (() => {});
  const d: AdoptDeps = { service: makeService({ repo, host: o.host, port: o.port, data: home }), plist: join(homedir(), "Library", "LaunchAgents", `${serviceLabel()}.plist`), healthMs: 60_000, now: Date.now, ...o.deps };
  if (currentVersion(home)) return { outcome: "refused", reason: `This service already runs from version folders (current is ${currentVersion(home)}).` };
  if (!listVersions(home).includes(to)) return { outcome: "refused", reason: `Version ${to} is not installed (agentnet versions install ${to}).` };
  const mode: Mode = await d.service.detectMode();
  if (mode !== "launchd") return { outcome: "refused", reason: `The service is not run by launchd from ${repo} (found: ${mode}).` };
  if (!d.service.stopped) return { outcome: "refused", reason: "This service cannot be stopped from here." };
  let before: string; try { before = readFileSync(d.plist, "utf8"); } catch { return { outcome: "refused", reason: `The service file ${d.plist} cannot be read.` }; }
  if (!before.includes(repo)) return { outcome: "refused", reason: `The service file does not name ${repo}.` };
  const id = `adopt-${d.now()}`;
  if (!acquire(home, id)) return { outcome: "refused", reason: `An update is already running (job ${readLock(home)?.id ?? "unknown"}).` };
  const backup = join(home, "backups", `adopt-${o.fromText.replace(/[^\w.+-]/g, "_")}-to-${to}-${new Date(d.now()).toISOString().replace(/[:.]/g, "-")}`);
  try {
    // 1. what the way back needs: the databases as this version wrote them, and the service file
    backupDatabases(home, backup);
    writeFileSync(join(backup, "service.plist"), before);
    writeFileSync(join(backup, KEPT), JSON.stringify({ checkout: repo, from: o.fromText, to, plist: d.plist, at: d.now() }) + "\n");
    say(`kept the databases and the service file in ${backup}`);
    // 2. the switch, with the service stopped: the link, the service file, and the notes the new version reads at its start
    mkdirSync(join(home, "run"), { recursive: true });
    const start = await d.service.stopped(mode);
    let started = false;
    try {
      useVersion(home, to);
      writeFileSync(d.plist, plistFor(before, repo, home));
      writeFileSync(adoptedFile(home), JSON.stringify({ checkout: repo, at: d.now() }) + "\n");
      writeFileSync(join(home, "run", "update-move.json"), JSON.stringify({ id, from: o.fromText, to, at: d.now() }) + "\n"); // the new service moves every session (net/pluginStale.ts)
      start(); started = true;
      say(`the service now runs ${join(versionsDir(home), "current")}`);
      if (await d.service.waitHealth(to, d.healthMs)) return { outcome: "adopted", backup };
      throw new Error(`agentnet did not report ${to} within ${Math.round(d.healthMs / 1000)} s`);
    } catch (e) {
      const reason = (e as Error).message;
      say(`${reason}: going back`);
      const back = await undo(home, backup, d, started ? mode : null, started ? null : start);
      return back.ok ? { outcome: "rolled-back", reason, backup } : { outcome: "rollback-failed", reason: `${reason}. Going back had problems: ${back.why}`, backup, manual: manualBack(home, backup, d.plist) };
    }
  } finally { release(home, id); }
}

const manualBack = (home: string, backup: string, plist: string): string[] => [
  `launchctl bootout gui/$(id -u)/${serviceLabel()}`,
  `cp ${join(backup, "service.plist")} ${plist}`,
  `rm -f ${join(versionsDir(home), "current")} ${join(versionsDir(home), "previous")} ${adoptedFile(home)} ${join(home, "run", "update-move.json")}`,
  `for f in ${backup}/*.db; do rm -f ${join(home, "data")}/$(basename $f)-wal ${join(home, "data")}/$(basename $f)-shm; cp $f ${join(home, "data")}/; done`,
  `launchctl bootstrap gui/$(id -u) ${plist}`,
];

/** Put back what `adopt` kept. `mode`: the service runs and is stopped first; `start`: it is stopped already and this starts it. */
async function undo(home: string, backup: string, d: AdoptDeps, mode: Mode | null, start: (() => void) | null): Promise<{ ok: true } | { ok: false; why: string }> {
  const errs: string[] = [], kept = JSON.parse(readFileSync(join(backup, KEPT), "utf8")) as { from: string; plist: string };
  const attempt = async (what: string, fn: () => unknown) => { try { await fn(); } catch (e) { errs.push(`${what}: ${(e as Error).message}`); } };
  let go = start;
  if (mode) await attempt("stop", async () => { go = await d.service.stopped!(mode); });
  await attempt("service file", () => copyFileSync(join(backup, "service.plist"), kept.plist));
  await attempt("links", () => { for (const n of ["current", "previous"]) rmSync(join(versionsDir(home), n), { force: true }); rmSync(adoptedFile(home), { force: true }); rmSync(join(home, "run", "update-move.json"), { force: true }); });
  await attempt("databases", () => { restoreDatabases(home, backup); });
  await attempt("start", () => { if (!go) throw new Error("the service was not stopped, so it was not started"); go(); });
  await attempt("health", async () => { if (!(await d.service.waitHealth(kept.from, d.healthMs))) throw new Error(`agentnet did not report ${kept.from} again`); });
  return errs.length ? { ok: false, why: errs.join("; ") } : { ok: true };
}

/** The newest folder `adopt` kept, or null. */
export function lastAdoptBackup(home: string): string | null {
  try { return readdirSync(join(home, "backups")).filter((n) => n.startsWith("adopt-") && existsSync(join(home, "backups", n, KEPT))).sort().map((n) => join(home, "backups", n)).at(-1) ?? null; } catch { return null; }
}

/** Back to the checkout: the service file and the databases `adopt` kept. What was written since the move is lost. */
export async function unadopt(o: { home: string; host: string; port: number; deps?: Partial<AdoptDeps>; say?: (l: string) => void }): Promise<AdoptResult> {
  const backup = lastAdoptBackup(o.home);
  if (!backup) return { outcome: "refused", reason: "Nothing to go back to: no adopt was kept in this home." };
  const cur = currentVersion(o.home);
  if (!cur) return { outcome: "refused", reason: "This service does not run from version folders." };
  const kept = JSON.parse(readFileSync(join(backup, KEPT), "utf8")) as { plist: string };
  const d: AdoptDeps = { service: makeService({ repo: join(versionsDir(o.home), cur), host: o.host, port: o.port, data: o.home }), plist: kept.plist, healthMs: 60_000, now: Date.now, ...o.deps };
  const mode = await d.service.detectMode();
  if (mode !== "launchd" || !d.service.stopped) return { outcome: "refused", reason: `The service is not run by launchd from version folders (found: ${mode}).`, manual: manualBack(o.home, backup, kept.plist) };
  const back = await undo(o.home, backup, d, mode, null);
  return back.ok ? { outcome: "rolled-back", backup } : { outcome: "rollback-failed", reason: back.why, backup, manual: manualBack(o.home, backup, kept.plist) };
}
