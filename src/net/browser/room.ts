// Room for awake browsers (G940 T3, plan section 4). An account is disk; an awake browser is memory. Few awake browsers run at once:
// the count has a cap, and the live free memory has a bound. A start that finds no room sleeps the longest-idle browser, else waits
// in a queue, else gets one plain sentence (503). One source for the numbers: the defaults here, config/browsers.json over them.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dir } from "../../core/config";
import { BrowserError } from "./types";

export interface RoomSettings { maxAwake: number; perBrowserMb: number; reserveMb: number }
export const ROOM_DEFAULTS: RoomSettings = { maxAwake: 8, perBrowserMb: 450, reserveMb: 1536 };
/** A start waits this long for room, then it gets the 503. */
export const ROOM_WAIT_MS = 60_000;
const POLL_MS = 1_000;

export interface Room { awake: number; max: number; availableMb: number | null; perBrowserMb: number; more: number; waiting: number }

/** What the room needs to know of the browsers: holder.ts gives it (the room imports no holder). */
export interface Pool {
  /** The names of the browsers that hold memory now (a start that waits for room holds none). */
  awake(): string[];
  /** The agents that use the browsers now, and a mark for each sign-in. */
  users(): string[];
  /** Sleep the awake browser with no lease and no sign-in that was used longest ago, `keep` excepted. Its name, or null. */
  sleepLongestIdle(keep: string): Promise<string | null>;
  /** The start of `name` has the room: it counts as awake from now. */
  admitted(name: string): void;
}
let pool: Pool = { awake: () => [], users: () => [], sleepLongestIdle: async () => null, admitted: () => {} };
export const setPool = (p: Pool): void => { pool = p; };

let override: { settings?: Partial<RoomSettings>; memory?: () => number | null; waitMs?: number; pollMs?: number } = {};
/** Tests: the settings, the memory reader and the times. Called with nothing, it resets. */
export function configureRoom(o: typeof override = {}): void { override = o; }

const num = (v: unknown, d: number, min: number): number => (typeof v === "number" && Number.isFinite(v) && v >= min ? v : d);
/** The settings of now: defaults, then config/browsers.json (read at each use, so an edit counts at once), then the test's. */
export function roomSettings(): RoomSettings {
  let file: Partial<Record<keyof RoomSettings, unknown>> = {};
  try { file = JSON.parse(readFileSync(join(dir("config"), "browsers.json"), "utf8")) ?? {}; } catch { /* no file: the defaults */ }
  const s = { ...file, ...override.settings };
  return { maxAwake: Math.floor(num(s.maxAwake, ROOM_DEFAULTS.maxAwake, 1)), perBrowserMb: num(s.perBrowserMb, ROOM_DEFAULTS.perBrowserMb, 1), reserveMb: num(s.reserveMb, ROOM_DEFAULTS.reserveMb, 0) };
}

/** Free memory in MB that a new program can use now, or null when this computer cannot say. A capability check, not a platform name:
 *  `/proc/meminfo` MemAvailable when the file exists, else `vm_stat` (free + inactive + speculative + purgeable pages × page size). */
export function availableMb(): number | null {
  if (override.memory) return override.memory();
  try {
    if (existsSync("/proc/meminfo")) {
      const kb = /^MemAvailable:\s+(\d+)/m.exec(readFileSync("/proc/meminfo", "utf8"))?.[1];
      return kb ? Math.floor(Number(kb) / 1024) : null;
    }
    const out = execFileSync("vm_stat", { encoding: "utf8", timeout: 5_000 });
    const size = Number(/page size of (\d+) bytes/.exec(out)?.[1]);
    const pages = (k: string) => Number(new RegExp(`^Pages ${k}:\\s+(\\d+)`, "m").exec(out)?.[1] ?? 0);
    if (!size) return null;
    return Math.floor(((pages("free") + pages("inactive") + pages("speculative") + pages("purgeable")) * size) / 1024 / 1024);
  } catch { return null; }
}

const queue: { name: string; ok: () => void }[] = [];
/** How many more browsers may start now: the cap and the memory, whichever is less. No memory reading: the cap only. */
function moreFor(awake: number, mb: number | null, s: RoomSettings): number {
  const byCap = s.maxAwake - awake;
  const byMemory = mb === null ? Infinity : Math.floor((mb - s.reserveMb) / s.perBrowserMb);
  return Math.max(0, Math.min(byCap, byMemory));
}
export function room(): Room {
  const s = roomSettings(), awake = pool.awake().length, mb = availableMb();
  return { awake, max: s.maxAwake, availableMb: mb, perBrowserMb: s.perBrowserMb, more: moreFor(awake, mb, s), waiting: queue.length };
}

/** One try for `name`: room now, else sleep the longest-idle browser and read again. True: the start counts as awake from now. */
async function attempt(name: string): Promise<boolean> {
  const s = roomSettings();
  let more = moreFor(pool.awake().length, availableMb(), s);
  if (more <= 0 && await pool.sleepLongestIdle(name)) more = moreFor(pool.awake().length, availableMb(), s);
  if (more <= 0) return false;
  pool.admitted(name); // in the same tick as the check: the next start sees this one
  return true;
}

let pumping = false;
/** Serve the queue in order. A start behind the first waits for it. */
async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try { while (queue.length && await attempt(queue[0]!.name)) queue.shift()!.ok(); } finally { pumping = false; }
}
/** A browser went to sleep, or became idle: the queue tries again. */
export const roomChanged = (): void => { if (queue.length) void pump().catch(() => {}); };

/** Called by the holder before the launcher. Returns when the browser may start; else a 503 with the sentence. */
export function admit(name: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let poll: ReturnType<typeof setInterval>, limit: ReturnType<typeof setTimeout>;
    const entry = { name, ok: () => { clearInterval(poll); clearTimeout(limit); resolve(); } };
    queue.push(entry);
    poll = setInterval(roomChanged, override.pollMs ?? POLL_MS); // memory can free with no event of ours
    limit = setTimeout(() => {
      const i = queue.indexOf(entry); if (i < 0) return;
      queue.splice(i, 1); clearInterval(poll);
      const r = room(), who = [...new Set(pool.users())].sort().join(", ") || "no agent";
      reject(new BrowserError(`No room for another browser now: ${r.awake} of ${r.max} are in use by ${who}. It opens when one closes.`, 503));
      roomChanged();
    }, override.waitMs ?? ROOM_WAIT_MS);
    for (const t of [poll, limit]) (t as { unref?: () => void }).unref?.();
    roomChanged();
  });
}
