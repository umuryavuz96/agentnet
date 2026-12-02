// Where a path in an agent's reply is looked up: the folders its recent turn worked in (the cwd of its recent tool calls and
// the `cd` targets of its shell commands, read from its transcript), newest first, then its project folder, then the home.
// The first folder that has the file wins, so a bare `CLAUDE.md` is the one of the repo the agent just worked in.
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { readChatFile, type FileRead } from "./chatFiles";

const TAIL = 2_000_000, MAX_FOLDERS = 12;
const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };

function tail(path: string): string {
  try {
    const size = statSync(path).size, n = Math.min(size, TAIL), buf = new Uint8Array(n), fd = openSync(path, "r");
    try { readSync(fd, buf, 0, n, size - n); } finally { closeSync(fd); }
    const s = new TextDecoder().decode(buf);
    return size > n ? s.slice(s.indexOf("\n") + 1) : s;
  } catch { return ""; }
}
/** The folders named by `cd` in a shell command, resolved against the folder the command ran in. */
function cdTargets(command: string, cwd: string, home: string): string[] {
  const out: string[] = [];
  for (const m of command.matchAll(/(?:^|[;&|(]\s*|&&\s*)cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|)]+))/g)) {
    const t = (m[1] ?? m[2] ?? m[3] ?? "").replace(/^~(?=\/|$)/, home);
    if (t && t !== "-") out.push(isAbsolute(t) ? t : resolve(cwd, t));
  }
  return out;
}

/** Folders to look a path up in, newest first: transcript cwds and cd targets, then `project`, then `home`. Only folders that exist. */
export function workFolders(transcript: string | null, project: string | null, home: string = homedir()): string[] {
  const seen: string[] = [];
  if (transcript) {
    for (const line of tail(transcript).split("\n")) {
      if (!line.includes("cwd")) continue;
      let j: { cwd?: unknown; message?: { content?: unknown } };
      try { j = JSON.parse(line); } catch { continue; }
      const cwd = typeof j.cwd === "string" && isAbsolute(j.cwd) ? j.cwd : null;
      if (cwd) seen.push(cwd);
      const content = Array.isArray(j.message?.content) ? (j.message!.content as { type?: string; name?: string; input?: { command?: unknown } }[]) : [];
      for (const b of content) if (b.type === "tool_use" && b.name === "Bash" && typeof b.input?.command === "string") seen.push(...cdTargets(b.input.command, cwd ?? home, home));
    }
  }
  const order = [...seen.reverse(), ...(project ? [project] : []), home];
  return [...new Set(order.map((p) => resolve(p)))].filter((p) => p !== "/" && isDir(p)).slice(0, MAX_FOLDERS + 2);
}

/** The first folder that holds `path` (read as chatFiles.readChatFile reads it), with what it read; null when none does. */
export function resolveChatFile(folders: string[], path: string, lines?: string): { base: string; file: FileRead; full: string } | null {
  for (const base of folders) {
    const file = readChatFile(base, path, lines);
    if (file) return { base, file, full: isAbsolute(path) ? path : join(base, path) };
  }
  return null;
}
