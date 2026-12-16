// The picture of a person on a ticket card (the assignee), kept by the service so the page never loads a third-party host.
// GET /agentnet/avatar?url=<https address> answers the picture, or 404. The address comes from an MCP answer, so it is fenced:
//   - https only, the default port, no login in the address, a host the provider registry names (`avatarHosts`, subdomains too)
//   - every address the name resolves to is public (netGet), and a redirect is followed only to another allowed host
//   - 5 s in all, 256 KB at most, only PNG, JPEG, GIF or WebP by the first bytes (never SVG or HTML), whatever the type says
// One copy per address on disk: <home>/data/avatars/<sha256 of the address>.<ext>; the file name is the memory.
import type { Hono } from "hono";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir } from "../core/config";
import { problem, type Env } from "../core/http";
import { avatarHosts } from "../../plugin/shared/providers";
import { IMAGE_TYPES, sniff } from "./imageType";
import { netGet, type Get } from "./linkMeta";

export const AVATAR_MAX = 256 * 1024;
const TIMEOUT_MS = 5_000, HOPS = 3, URL_MAX = 600, FAILED_MAX = 500;

/** The address when a picture may be read from it, else null. */
export function avatarUrl(raw: string, hosts: string[] = avatarHosts()): URL | null {
  if (raw.length > URL_MAX) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || u.port || u.username || u.password || !hosts.some((h) => host === h || host.endsWith(`.${h}`))) return null;
  u.hash = "";
  return u;
}

export function avatarStore(o: { root?: string; get?: Get; hosts?: string[]; timeoutMs?: number } = {}) {
  const get = o.get ?? netGet(), hosts = o.hosts ?? avatarHosts();
  const where = () => join(o.root ?? dir("data"), "avatars");
  const name = (u: URL) => createHash("sha256").update(u.href).digest("hex");
  const reading = new Map<string, Promise<[Uint8Array, string] | null>>(), failed = new Set<string>();
  const have = (id: string): [Uint8Array, string] | null => {
    for (const ext of Object.keys(IMAGE_TYPES)) { const p = join(where(), `${id}.${ext}`); if (existsSync(p)) return [new Uint8Array(readFileSync(p)), IMAGE_TYPES[ext]!]; }
    return null;
  };
  async function fetchIt(first: URL): Promise<[Uint8Array, string] | null> {
    const signal = AbortSignal.timeout(o.timeoutMs ?? TIMEOUT_MS);
    let url: URL | null = first;
    for (let hop = 0; url && hop <= HOPS; hop++) {
      const page = await get(url, AVATAR_MAX + 1, signal);
      if (page.status >= 300 && page.status < 400 && page.location) { url = avatarUrl(new URL(page.location, url).href, hosts); continue; }
      if (page.status !== 200 || page.body.length > AVATAR_MAX) return null;
      const kind = sniff(page.body);
      if (!kind) return null;
      const bytes = new Uint8Array(page.body);
      mkdirSync(where(), { recursive: true });
      writeFileSync(join(where(), `${name(first)}.${kind}`), bytes, { mode: 0o600 });
      return [bytes, IMAGE_TYPES[kind]!];
    }
    return null;
  }
  /** The kept picture of an address, read once when it is not here yet. null: not allowed, not a picture, or not reachable. */
  async function picture(raw: string): Promise<[Uint8Array, string] | null> {
    const url = avatarUrl(raw, hosts);
    if (!url) return null;
    const id = name(url), kept = have(id);
    if (kept) return kept;
    if (failed.has(id)) return null;
    let run = reading.get(id);
    if (!run) {
      run = fetchIt(url).catch(() => null).then((got) => {
        reading.delete(id);
        if (!got) { failed.add(id); if (failed.size > FAILED_MAX) failed.delete(failed.keys().next().value!); }
        return got;
      });
      reading.set(id, run);
    }
    return run;
  }
  return { picture, count: () => (existsSync(where()) ? readdirSync(where()).length : 0) };
}
export type AvatarStore = ReturnType<typeof avatarStore>;

export function avatarRoutes(api: Hono<Env>, store: AvatarStore = avatarStore()) {
  api.get("/agentnet/avatar", async (c) => {
    const raw = c.req.query("url") ?? "";
    if (!avatarUrl(raw)) return problem(c, 422, "Can't do that", "url must be an https picture address of a known avatar host");
    const got = await store.picture(raw);
    if (!got) return problem(c, 404, "Not Found", "no such picture");
    return new Response(got[0] as Uint8Array<ArrayBuffer>, { headers: { "Content-Type": got[1], "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" } });
  });
}
