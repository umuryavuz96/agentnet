// Where the agents' browsers are kept: $AGENTNET_HOME/browsers/<name>/ (0700) with profile/ (0700, Chrome's own folder, which holds the
// sign-in) and browser.json (0600, no secret). No answer, event or log line reads profile/.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../../core/config";
import { logEvent } from "../../core/logger";
import { assertInHome } from "../../core/paths";
import { BrowserError, type BrowserRecord } from "./types";

/** A name is one folder, never a path. */
export const BROWSER_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const browsersDir = () => join(ROOT, "browsers");
const folder = (name: string) => join(browsersDir(), name);
/** Chrome's folder of this browser. */
export const profileDir = (name: string) => join(folder(name), "profile");
/** The staging folder of a re-sign-in (signin.ts resign): it becomes `profile/` only when the sign-in is checked. */
export const stagingDir = (name: string) => join(folder(name), "profile.next");
const readJson = (f: string): unknown => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

const subs = new Set<(name: string, removed: boolean) => void>();
/** Every write and removal of a browser record (needs.ts: a lost sign-in on the agents; the page's frame). Returns the function that stops it. */
export function onBrowser(fn: (name: string, removed: boolean) => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; }
const tell = (name: string, removed = false) => { for (const f of subs) try { f(name, removed); } catch { /* one listener never stops the others */ } };

export function getBrowser(name: string): BrowserRecord | null {
  const b = BROWSER_NAME.test(name) ? readJson(join(folder(name), "browser.json")) : null;
  return isObj(b) ? { ...(b as unknown as BrowserRecord), name } : null;
}
export function listBrowsers(): BrowserRecord[] {
  let names: string[] = []; try { names = readdirSync(browsersDir()).sort(); } catch { /* none yet */ }
  return names.flatMap((n) => getBrowser(n) ?? []);
}
export function mustBrowser(name: string): BrowserRecord { const b = getBrowser(name); if (!b) throw new BrowserError(`no browser ${name}`, 404); return b; }

/** Chrome's own questions are off in a new folder: "Save password?", sign in to Chrome, the welcome page. Chrome keeps these keys. */
export const QUIET = { credentials_enable_service: false, credentials_enable_autosignin: false, profile: { password_manager_enabled: false },
  signin: { allowed: false, allowed_on_next_startup: false }, browser: { has_seen_welcome_page: true }, autofill: { profile_enabled: false, credit_card_enabled: false } };
/** Writes Chrome's settings file of a folder that Chrome has not used yet. A folder that Chrome used keeps its own. */
export function quietFolder(profile: string): void {
  const dir = join(profile, "Default"), f = join(dir, "Preferences");
  if (existsSync(f)) return;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(f, JSON.stringify(QUIET), { mode: 0o600 });
}

/** The folders 0700, also when they were there before. Refuses a folder that a link moves out of agentnet's home. */
export function ensureFolders(name: string): void {
  assertInHome(folder(name), "browser");
  for (const d of [browsersDir(), folder(name), profileDir(name)]) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }
  assertInHome(profileDir(name), "browser");
  quietFolder(profileDir(name));
}
function write(b: BrowserRecord) {
  ensureFolders(b.name);
  const f = join(folder(b.name), "browser.json"), tmp = join(folder(b.name), ".browser.json.tmp");
  writeFileSync(tmp, JSON.stringify(b, null, 2) + "\n", { mode: 0o600 }); chmodSync(tmp, 0o600);
  renameSync(tmp, f);
  tell(b.name);
}

/** The owner's label (1 to 40 characters) and purpose line (0 to 200, "" removes it), one line each, trimmed. */
export function namesOf(v: { label?: unknown; purpose?: unknown }): Partial<Pick<BrowserRecord, "label" | "purpose">> {
  const out: Partial<Pick<BrowserRecord, "label" | "purpose">> = {};
  for (const [k, min, max] of [["label", 1, 40], ["purpose", 0, 200]] as const) {
    const x = v[k];
    if (x === undefined) continue;
    const t = typeof x === "string" ? x.trim() : null;
    if (t === null || t.length < min || t.length > max || /[\u0000-\u001f]/.test(t)) throw new BrowserError(`${k} must be one line of ${min} to ${max} characters`, 422);
    out[k] = t;
  }
  return out;
}

export function addBrowser(v: { name?: unknown; label?: unknown; purpose?: unknown }): BrowserRecord {
  const { name } = v;
  if (typeof name !== "string" || !BROWSER_NAME.test(name)) throw new BrowserError("name must be 1-32 lowercase letters, digits or dashes, and start with a letter or digit", 422);
  const names = namesOf(v);
  if (existsSync(folder(name))) throw new BrowserError(`there is a browser ${name} already`, 409);
  const b: BrowserRecord = { name, created: Date.now(), lastWake: null, ...names };
  if (b.purpose === "") delete b.purpose;
  write(b);
  logEvent("info", "browser added", { name });
  return b;
}

export function updateBrowser(name: string, p: Partial<Pick<BrowserRecord, "lastWake" | "services" | "addresses" | "label" | "purpose" | "helpers" | "blocked" | "missing">>): BrowserRecord {
  const b = { ...mustBrowser(name), ...p };
  if (b.purpose === "") delete b.purpose;
  write(b);
  return b;
}

/** A record that an earlier version wrote for a sealed box keeps `kind` and `volume` in browser.json. Its profile is not a native one: it needs
 *  a sign-in again on this computer. The volume stays on disk, agentnet never reads it. */
export const hasLeftover = (b: object): boolean => "kind" in b || "volume" in b;

/** Make `profile.next/` the profile of a leftover record and drop `kind` and `volume` from browser.json (spec §8). The old `profile/` is moved to
 *  `profile.box-old[-n]/`, never deleted; the volume stays. The record name and every other key stay. */
export function swapStaging(name: string): BrowserRecord {
  const b = mustBrowser(name), next = stagingDir(name), cur = profileDir(name);
  assertInHome(next, "browser"); assertInHome(cur, "browser");
  if (!existsSync(next)) throw new BrowserError(`no staging folder for ${name}`, 409);
  if (existsSync(cur)) {
    let old = join(folder(name), "profile.box-old");
    for (let i = 2; existsSync(old); i++) old = join(folder(name), `profile.box-old-${i}`);
    renameSync(cur, old);
  }
  renameSync(next, cur); chmodSync(cur, 0o700);
  const { kind: _k, volume: _v, ...rest } = b as BrowserRecord & { kind?: string; volume?: string };
  write(rest as BrowserRecord);
  logEvent("info", "browser converted to native", { name });
  return rest as BrowserRecord;
}
/** Delete the staging folder of a failed re-sign-in: only this folder, by its exact name. */
export function dropStaging(name: string): void {
  const next = stagingDir(name); assertInHome(next, "browser");
  rmSync(next, { recursive: true, force: true });
}

/** Delete the folder. The browser ends before this (holder.ts forget). A link in place of the folder: only the link goes. */
export function removeBrowser(name: string): void {
  if (!BROWSER_NAME.test(name) || !existsSync(folder(name))) throw new BrowserError(`no browser ${name}`, 404);
  rmSync(folder(name), { recursive: true, force: true });
  logEvent("info", "browser removed", { name });
  tell(name, true);
}
