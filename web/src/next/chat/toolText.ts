// What a tool call reads as in the capsule, in a row and in its details (agentnet-mac Sources/Chat/Feed/ToolText.swift
// and Connectors.swift). Pure.
import type { FeedItem } from "../../chatFeed";
import { cliBrand as brandOfCli, labelOf, logoOf } from "../../../../plugin/shared/providers";
import { callOf } from "../../../../src/net/toolName";

/** The server adds the MCP server and tool of a connector call (src/net/feed.ts StepMcp). */
export type ToolItem = FeedItem & { mcp?: { server: string; tool: string } };
export type ToolIcon = "terminal" | "message" | "file-text" | "pen" | "clock" | "search" | "globe" | "users" | "toolbox";

/** A call's name: a verb, what it worked on, and the agent it is about. */
export interface ToolName { verb: string; object: string; agent?: string; /** the verb is a command: mono */ mono?: boolean }
const name = (verb: string, object = "", more: Partial<ToolName> = {}): ToolName => ({ verb, object, ...more });

export function toolIcon(i: ToolItem): ToolIcon {
  if (i.kind === "thinking") return "clock";
  switch (i.tool) {
    case "command": return "terminal";
    case "read": case "image": return "file-text";
    case "edit": return "pen";
    case "search": return "search";
    case "web": case "browser": return "globe";
    case "agent": return "users";
    case "agentnet": return "message";
    default: return "toolbox";
  }
}

const TRAFFIC = /^(Sent to|Message from) ([A-Za-z0-9_-]+)(?::|$)/;
/** The other agent of an agentnet message row. */
export function peer(i: ToolItem): { sent: boolean; agent: string } | null {
  const m = i.tool === "agentnet" ? TRAFFIC.exec(i.title ?? "") : null;
  return m ? { sent: m[1] === "Sent to", agent: m[2]! } : null;
}

export const firstLine = (s: string | undefined): string => (s ?? "").trim().split("\n")[0] ?? "";
/** The last three parts of a path. */
export const shortPath = (p: string): string => p.split("/").filter(Boolean).slice(-3).join("/");

const VERBS = [["Reading ", "Read"], ["Editing ", "Edited"], ["Writing ", "Wrote"]] as const;
const NOW = { "Reading ": "Read", "Editing ": "Edit", "Writing ": "Write" } as const;

/** The row inside the open card: "Shell  bun test", "Read  src/net/feed.ts", "Message  to [agent]". */
export function rowName(i: ToolItem): ToolName {
  if (i.kind === "thinking") return name("Thought", firstLine(i.text));
  const p = peer(i);
  if (p) return name("Message", p.sent ? "to" : "from", { agent: p.agent });
  if (i.mcp) return name(connectorAction(i.mcp.server, i.mcp.tool), connectorName(i.mcp.server));
  const title = i.title ?? "Step";
  if (i.tool === "command") return name("Shell", firstLine(i.inp) || title);
  for (const [lead] of VERBS) {
    if (!title.startsWith(lead) || title.length <= lead.length) continue;
    // a read says where the file is; an edit's title already names it
    const path = i.tool === "read" || i.tool === "image" ? firstLine(i.inp) : "";
    return name(NOW[lead], path ? shortPath(path) : title.slice(lead.length));
  }
  const dot = title.indexOf(" · ");
  if (dot >= 0) return name(title.slice(0, dot), title.slice(dot + 3));
  return name(title, i.tool === "search" || i.tool === "web" ? firstLine(i.inp) : "");
}

/** The capsule: the latest call's own name ("Told [agent]", "bun test", "Edited feed.ts"). */
export function jobName(i: ToolItem): ToolName {
  if (i.kind === "thinking") return name("Thought");
  const p = peer(i);
  if (p) return name(p.sent ? (i.status === "running" ? "Telling" : "Told") : "Message from", "", { agent: p.agent });
  if (i.mcp) return name(connectorAction(i.mcp.server, i.mcp.tool), i.status === "running" ? connectorName(i.mcp.server) : "");
  const title = i.title ?? "Step";
  if (i.tool === "command" && i.status === "running" && firstLine(i.inp)) return name(firstLine(i.inp), "", { mono: true });
  if (i.status !== "running") for (const [lead, past] of VERBS) if (title.startsWith(lead)) return name(`${past} ${title.slice(lead.length)}`);
  return name(title);
}

