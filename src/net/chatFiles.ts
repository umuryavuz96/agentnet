// Files and pictures named in an agent's chat reply.
// GET /agentnet/agents/:name/file?path=<path>&lines=<n or a-b>  reads one file for the chat's file card and focus view;
//   with &probe=1 it answers only { found } (200 either way), for the file check that turns a path in a reply into a chip.
//   A relative path is read from the first folder that has it (workFolders.ts: recent working folders, project folder, home); an absolute one must be inside it. The real path (symlinks
//   resolved) must stay inside the folder, a `..` segment is refused, and so are secrets: any `.env*`, `.git`, `.ssh`, `.aws`
//   segment, key and certificate files. Only known text and code extensions, PNG, JPEG, GIF and WebP and MP4, WebM and MOV video are served; text must
//   have no NUL byte, and at most TEXT_MAX bytes are read (the answer says `truncated`). Pictures are streamed with the type their
//   A folder answers its entries (`kind: "dir"`, folders first, secrets left out, `open` false for a type that is not served); its probe path ends in `/`.
//   bytes say (sniff), never SVG. A video (VIDEO_MAX, 2 GiB at most; the first bytes must say MP4, MOV or WebM) is streamed from disk with HTTP Range (206), so the player can seek; it is never read whole. GET only, panel auth like the other panel reads. 404 for anything refused, with no hint which.
import type { Hono } from "hono";
import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { problem, type Env } from "../core/http";
import { ROOT } from "../core/config";
import { inHome, realOf } from "../core/paths";
import { transcriptFileOf } from "../runtime";
import { sniff } from "./chatImages";
import { connectionsDir } from "./connections/store";
import { sniffVideo, VIDEO_MAX, VIDEO_TYPES } from "./videoType";
import { NAME_RE } from "./routes";
import { live } from "./store";
import { resolveChatFile, workFolders } from "./workFolders";

export const TEXT_MAX = 200 * 1024;
const TEXT_EXT = new Set("ts tsx js jsx mjs cjs vue json jsonl md mdx txt css scss html yaml yml toml sh zsh py rs go swift kt java rb sql ini lock csv log conf plist svg".split(" "));
const IMG_TYPE: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const SECRET = /^(agent-keys\.env|\.env.*|\.git|\.ssh|\.aws|\.gnupg|\.netrc|\.config|\.claude|\.local|Library|.*\.(pem|key|p12|pfx|crt|sqlite3?|db|db-wal|db-shm)|id_(rsa|ed25519|ecdsa|dsa)(\.pub)?)$/i;
/** The part of an absolute path that the secret check reads. The folders agentnet gives the director and an agent to work in are inside its
 *  data folder, by default ~/.local/share/agentnet: there the check starts below that folder, else `.local` refuses every file they make.
 *  The rest of the data folder (tokens, accounts, databases) stays refused. */
function checked(p: string, root: string | null): string {
  const r = root && p.startsWith(`${root}/`) ? p.slice(root.length + 1) : null, m = r && /^(?:director|agents\/[a-z0-9][a-z0-9-]*\/work)\/(.*)$/s.exec(r);
  return m ? m[1]! : p;
}
const extOf = (p: string) => (basename(p).split(".").pop() ?? "").toLowerCase();

export type DirEntry = { name: string; dir: boolean; open: boolean };
export const DIR_MAX = 500;
export type FileRead = { kind: "dir"; path: string; entries: DirEntry[]; truncated: boolean } | { kind: "text"; path: string; total: number; from: number; to: number; text: string; truncated: boolean } | { kind: "image"; bytes: Uint8Array<ArrayBuffer>; type: string } | { kind: "video"; real: string; size: number; type: string };

const served = (name: string) => { const e = extOf(name); return e in IMG_TYPE || e === "jpeg" || e in VIDEO_TYPES || TEXT_EXT.has(e); };

/** The entries of a folder that already passed the path checks: folders first, then files, each by name. Secrets are not listed. */
function readFolder(real: string, path: string): FileRead {
  const all = readdirSync(real, { withFileTypes: true }).filter((d) => !SECRET.test(d.name))
    .map((d) => { const dir = d.isDirectory(); return { name: d.name, dir, open: dir || served(d.name) }; })
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  return { kind: "dir", path, entries: all.slice(0, DIR_MAX), truncated: all.length > DIR_MAX };
}

