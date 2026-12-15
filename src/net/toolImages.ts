// The picture a tool call returned, kept next to the chat's other pictures (chatImages.ts serves it) so the tool box can
// show it: <home>/data/chat-images/<agent>/tool-<call id>.<ext>. One per call; the file name is the memory, so a reload
// or a restart finds it again.
//
// An image block is written as the transcript has it. A link (Figma's get_screenshot) is short-lived, so it is read as the
// result arrives: the plugin posts it (POST /agentnet/tool-image), and a chat feed that meets it asks too. The address
// comes from a tool's answer, so the read is fenced like linkMeta.ts:
//   - only https, the default port, no login in the address; every resolved address must be public (netGet)
//   - only the hosts below, plus the host of the very MCP server that gave the answer, as the agent's config names it
//   - a redirect is followed only on the same host
//   - 5 s in all, 10 MB at most, only a picture content type whose bytes are a PNG, JPEG, GIF or WebP
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeStateFile } from "../core/layout";
import { configDirOf } from "./agent-config";
import { userClaudeJson } from "./adopt-safe";
import { IMAGE_MAX, sniff, storeDir } from "./chatImages";
import { netGet, type Get } from "./linkMeta";
import { claudeHome, mcpOf } from "./feed";
import { live } from "./store";
import { assetHosts } from "../../plugin/shared/providers";

/** Known MCP asset hosts (the provider registry's `assetHosts`); their subdomains too. */
const HOSTS = assetHosts();
const TIMEOUT_MS = 5_000, HOPS = 3, URL_MAX = 2_000, FAILED_MAX = 500;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const EXTS = ["png", "jpg", "gif", "webp"];

const serverName = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_");
/** The https hosts the config files name for one MCP server: user and project entries of a .claude.json, and a .mcp.json. */
export function configuredHosts(files: string[], project: string | null, server: string): string[] {
  const out = new Set<string>();
  for (const file of files) {
    let j: Record<string, any>;
    try { j = JSON.parse(readFileSync(file, "utf8")); } catch { continue; }
    for (const servers of [j?.mcpServers, project ? j?.projects?.[project]?.mcpServers : null]) {
      for (const [name, def] of Object.entries((servers ?? {}) as Record<string, { url?: unknown }>)) {
        if (serverName(name) !== server || typeof def?.url !== "string") continue;
        try { const u = new URL(def.url); if (u.protocol === "https:") out.add(u.hostname); } catch { /* not an address */ }
      }
    }
  }
  return [...out];
}
/** The config files of one agent: its own .claude.json or the owner's, and its project's .mcp.json. */
function agentHosts(agent: string, server: string): string[] {
  const own = configDirOf(agent), project = live().find((a) => a.name === agent)?.project ?? null;
  return configuredHosts([own === claudeHome() ? userClaudeJson() : claudeStateFile(own), ...(project ? [join(project, ".mcp.json")] : [])], project, server);
}

export function toolPictures(o: { root?: string; get?: Get; hosts?: (agent: string, server: string) => string[]; timeoutMs?: number } = {}) {
  const get = o.get ?? netGet(), hosts = o.hosts ?? agentHosts;
  const reading = new Map<string, Promise<string | null>>(), failed = new Set<string>();
  const fileOf = (agent: string, id: string, ext: string) => join(storeDir(agent, o.root), `tool-${id}.${ext}`);
  /** The copy already kept for a call, or null. */
  const kept = (agent: string, id: string): string | null => (ID_RE.test(id) ? EXTS.map((x) => fileOf(agent, id, x)).find((p) => existsSync(p)) ?? null : null);
  function write(agent: string, id: string, bytes: Uint8Array): string | null {
    const kind = bytes.length <= IMAGE_MAX ? sniff(bytes) : null;
    if (!kind) return null;
    const path = fileOf(agent, id, kind);
    try { mkdirSync(storeDir(agent, o.root), { recursive: true }); writeFileSync(path, bytes, { flag: "wx", mode: 0o600 }); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") return null; }
    return path;
  }
  /** Keep the base64 bytes of an image block. Returns the copy's path, or null when it is no picture we take. */
  function keepData(agent: string, id: string, data: string): string | null {
    if (!ID_RE.test(id) || data.length > Math.ceil(IMAGE_MAX / 3) * 4) return null;
    return kept(agent, id) ?? write(agent, id, Buffer.from(data, "base64"));
  }
  async function read(agent: string, id: string, raw: string, server: string): Promise<string | null> {
    const signal = AbortSignal.timeout(o.timeoutMs ?? TIMEOUT_MS);
    let url = new URL(raw);
    const host = url.hostname;
    if (!HOSTS.some((h) => host === h || host.endsWith(`.${h}`)) && !hosts(agent, server).includes(host)) return null;
    for (let hop = 0; hop <= HOPS; hop++) {
      if (url.protocol !== "https:" || url.port || url.username || url.password || url.hostname !== host) return null;
      const page = await get(url, IMAGE_MAX + 1, signal);
      if (page.status >= 300 && page.status < 400 && page.location) { url = new URL(page.location, url); continue; }
      return page.status === 200 && /^image\/(?:png|jpe?g|gif|webp)\b/i.test(page.type) ? write(agent, id, page.body) : null;
    }
    return null;
  }
  /** Read a picture link once and keep it. Everyone who asks meanwhile shares the read; a failed one is not tried again. */
  function keepLink(agent: string, id: string, url: string, server: string): Promise<string | null> {
    if (!ID_RE.test(id) || url.length > URL_MAX) return Promise.resolve(null);
    const have = kept(agent, id);
    if (have) return Promise.resolve(have);
    const key = `${agent}\n${id}\n${url}`;
    if (failed.has(key)) return Promise.resolve(null);
    let run = reading.get(key);
    if (!run) {
      run = read(agent, id, url, server).catch(() => null).then((path) => {
        reading.delete(key);
        if (!path) { failed.add(key); if (failed.size > FAILED_MAX) failed.delete(failed.keys().next().value!); }
        return path;
      });
      reading.set(key, run);
    }
    return run;
  }
  return { kept, keepData, keepLink };
}
export type ToolPictures = ReturnType<typeof toolPictures>;
/** The service's own reader, shared by the feeds and the plugin's route: one read per link. */
let shared: ToolPictures | undefined;
export const pictures = (): ToolPictures => (shared ??= toolPictures());
/** POST /agentnet/tool-image: the plugin's word that an MCP tool of its agent just returned a picture link. */
export function toolImagePosted(agent: string, raw: unknown, pics: ToolPictures = pictures()): Promise<string | null> {
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const mcp = typeof b.tool === "string" ? mcpOf(b.tool) : null;
  if (!mcp || mcp.server === "agentnet" || typeof b.tool_use_id !== "string" || typeof b.url !== "string") return Promise.resolve(null);
  return pics.keepLink(agent, b.tool_use_id, b.url, mcp.server);
}