/** The call a run's capsule stands for: the one running, else the latest step, else the latest thought. */
export function latestCall(items: ToolItem[]): ToolItem | undefined {
  const steps = items.filter((i) => i.kind === "step");
  return [...steps].reverse().find((i) => i.status === "running") ?? steps[steps.length - 1] ?? items[items.length - 1];
}

export interface Counts { ok: number; running: number; failed: number }
/** The split count badge. Thoughts are not calls. */
export function counts(items: ToolItem[]): Counts {
  const s = items.filter((i) => i.kind === "step");
  const running = s.filter((i) => i.status === "running").length, failed = s.filter((i) => i.status === "error").length;
  return { ok: s.length - running - failed, running, failed };
}

/** "exit 1" of a failed shell call, read from its output. */
export function exitCode(i: ToolItem): string | null {
  const m = i.status === "error" && i.tool === "command" ? /^Exit code (\d+)/.exec(i.out ?? "") : null;
  return m ? `exit ${m[1]}` : null;
}
/** The output without its first "Exit code N" line, which the panel's foot already says. */
export function outputOf(i: ToolItem): string {
  const out = i.out ?? "";
  if (!exitCode(i)) return out;
  const n = out.indexOf("\n");
  return n < 0 ? "" : out.slice(n + 1);
}

export function duration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const s = Math.round(ms / 1000);
  return s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}
export const clock = (ts: number): string => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

/** The message number an agentnet row is about. */
export function messageId(i: ToolItem): string | null {
  if (i.msg != null) return `#${i.msg}`;
  for (const s of [i.id, i.out ?? ""]) { const m = /(?:"msg_id":\s*|^an:m:)(\d+)/.exec(s); if (m) return `#${m[1]}`; }
  return null;
}

export type DiffLine = { mark: "same" | "add" | "del"; text: string };
/** The old and new text of one edit as one list: kept lines once, removed and added lines marked. */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = oldText ? oldText.split("\n") : [], b = newText ? newText.split("\n") : [];
  // longest common subsequence; the server clips both texts, so the table stays small
  const w = b.length + 1, t = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push({ mark: "same", text: b[j]! }); i++; j++; }
    else if (i < a.length && (j >= b.length || t[(i + 1) * w + j]! >= t[i * w + j + 1]!)) out.push({ mark: "del", text: a[i++]! });
    else out.push({ mark: "add", text: b[j++]! });
  }
  return out;
}
/** Lines added and removed, or null when the call is no edit or the server clipped its text (the count would be wrong). */
export function diffCount(f: ToolItem["file"]): { add: number; del: number } | null {
  const edits = f?.edits;
  if (!edits?.length || edits.some((e) => e.old.endsWith("…") || e.new.endsWith("…"))) return null;
  const lines = edits.flatMap((e) => diffLines(e.old, e.new));
  return { add: lines.filter((l) => l.mark === "add").length, del: lines.filter((l) => l.mark === "del").length };
}

/** The right end of a row: the one figure that says most about the call. */
export function figure(i: ToolItem): string {
  if (i.status === "running") return "";
  if (i.status === "error") return exitCode(i) ?? "failed";
  const id = peer(i) ? messageId(i) : null;
  if (id) return id;
  const d = diffCount(i.file);
  if (d) return `+${d.add} −${d.del}`;
  if (i.tool === "agentnet") return clock(i.ts);
  return i.ms != null ? duration(i.ms) : "";
}

/** The file a row can open: the one it wrote, or the one it read. */
export function filePath(i: ToolItem): string | null {
  if (i.file?.path) return i.file.path;
  if (i.tool !== "read" && i.tool !== "image") return null;
  const p = firstLine(i.inp);
  return p.startsWith("/") ? p : null;
}

// ---------- connectors ----------
function words(s: string, all: boolean): string {
  let parts = s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[_\- ]+/).filter(Boolean);
  if (!all) parts = parts.map((p) => p.toLowerCase());
  return parts.map((p, i) => (all || i === 0 ? p[0]!.toUpperCase() + p.slice(1) : p)).join(" ") || s;
}
/** A server's display name: the provider registry's label for exactly that name, else its words. */
export const connectorName = (server: string): string => labelOf(server) ?? words(server, true);
/** The call in plain words: "create_issue" and "createIssue" read "Create issue". */
export function connectorAction(server: string, tool: string): string {
  const t = tool.toLowerCase().startsWith(server.toLowerCase() + "_") ? tool.slice(server.length + 1) : tool;
  return words(t, false);
}
/** One key for a server's name however it is spelled. */
export function connectorKey(server: string): string {
  let s = server.toLowerCase().replace(/^claude[._ ]ai[ _]/, "").replace(/^plugin[:_][^:_]+[:_]/, "").replace(/[^a-z0-9]/g, "");
  for (const tail of ["mcpserver", "server", "mcp"]) if (s.endsWith(tail) && s.length > tail.length) { s = s.slice(0, -tail.length); break; }
  return s;
}
/** The logo a server shows: its key, or the provider whose `aliases` hold it. */
export const logoKey = (server: string): string => logoOf(connectorKey(server));