/** The file or folder at `path` for an agent whose project folder is `base`, or null when it is missing, outside, a secret or not readable text or picture. */
export function readChatFile(base: string | null, path: string, lines?: string): FileRead | null {
  if (!base || !path || path.length > 400 || path.includes("\0")) return null;
  const typed = path.replace(/^~(?=\/|$)/, homedir());
  if (path.split(/[\\/]/).includes("..") || checked(typed, ROOT).split(/[\\/]/).some((s) => SECRET.test(s))) return null;
  const abs = isAbsolute(typed) ? resolve(typed) : resolve(join(base, typed));
  if (!inHome(abs, base)) return null;
  const real = realOf(abs);
  if (!real || checked(real, realOf(ROOT)).split(/[\\/]/).some((s) => SECRET.test(s))) return null;
  if (inHome(real, connectionsDir())) return null; // the sign-ins of the services
  const ext = extOf(real), isImg = ext in IMG_TYPE || ext === "jpeg", isVid = ext in VIDEO_TYPES;
  try {
    const st = statSync(real);
    if (st.isDirectory()) return readFolder(real, abs);
    if (!st.isFile() || !served(real)) return null;
    if (isVid) {
      if (st.size < 12 || st.size > VIDEO_MAX) return null;
      const head = new Uint8Array(12), fd = openSync(real, "r");
      try { readSync(fd, head, 0, 12, 0); } finally { closeSync(fd); }
      const type = sniffVideo(head);
      return type ? { kind: "video", real, size: st.size, type } : null;
    }
    const cap = isImg ? 10 * 1024 * 1024 : TEXT_MAX;
    if (isImg && st.size > cap) return null;
    const n = Math.min(st.size, cap), buf = new Uint8Array(n), fd = openSync(real, "r");
    try { readSync(fd, buf, 0, n, 0); } finally { closeSync(fd); }
    if (isImg) { const k = sniff(buf); return k ? { kind: "image", bytes: buf as Uint8Array<ArrayBuffer>, type: IMG_TYPE[k]! } : null; }
    if (buf.includes(0)) return null;
    const all = new TextDecoder().decode(buf).replace(/\n$/, "").split("\n");
    const m = /^(\d{1,6})(?:-(\d{1,6}))?$/.exec(lines ?? "");
    const from = m ? Math.min(Math.max(1, all.length), Math.max(1, Number(m[1]))) : 1, to = m ? Math.min(all.length, Math.max(from, Number(m[2] ?? m[1]))) : all.length;
    return { kind: "text", path, total: all.length, from, to, text: all.slice(from - 1, to).join("\n"), truncated: st.size > TEXT_MAX };
  } catch { return null; }
}

/** The bytes `Range: bytes=a-b` asks for out of `size`: [start, end] inclusive, "all" with no header, or null when it cannot be met (416). One range only. */
export function parseRange(h: string | undefined | null, size: number): [number, number] | "all" | null {
  if (!h) return "all";
  const m = /^bytes=(\d*)-(\d*)$/.exec(h.trim());
  if (!m || (m[1] === "" && m[2] === "")) return "all";
  let a: number, b: number;
  if (m[1] === "") { const n = Number(m[2]); if (n <= 0) return null; a = Math.max(0, size - n); b = size - 1; }
  else { a = Number(m[1]); b = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1); }
  return a > b || a >= size ? null : [a, b];
}

export function chatFileRoutes(api: Hono<Env>) {
  api.get("/agentnet/agents/:name/file", (c) => {
    const name = String(c.req.param("name"));
    if (!NAME_RE.test(name)) return problem(c, 422, "Can't do that", "bad agent name");
    const r = live().find((a) => a.name === name);
    // A path is looked up in the folders the agent's turn worked in, then its project, then the home (workFolders.ts); the first hit wins.
    let transcript: string | null = null;
    try { transcript = r ? transcriptFileOf({ ...r, name }) : null; } catch { /* no transcript: project and home only */ }
    const hit = resolveChatFile(workFolders(transcript, r?.project ?? null), c.req.query("path") ?? "", c.req.query("lines") ?? undefined), f = hit?.file ?? null;
    // probe=1: the chat only asks whether the file is there (a path becomes a chip), so a miss is an answer, not a 404. `path` is the full path found, for the chip's hover.
    if (c.req.query("probe") === "1") return c.json({ found: !!f, ...(hit ? { path: f?.kind === "dir" ? f.path.replace(/\/?$/, "/") : hit.full } : {}) }, 200, { "Cache-Control": "private, no-cache" });
    if (!f) return problem(c, 404, "Not Found", "no such file for this agent");
    if (f.kind === "image") return new Response(f.bytes, { headers: { "Content-Type": f.type, "Cache-Control": "private, max-age=60", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" } });
    if (f.kind === "video") {
      const r = parseRange(c.req.header("range"), f.size), h = { "Content-Type": f.type, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=60", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" };
      if (!r) return new Response(null, { status: 416, headers: { ...h, "Content-Range": `bytes */${f.size}` } });
      const [a, b] = r === "all" ? [0, f.size - 1] : r, body = Bun.file(f.real).slice(a, b + 1);
      return new Response(body, { status: r === "all" ? 200 : 206, headers: { ...h, "Content-Length": String(b - a + 1), ...(r === "all" ? {} : { "Content-Range": `bytes ${a}-${b}/${f.size}` }) } });
    }
    return c.json(f, 200, { "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" });
  });
}
