// Brain locations: a repo or folder can have its own brain list. The lists live in agentnet's data
// ($AGENTNET_HOME/locations/<id>/brains/*.md, <id>/location.json holds the folder), never in the user's repo.
// A spawn looks at the nearest folder (walking up through parents) that has a list; a brain of one location is never used in another.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { ROOT } from "../core/config";

export const locationsDir = () => process.env.AGENTNET_LOCATIONS_DIR ?? join(ROOT, "locations");
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The real path of a folder (a link and its target are one location); the plain path when it does not exist. */
const canon = (path: string): string => { const p = resolve(path); try { return realpathSync(p); } catch { return p; } };
export const locationId = (path: string): string => {
  const p = canon(path);
  return `${basename(p).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "root"}-${createHash("sha1").update(p).digest("hex").slice(0, 6)}`;
};
export const locationBrainsDir = (path: string): string => join(locationsDir(), locationId(path), "brains");
const namesIn = (dir: string): string[] => { try { return readdirSync(dir).filter((f) => f.endsWith(".md") && NAME.test(f.slice(0, -3))).map((f) => f.slice(0, -3)).sort(); } catch { return []; } };
/** Make the location known (its folder is written next to its brains) and return its brains folder. */
export function ensureLocation(path: string): string {
  const dir = locationBrainsDir(path); mkdirSync(dir, { recursive: true });
  const meta = join(dirname(dir), "location.json");
  if (!existsSync(meta)) writeFileSync(meta, JSON.stringify({ path: canon(path) }));
  return dir;
}
/** Every location with its brain names, by folder. */
export function listLocations(): { id: string; path: string; dir: string; brains: string[] }[] {
  let ids: string[] = []; try { ids = readdirSync(locationsDir()); } catch { return []; }
  const out: { id: string; path: string; dir: string; brains: string[] }[] = [];
  for (const id of ids.sort()) {
    try { const path = String(JSON.parse(readFileSync(join(locationsDir(), id, "location.json"), "utf8")).path ?? ""); if (path) out.push({ id, path, dir: join(locationsDir(), id, "brains"), brains: namesIn(join(locationsDir(), id, "brains")) }); } catch { /* not a location */ }
  }
  return out;
}
/** The brain folders that apply to `project`: the folder itself and each parent that has a list, nearest first. */
export function locationDirsFor(project: string | null | undefined): { path: string; dir: string }[] {
  const out: { path: string; dir: string }[] = []; if (!project) return out;
  for (let p = canon(project); ; p = dirname(p)) {
    const dir = locationBrainsDir(p); if (namesIn(dir).length) out.push({ path: p, dir });
    if (dirname(p) === p) break;
  }
  return out;
}
/** Add a brain to a location. Never overwrites. */
export function addLocationBrain(path: string, name: string, description: string, body: string, today = new Date().toISOString().slice(0, 10), source = "added in the app"): { ok: true } | { ok: false; error: string } {
  if (!NAME.test(name)) return { ok: false, error: "name must be lowercase letters, digits and dashes (max 40)" };
  if (!body.trim()) return { ok: false, error: "the brain needs text" };
  const dir = ensureLocation(path), f = join(dir, `${name}.md`);
  if (existsSync(f)) return { ok: false, error: `a brain named ${name} already exists in this location` };
  const q = (x: string) => JSON.stringify(x);
  writeFileSync(f, `---\nname: ${name}\ndescription: ${q(description.replace(/\s+/g, " ").trim().slice(0, 300))}\nversion: 1\nchangelog:\n  - {v: 1, date: ${today}, source: ${q(source)}, change: "first version"}\nreads: []\nskills: []\n---\n${body.trim()}\n`, { flag: "wx" });
  return { ok: true };
}
export function removeLocationBrain(path: string, name: string): boolean {
  const f = join(locationBrainsDir(path), `${name}.md`); if (!NAME.test(name) || !existsSync(f)) return false;
  rmSync(f); return true;
}