/** Words that run the command after them. */
const SKIP = new Set(["sudo", "env", "npx", "bunx", "time", "nice", "exec", "timeout", "nohup", "command", "xargs", "if", "then", "elif", "else", "while", "until", "do", "!", "{"]);
/** Shell plumbing: it moves, prints or waits, so it says nothing about what the script is. */
const PLUMBING = new Set(["cd", "pushd", "popd", "pwd", "echo", "printf", "date", "set", "unset", "export", "local", "source", ".", "true", "false", ":", "test", "[", "[[", "read", "sleep", "wait", "trap", "shift", "exit", "return", "for", "case", "done", "fi", "esac", "}"]);
/** The commands of a script as the shell runs them: cut at newlines and `;|&()`, without comments and here-document
 *  bodies, each quoted string reduced to one quote mark. A CLI's name inside text is not a call to it. A command that a
 *  pipe feeds starts with `|`; `$(...)` is an argument of its command, and what it runs is listed too. */
export function commands(script: string): string[] {
  const s = script, out: string[] = [], ends: string[] = [];
  let part = "", i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (c === "'" || c === '"') {
      const shell = /(^|[ /])(ba|z)?sh +(-[a-z]+ +)*-[a-z]*c +$/.test(part);
      part += '"';
      const from = ++i;
      while (i < s.length && s[i] !== c) {
        // `"$(cat <<EOF` … : the body may hold quotes that do not end this string
        const doc = c === '"' && s[i] === "$" ? /^\$\([^"'\n]*<<-?[ \t]*['"\\]?([A-Za-z_]\w*)/.exec(s.slice(i, i + 200)) : null;
        const end = doc ? new RegExp(`\n\t*${doc[1]}(?=\n|$)`).exec(s.slice(i)) : null;
        if (doc) i = end ? i + end.index + end[0].length : s.length; // a clipped script: the body runs to the end
        else i += c === '"' && s[i] === "\\" ? 2 : 1;
      }
      if (shell) out.push(...commands(s.slice(from, i))); // `bash -c "..."` runs its string
      i++;
    } else if (c === "\\") { part += s[i + 1] === "\n" ? " " : "_"; i += 2; }
    else if (c === "$" && s[i + 1] === "(") {
      let depth = 0, j = i + 1;
      for (; j < s.length; j++) { if (s[j] === "(") depth++; else if (s[j] === ")" && !--depth) break; }
      out.push(...commands(s.slice(i + 2, j))); part += "_"; i = j + 1;
    } else if (c === "&" && (s[i - 1] === ">" || s[i + 1] === ">")) { part += c; i++; } // a redirect: 2>&1
    else if (c === "#" && (i === 0 || " \t\n;|&(".includes(s[i - 1]!))) { while (i < s.length && s[i] !== "\n") i++; }
    else if (c === "<" && s[i + 1] === "<") {
      if (s[i + 2] === "<") { i += 3; continue; } // a here-string
      const m = /^<<[- \t'"\\]*([A-Za-z_]\w*)?['"]?/.exec(s.slice(i))!;
      if (m[1]) ends.push(m[1]);
      i += m[0].length;
    } else if ("\n;|&()".includes(c)) {
      // a line that ends in a pipe goes on
      if (c !== "\n" || part.trim() !== "|") { out.push(part); part = c === "|" && s[i - 1] !== "|" && s[i + 1] !== "|" ? "|" : ""; }
      i++;
      if (c !== "\n") continue;
      while (ends.length && i < s.length) { // the bodies of the here-documents this line opened
        let e = s.indexOf("\n", i); if (e < 0) e = s.length;
        if (s.slice(i, e).replace(/^\t+/, "") === ends[0]) ends.shift();
        i = e + 1;
      }
    } else { part += c; i++; }
  }
  return [...out, part];
}
/** The words of one part of a script (commands()) from the command it runs on, or null when the part is shell plumbing,
 *  a redirect or a filter a pipe feeds. */
export function leadCommand(part: string): string[] | null {
  if (part.startsWith("|")) return null;
  const w = part.split(/\s+/).filter(Boolean);
  const at = w.findIndex((x) => !(x.includes("=") && !x.startsWith("-") || SKIP.has(x) || x.startsWith("-") || /^\d+[smhd]?$/.test(x)));
  return at < 0 || /^\d*[<>]/.test(w[at]!) || PLUMBING.has(w[at]!) ? null : w.slice(at);
}
/** A shell step's brand: only when the script is that product. Every command in it is the one CLI, apart from shell
 *  plumbing and from what filters a pipe; anything else keeps the terminal icon (null). */
export function cliBrand(i: ToolItem): string | null {
  if (i.tool !== "command" || !i.inp) return null;
  let found: string | null = null;
  for (const part of commands(i.inp)) {
    const fed = part.startsWith("|");
    const w = (fed ? part.slice(1) : part).split(/\s+/).filter(Boolean);
    const cmd = w.find((x) => !(x.includes("=") || SKIP.has(x) || x.startsWith("-") || /^\d+[smhd]?$/.test(x)));
    if (!cmd || /^\d*[<>]/.test(cmd) || PLUMBING.has(cmd)) continue;
    if (/(^|\/)(ba|z)?sh$/.test(cmd) && w.some((x) => /^-[a-z]*c$/.test(x))) continue; // the string it runs is listed itself
    const brand = brandOfCli(cmd.slice(cmd.lastIndexOf("/") + 1));
    if (!brand) { if (fed) continue; return null; }
    if (found && found !== brand) return null;
    found = brand;
  }
  return found;
}
/** The connector a call goes through, as a server name for its mark. */
export const connectorOf = (i: ToolItem): string | null => i.mcp?.server ?? cliBrand(i);
/** A run's connectors, each once, in the order first used; three at most. */
export function runConnectors(items: ToolItem[]): string[] {
  return [...new Set(items.flatMap((i) => (i.mcp ? [i.mcp.server] : [])))].slice(0, 3);
}

/** A row opens when it has something to show. A thought with no text (a transcript written with thinking off) has nothing: it is no button. */
export const hasDetails = (i: ToolItem): boolean => !!(i.inp || i.out || i.text || i.file);

// ---------- a permission prompt's tool ----------
/** What a permission prompt says about its call (src/net/permits.ts Permit). */
export interface PermitCall { tool: string; title: string; detail: string; reason?: string }
/** The tool a prompt asks about. A prompt read from the terminal has no tool name of its own: the dialog's reason names an
 *  MCP tool, and a Bash dialog says so in its title. "" when nothing names it. */
export function permitTool(p: PermitCall): string {
  if (p.tool !== "terminal") return p.tool;
  const named = /\buse (mcp__[\w.:-]+?__[\w-]+)(?=[,.\s]|$)/.exec(p.reason ?? "");
  return named?.[1] ?? (/^Bash command\b/i.test(p.title) ? "Bash" : "");
}
/** The call a prompt asks about, as the feed's row of that same call would hold it: the same reading of the tool's name
 *  (callOf), so the card and the row can never name one call two ways. */
export function permitCall(p: PermitCall): ToolItem {
  const name = permitTool(p), first = firstLine(p.detail);
  const input: Record<string, unknown> = name === "Bash" ? { command: p.detail } : name === "Edit" || name === "Write" || name === "MultiEdit" ? { file_path: first } : {};
  const c = callOf(name, input);
  return { id: "permit", ts: 0, kind: "step", status: "running", ...c, ...(name === "Bash" || c.mcp ? { inp: p.detail } : {}) };
}
/** A short form of what the call was given, as the row would show it: a command's first line, an MCP call's fields. "" when there is none. */
export function permitSummary(i: ToolItem): string {
  if (i.tool === "command") return firstLine(i.inp);
  if (!i.mcp) return "";
  const fields: string[] = [];
  for (const l of (i.inp ?? "").split("\n")) {
    if (/^About the /i.test(l)) break; // the pane's dialog goes on with the tool's own description
    const m = /^([\w.-]+): ?(.*)$/.exec(l.trim());
    if (m && !/\(MCP\)/.test(l)) fields.push(`${m[1]}: ${m[2]}`);
  }
  return fields.join(" · ");
}
