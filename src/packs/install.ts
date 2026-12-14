// Part "install" (AGENT-1068, 1069): puts a checked pack under $AGENTNET_HOME/packs and takes it away again. Contract: docs/plans/team-packs-2026-12-12.md, part 6.
// Files are copied and nothing of the pack is started. It writes only under packsDir().
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runningRuns } from "./flows";
import { checkPack, installedPack, missingNeeds, packFiles, packsDir } from "./load";
import { fetchPack } from "./source";
import type { Installed, Pack, PackFault, PackRecord } from "./types";

export class PackRefused extends Error { constructor(readonly status: 404 | 409 | 422, message: string, readonly faults?: PackFault[]) { super(message); } }

export interface Checked { pack: Pack; commit: string | null; /** the source as the record keeps it: a folder with its full path */ source: string }
/** Fetches and checks a pack, gives it to `use`, and removes the fetched copy. `use` must not wait: the files are gone after it. */
export async function withPack<T>(source: string, use: (c: Checked) => T): Promise<T> {
  let f; try { f = await fetchPack(source); } catch (e) { throw new PackRefused(422, (e as Error).message); }
  try {
    const c = checkPack(f.dir); if (!c.ok) throw new PackRefused(422, "This pack is refused.", c.faults);
    return use({ pack: c.pack, commit: f.commit, source: f.commit === null ? f.dir : source.trim() });
  } finally { f.done(); }
}

/** Why this pack cannot be installed here, or null. The owner hears it before the question. */
export function refusal({ pack, source }: Checked): string | null {
  const here = installedPack(pack.name), names = pack.brings.servers.map((s) => s.name), runs = here ? runningRuns(pack.name) : [];
  if (here && here.record.source !== source) return `A pack ${pack.name} is installed already, from ${here.record.source}. Remove it first: agentnet team remove ${pack.name}`;
  if (runs.length) return busy(pack.name, runs);
  // The library of the pack comes before the one of the user, so an equal name would replace a server that the user knows.
  const free = missingNeeds({ ...pack, needs: { servers: names, skills: [], programs: [] } }), clash = names.find((n) => !free.includes(`server ${n}`));
  return clash === undefined ? null : `The pack brings a server ${clash}, and you have a server ${clash} already: rename one of the two.`;
}
const busy = (name: string, runs: number[]) => `A flow of ${name} runs. Wait for its end, or stop it first: ${runs.map((id) => `agentnet team stop ${id}`).join(", ")}`;

/** `digest`: the one of the check that the owner said yes to. The same source again is an update. */
export const installPack = (i: { source: string; digest: string; hooks: boolean }): Promise<Installed> => withPack(i.source, (c) => {
  const no = refusal(c), { name, version, digest } = c.pack; if (no) throw new PackRefused(409, no);
  const moved = () => new PackRefused(409, "The pack changed after the check. Check it again, and read what it brings now.");
  if (digest !== i.digest) throw moved();
  mkdirSync(packsDir(), { recursive: true });
  const tmp = mkdtempSync(join(packsDir(), ".new-")), fresh = join(tmp, "pack"), old = join(tmp, "old"), dir = join(packsDir(), name);
  try {
    for (const f of packFiles(c.pack.dir)) {
      const from = join(c.pack.dir, f), to = join(fresh, f); mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, readFileSync(from)); chmodSync(to, statSync(from).mode & 0o111 ? 0o755 : 0o644);
    }
    const copy = checkPack(fresh); if (!copy.ok || copy.pack.digest !== digest) throw moved(); // the copy is what runs, so the copy is what counts
    const record: PackRecord = { name, version, source: c.source, commit: c.commit, digest, hooks_ok: i.hooks, accepted_at: Date.now() };
    writeFileSync(join(tmp, "record"), JSON.stringify(record, null, 2), { mode: 0o600 });
    // The folder first: until the new record is there, the old one does not fit it, and the pack does not start.
    if (existsSync(dir)) renameSync(dir, old);
    try { renameSync(fresh, dir); renameSync(join(tmp, "record"), `${dir}.json`); } catch (e) { rmSync(dir, { recursive: true, force: true }); if (existsSync(old)) renameSync(old, dir); throw e; }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  return installedPack(name)!;
});

export function removePack(name: string): void {
  if (!installedPack(name)) throw new PackRefused(404, `There is no installed pack ${name}.`);
  const runs = runningRuns(name); if (runs.length) throw new PackRefused(409, busy(name, runs));
  const dir = join(packsDir(), name); rmSync(`${dir}.json`); rmSync(dir, { recursive: true, force: true });
}
