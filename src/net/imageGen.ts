// AGENT-1303: the generate_image tool. The agent's setup must list it (grants.ts). The picture is made by the first runtime that can
// (Runtime.generateImage), one at a time, and saved at a path inside the agent's own folder. Each image writes one ImageGenerated event.
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { runtimes, type ImageResult } from "../runtime";
import { providerSnapshot } from "./providerSnapshot";
import { agentHome, agentRoot } from "./agentHome";
import { emit } from "./store";

/** The most pictures a day, all agents together. Empty: no limit. The one place for it (the owner set no number). */
export const IMAGE_LIMIT: number | null = null;
/** How long one picture may take before the run is stopped. */
export const IMAGE_TIMEOUT_MS = 5 * 60_000;
/** How long the tool call waits for the picture. Claude Code ends a plugin's tool call after 30 s (measured 16 Dec 2026: the agent got an
 *  error at 30 s, the picture was saved at 190 s), so a longer one answers before that and the agent gets a message at the end. */
export const ANSWER_MS = 20_000;
const OK_EXT = [".png", ".jpg", ".jpeg", ".webp"];

export type ImageAnswer = { ok: true; path: string; ms: number } | { ok: false; status: number; error: string };
export interface ImageDeps { /** null: no maker (a test) */ make?: ((prompt: string, timeoutMs: number, images: string[]) => Promise<ImageResult>) | null; now?: () => number; timeoutMs?: number }

/** A test seam: the maker and clock the route uses in place of the real ones. Absent in production. */
let seam: ImageDeps = {};
export const useImageDeps = (d: ImageDeps = {}): void => { seam = d; };
let busy = false;
let today = { day: "", n: 0 };

/** The folder inside `root` that `path` names, else null. A link out of the folder counts as out. */
export function insideFolder(root: string, home: string, path: string): string | null {
  const full = resolve(isAbsolute(path) ? path : join(home, path)), base = resolve(root);
  const inside = (p: string, b: string) => { const r = relative(b, p); return r !== "" && !r.startsWith("..") && !isAbsolute(r); };
  if (!inside(full, base)) return null;
  return inside(real(full), real(base)) ? full : null;
}
/** The real place of a path that may not exist yet: the real place of its first existing folder, then the rest as written. */
function real(p: string): string {
  let up = p; while (!existsSync(up) && up !== dirname(up)) up = dirname(up);
  try { return join(realpathSync(up), p.slice(up.length)); } catch { return p; }
}
const firstMaker = (): ((prompt: string, timeoutMs: number, images: string[]) => Promise<ImageResult>) | null => {
  const rt = runtimes().find((r) => r.generateImage); return rt ? (p, t, i) => rt.generateImage!({ prompt: p, timeoutMs: t, images: i }) : null;
};
/** Why the image maker's account may not run now (its windows are at the stop line), else null: no run starts past the line. */
export function makerStopped(now = Date.now()): string | null {
  const rt = runtimes().find((r) => r.generateImage); if (!rt) return null;
  const p = providerSnapshot(now).providers.find((x) => x.kind === rt.kind);
  const open = p?.accounts.filter((a) => !a.stopped) ?? [];
  if (!p || !p.accounts.length || open.length) return null;
  const a = p.accounts[0]!, full = a.windows.filter((w) => w.resetsAt && w.pct >= 90).map((w) => w.resetsAt!).sort((x, y) => x - y)[0];
  const at = full ? ` It resets at ${new Date(full).toTimeString().slice(0, 5)}.` : "";
  return `${a.stopped ?? "the account is at its stop line"}${at}`;
}

