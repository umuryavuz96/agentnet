// G1087: the one-time boot step that takes an old install to the new layout. The defaults for every agent ship with agentnet
// (config/setup/base.json, agentEnv.ts baseSetup), so this step writes no setup file. It does four things, in this order:
//  1. A backup in $AGENTNET_HOME/backups/layout-<stamp>/: the database (VACUUM INTO), the old shared settings file (baseDir()), and manifest.json with each
//     agent's name and the sha256 and mode of its token file. Never a token value.
//  2. The data folders (mode 0700): <agentsDir>/{base,types,library} and the homes folder.
//  3. The marker $AGENTNET_HOME/data/layout-v2.json {at, version, migrated, backup}. A second call sees it and changes nothing.
//  4. A notice, shown with the post-update notice (postUpdate.ts). It says how many agents move. No agent stops; no token or transcript moves.
// An agent with a token and no env_def (the old shared setup) gets the setup of its type at its next start.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { ROOT, VERSION } from "../core/config";
import { db } from "../core/db";
import { logEvent } from "../core/logger";
import { agentTokenFile } from "../core/layout";
import { agentsDir as agentsDirOf } from "./agentEnv";
import { homesDir } from "./agentHome";
import { accountExists, DEFAULT_ACCOUNT } from "./accounts";
import { connectProviders, DEFAULT_PROVIDER } from "../runtime";
import { baseDir } from "./agent-config";

interface Marker { at: number; version: string; migrated: number; backup: string; signin?: false; dismissed?: boolean }
export interface LayoutResult { ran: boolean; migrated: number; backup: string | null }

const markerFile = () => join(ROOT, "data", "layout-v2.json");
const readMarker = (): Marker | null => { try { return JSON.parse(readFileSync(markerFile(), "utf8")) as Marker; } catch { return null; } };
const writeMarker = (m: Marker) => { mkdirSync(join(ROOT, "data"), { recursive: true }); writeFileSync(markerFile(), JSON.stringify(m, null, 2) + "\n", { mode: 0o600 }); };
const dir0700 = (d: string) => { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); };

/** The agents that are not archived: the newest row of each name. */
function liveAgents(): { name: string; envDef: string | null }[] {
  const rows = db().query("SELECT name, env_def FROM agents WHERE archived_at IS NULL ORDER BY rowid").all() as { name: string; env_def: string | null }[];
  return [...new Map(rows.map((r) => [r.name, { name: r.name, envDef: r.env_def }])).values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Run the step once. A later call returns ran:false and changes nothing. */
export function upgradeLayout(): LayoutResult {
  if (readMarker()) return { ran: false, migrated: 0, backup: null };
  const agents = liveAgents().filter((a) => existsSync(agentTokenFile(a.name)));
  const backup = join(ROOT, "backups", `layout-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  dir0700(join(ROOT, "backups")); dir0700(backup); // 1. before any other folder
  db().run("VACUUM INTO ?", [join(backup, "agentnet.db")]); chmodSync(join(backup, "agentnet.db"), 0o600);
  const old = join(baseDir(), "settings.json");
  if (existsSync(old)) { copyFileSync(old, join(backup, "settings.json")); chmodSync(join(backup, "settings.json"), 0o600); }
  const manifest = agents.map((a) => ({ name: a.name, sha256: createHash("sha256").update(readFileSync(agentTokenFile(a.name))).digest("hex"), mode: statSync(agentTokenFile(a.name)).mode & 0o777 }));
  writeFileSync(join(backup, "manifest.json"), JSON.stringify({ at: Date.now(), version: VERSION, agents: manifest }, null, 2) + "\n", { mode: 0o600 });
  for (const d of ["base", "types", "library"]) dir0700(join(agentsDirOf(), d)); // 2. no setup file inside
  dir0700(homesDir());
  const migrated = agents.filter((a) => !a.envDef).length;
  writeMarker({ at: Date.now(), version: VERSION, migrated, backup, ...(accountExists(DEFAULT_ACCOUNT) ? {} : { signin: false as const }) }); // 3.
  logEvent("info", "layout upgrade ran", { version: VERSION, migrated, backup });
  return { ran: true, migrated, backup };
}

/** The notice line of the step (postUpdate.ts shows it). Null before the step ran, after a dismiss, or when no agent moves. */
export function layoutNotice(): string | null {
  const m = readMarker(); if (!m || m.dismissed || !m.migrated) return null;
  if (m.signin === false && !accountExists(DEFAULT_ACCOUNT)) return `${m.migrated} agents move to the new layout after you sign in to ${connectProviders().find((p) => p.kind === DEFAULT_PROVIDER)?.label ?? "your account"} (Connections). Until then they use the shared setup with safe defaults. Backup: ${m.backup}. Your old shared settings file is kept and not used for new agents.`;
  return `Migrated ${m.migrated} agents to the new layout. Backup: ${m.backup}. Your old shared settings file is kept and not used for new agents.`;
}
export function dismissLayoutNotice(): void { const m = readMarker(); if (m && !m.dismissed) writeMarker({ ...m, dismissed: true }); }