/** The tool call's answer: the picture when it is ready in `waitMs`, else `making`; then `tell` gets one message when it is saved or failed. */
export async function answerImage(run: Promise<ImageAnswer>, path: string, tell: (subject: string, body: string) => void, waitMs = ANSWER_MS): Promise<ImageAnswer | { ok: true; making: true; note: string }> {
  let late = false, t: ReturnType<typeof setTimeout> | undefined;
  const safe = run.catch((e): ImageAnswer => ({ ok: false, status: 500, error: `agentnet: no image: ${(e as Error).message}` }));
  void safe.then((r) => { if (late) tell(r.ok ? "Your picture is ready" : "Your picture failed", r.ok ? `The picture is saved at ${r.path}. Look at it, then use it. Do not generate it again.` : `No picture was made for ${path}. ${r.error}`); });
  const first = await Promise.race([safe, new Promise<null>((ok) => { t = setTimeout(() => { late = true; ok(null); }, waitMs); })]);
  clearTimeout(t);
  return first ?? { ok: true, making: true, note: `The picture is still being made; it can take up to ${IMAGE_TIMEOUT_MS / 60_000} minutes. Do not call generate_image again and do not wait for the file. You get one message when it is saved, or when it failed.` };
}

export async function generateImage(agent: { id: string; name: string }, input: { prompt?: unknown; path?: unknown; images?: unknown }, deps: ImageDeps = seam): Promise<ImageAnswer> {
  const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "", path = typeof input.path === "string" ? input.path.trim() : "";
  if (!prompt) return { ok: false, status: 400, error: "agentnet: generate_image needs a prompt." };
  if (!path) return { ok: false, status: 400, error: "agentnet: generate_image needs a path." };
  const to = insideFolder(agentRoot(agent.name), agentHome(agent.name), path);
  if (!to) return { ok: false, status: 403, error: "agentnet: the path is outside your agent folder. Choose a path inside it." };
  if (!OK_EXT.some((e) => to.toLowerCase().endsWith(e))) return { ok: false, status: 400, error: `agentnet: the path must end in ${OK_EXT.join(", ")}.` };
  const asked = input.images === undefined ? [] : Array.isArray(input.images) ? input.images : null;
  if (!asked || asked.some((x) => typeof x !== "string" || !x.trim())) return { ok: false, status: 400, error: "agentnet: images must be a list of file paths." };
  const images: string[] = [];
  for (const x of asked as string[]) {
    const f = insideFolder(agentRoot(agent.name), agentHome(agent.name), x.trim());
    if (!f) return { ok: false, status: 403, error: `agentnet: the reference image ${x} is outside your agent folder. Copy it inside first.` };
    if (!existsSync(f)) return { ok: false, status: 400, error: `agentnet: the reference image ${x} does not exist.` };
    if (!OK_EXT.some((e) => f.toLowerCase().endsWith(e))) return { ok: false, status: 400, error: `agentnet: a reference image must end in ${OK_EXT.join(", ")}.` };
    images.push(f);
  }
  const make = deps.make === undefined ? firstMaker() : deps.make;
  if (deps.make === undefined) { const why = makerStopped(); if (why) return { ok: false, status: 429, error: `agentnet: quota reached: ${why}` }; }
  if (!make) return { ok: false, status: 409, error: "agentnet: no image tool: no runtime on this machine makes images." };
  const day = new Date((deps.now ?? Date.now)()).toISOString().slice(0, 10);
  if (today.day !== day) today = { day, n: 0 };
  if (IMAGE_LIMIT !== null && today.n >= IMAGE_LIMIT) return { ok: false, status: 429, error: "agentnet: quota reached: the image limit of today is used." };
  if (busy) return { ok: false, status: 409, error: "agentnet: busy: another image is in the making. Try again soon." };
  busy = true;
  try {
    const t0 = (deps.now ?? Date.now)(), r = await make(prompt, deps.timeoutMs ?? IMAGE_TIMEOUT_MS, images), ms = (deps.now ?? Date.now)() - t0;
    if (!r.ok) return { ok: false, status: r.code === "quota" ? 429 : r.code === "timeout" ? 504 : 502, error: `agentnet: ${r.code === "quota" ? "quota reached" : r.code === "no-tool" ? "no image tool" : r.code === "timeout" ? "timeout" : "no image"}: ${r.reason}.` };
    mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, r.bytes);
    today.n++;
    emit({ agent: agent.id, type: "ImageGenerated", data: { path: to, ms, bytes: r.bytes.length }, source: "service", ts: (deps.now ?? Date.now)() });
    return { ok: true, path: to, ms };
  } finally { busy = false; }
}
