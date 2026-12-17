// The live terminal feed of one agent, read from Claude Code's own transcript (~/.claude/projects/<slug of cwd>/<session>.jsonl),
// and the owner's typed prompts. Ported (not imported) from server-dash modules/bots/transcript.ts + dashsent.ts + botRoutes.ts.
// The parser follows the file by byte offset and hands out only the items that changed. Reads only; every text is redacted.
import { StringDecoder } from "node:string_decoder";
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { autoKind } from "../core/autoPrompts";
import { join } from "node:path";
import { redactText as redactSecrets } from "./bgsum";
import { blockKind } from "./blockKind";
import type { Card } from "../../plugin/shared/links";
import { providersAt } from "../../plugin/shared/providers";
import { pictureLink } from "../../plugin/shared/pictures";
import { pictures, type ToolPictures } from "./toolImages";
import { denyOf, hookRecord, nameOf, stopSummary, usualOf, type HookBlock, type HookRow } from "../runtime/hookRuns";
import { spanRunsOf } from "../runtime/hookSpans";
import { callOf, mcpOf, stepTitle, toolKind, type StepMcp, type ToolKind } from "./toolName";
export { mcpOf, stepTitle, toolKind, type StepMcp, type ToolKind };

// The secret filter also takes a long path or URL for a token (its last rule matches 28+ mixed characters, "/" included), which
// broke every image a reply pointed at. A path or http(s) URL that ends in an image name and holds no login ("@") and no query
// ("?") is put back as written; everything else stays filtered.
const IMG_REF = /(?:https?:\/\/|\/)[^\s"'`<>()\[\]@?]+\.(?:png|jpe?g|gif|webp)\b/gi;
// The same rule ate pull request links ("https://github.com/acme/App-iOS/pull/12" became "https://github.•••", which the chat
// then linked as a punycode host). An http(s) URL with no login is filtered one path segment and one query value at a time,
// so a token that is a whole segment or value is still caught, but a path is never read as one long token.
// A GitHub address is often written without "https://", and was eaten the same way.
const URL_REF = /(?:https?:\/\/|(?<![\w./@-])(?:www\.)?github\.com\/)[^\s"'`<>()\[\]]+/gi;
// Any other absolute file path (a video, a pdf, a log) is filtered one segment at a time, as a URL is: a token that is a whole segment is
// still caught, but a long path is never read as one token ("/Users/me/out/v3/draft5.mp4" became "/•••.mp4", a chip with no file name).
const FILE_REF = /(?<![\w./:@~-])\/(?:[^\s"'`<>()\[\]@?:\/]+\/)+[^\s"'`<>()\[\]@?:\/]+\.[A-Za-z0-9]{1,8}\b/g;
// A folder path has no extension to end on. It is kept the same way, but only when it starts at "~" or a system root: a base64
// secret can hold "/" and start with one, and must not be cut into short parts that each pass the filter.
const ROOTED_REF = /(?<![\w./:@~-])(?:~|\/(?:Users|home|private|tmp|var|opt|Volumes))(?:\/[^\s"'`<>()\[\]@?:\/\u0000]+)+\/?/g;
// A relative folder is kept only when it is a whole code span that ends in "/" (what the chat draws as a folder chip).
const SPAN_DIR_REF = /(?<=`)(?:[^\s"'`<>()\[\]@?:\/\u0000+=]+\/)+(?=`)/g;
const filterPath = (p: string) => p.split("/").map((seg) => redactSecrets(seg)).join("/");
// Some ids the filter takes for secrets are the address itself (a GitHub commit id, the page id that ends a Notion
// address). The provider registry says which; they are kept only in exactly that place.
function filterUrl(url: string): string {
  const auth = url.replace(/^https?:\/\//i, "").split(/[/?#]/, 1)[0]!;
  if (auth.includes("@")) return redactSecrets(url);
  const [base, query] = [url.split("?", 1)[0]!, url.includes("?") ? url.slice(url.indexOf("?") + 1) : null];
  const path = base.replace(/^((?:https?:\/\/)?[^/]+)(.*)$/i, (_, host: string, rest: string) => {
    const owners = providersAt(host.replace(/^https?:\/\//i, "").replace(/^www\./i, "").toLowerCase());
    const parts = rest.split("/");
    return host + parts.map((seg, i) => {
      for (const p of owners) { const id = p.keepId?.(seg, parts[i - 1] ?? ""); if (id) return redactSecrets(id[0]) + id[1] + id[2]; }
      return redactSecrets(seg);
    }).join("/");
  });
  if (query === null) return path;
  // the query and the fragment are filtered apart: a hidden value must not take the rest of the address with it
  const [asked, ...rest] = query.split("#"), filter = (q: string) => q.split("&").map((kv) => redactSecrets(kv)).join("&");
  return `${path}?${filter(asked!)}${rest.length ? `#${filter(rest.join("#"))}` : ""}`;
}
export function redactText(text: string): string {
  const kept: string[] = [];
  const keep = (m: string) => { kept.push(m); return `\u0000${kept.length - 1}\u0000`; };
  const out = redactSecrets(text.replace(IMG_REF, keep).replace(URL_REF, (m) => keep(filterUrl(m))).replace(ROOTED_REF, (m) => keep(filterPath(m))).replace(FILE_REF, (m) => keep(filterPath(m))).replace(SPAN_DIR_REF, (m) => keep(filterPath(m))));
  return kept.length ? out.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)] ?? "") : out;
}
const IMG_FILE = /\.(png|jpe?g|gif|webp)$/i;
import { withoutChatOrigin } from "./chatOrigin";

export interface FeedItem {
  id: string; ts: number;
  /** owner = typed by the owner (terminal or the page), assistant = the agent's text (also a narration block), thinking = one thinking block (text only when the transcript kept it), step = one tool call, delivery = an agentnet message was handed over, event = compaction / interrupt, hookblock = a hook said no */
  kind: "owner" | "assistant" | "thinking" | "step" | "delivery" | "event" | "hookblock";
  /** the finished hooks of a step (hookRuns.ts) */ hooks?: HookRow[]; /** kind hookblock: who said no, and why */ block?: HookBlock;
  /** an owner message that came in through a channel plugin (Telegram), not the terminal or the page: its name */ via?: string;
  /** the text is a server summary of the agent's words, not the words */ summarized?: boolean;
  /** an event line: the automatic prompt behind it, folded (autoPrompts.ts) */ body?: string; /** kind delivery: it came in while a turn ran, so it did not start one */ mid?: boolean;
  text?: string; nonce?: string; /** the page sent it and the transcript has not shown it yet */ sending?: boolean; /** Claude Code dropped it before the agent read it */ failed?: boolean; /** why, in plain words */ error?: string; /** held by the service until the agent's turn ends: the queue above the composer */ held?: boolean;
  title?: string; status?: "running" | "ok" | "error"; ms?: number; out?: string; /** a short form of what the call was given (the command, the old and new text, the pattern), for the page's In box */ inp?: string; /** what kind of tool a step ran */ tool?: ToolKind; /** the picture of a step: the image file it read, or the kept copy of one its result returned (toolImages.ts); chatImages.ts serves both */ img?: string; /** agentnet message id of a delivery */ msg?: number;
  /** a step through an MCP connector: the chat shows the connector's tile and name (agentnet's own tools are not one) */
  mcp?: StepMcp;
  /** a step that wrote a file (Write, Edit, MultiEdit, NotebookEdit): the path and what went in, for the page's step panel */ file?: StepFile;
  /** what an MCP server says about the links in `text`, by address (linkCards.ts) */ links?: Record<string, Card>;
}
/** What a writing call put in a file: the whole `content` of a Write, or the old and new text of each edit. Both clipped, both redacted. */
export interface StepFile { path: string; content?: string; edits?: { old: string; new: string }[] }

export const FEED_MAX = 200, TEXT_MAX = 20_000, OUT_MAX = 2_000, TAIL_BYTES = 2_000_000;
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);
/** A call that watches CI says how it ended in its last lines: it keeps its end, and more of it. */
export const WATCH_OUT_MAX = 8_000;
const WATCHES = /\bgh\s+(?:pr\s+checks\b[^\n;|&]*\s--watch|run\s+watch)\b/;
export function outText(inp: string | undefined, out: string): string {
  if (!WATCHES.test(inp ?? "")) return clip(out, OUT_MAX);
  if (out.length <= WATCH_OUT_MAX) return out;
  const exit = /^Exit code \d+\n/.exec(out)?.[0] ?? "";
  return `${exit}…\n${out.slice(-WATCH_OUT_MAX)}`;
}
export const IN_MAX = 1_500;
/** What the call was given, short: the command, the old and new text of an edit, the pattern of a search, the path of a read. "" when it had nothing worth showing. */
export function inputText(name: string, input: Record<string, unknown>): string {
  const str = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : "");
  const half = Math.floor(IN_MAX / 2);
  let t = "";
  if (name === "Bash") t = str("command");
  else if (name === "Edit" || name === "MultiEdit") t = [str("old_string") && `old ${clip(str("old_string"), half)}`, str("new_string") && `new ${clip(str("new_string"), half)}`].filter(Boolean).join("\n");
  else if (name === "Write") t = `${str("file_path")}\n${clip(str("content"), half)}`.trim();
  else if (name === "Read") t = str("file_path");
  else if (name === "Grep" || name === "Glob") t = [str("pattern"), str("path") && `in ${str("path")}`].filter(Boolean).join(" ");
  else if (name === "WebFetch" || name === "WebSearch") t = str("url") || str("query");
  else if (Object.keys(input).length) { try { t = JSON.stringify(input, null, 1); } catch { t = ""; } }
  return clip(t.trim(), IN_MAX);
}
/** Room for a written file in the step panel: a Write's content up to WRITE_MAX, an edit's old and new text up to EDIT_MAX in all. */
export const WRITE_MAX = 6_000, EDIT_MAX = 4_000;
export function stepFile(name: string, input: Record<string, unknown>): StepFile | null {
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const path = str(input.file_path) || str(input.notebook_path);
  if (!path) return null;
  if (name === "Write") return { path, content: redactText(clip(str(input.content), WRITE_MAX)) };
  const raw = name === "Edit" ? [{ old: str(input.old_string), new: str(input.new_string) }]
    : name === "MultiEdit" && Array.isArray(input.edits) ? (input.edits as Record<string, unknown>[]).map((e) => ({ old: str(e?.old_string), new: str(e?.new_string) }))
    : name === "NotebookEdit" ? [{ old: "", new: str(input.new_source) }] : null;
  if (!raw) return null;
  let room = EDIT_MAX;
  const edits: { old: string; new: string }[] = [];
  for (const e of raw) {
    if (room <= 0) break;
    const o = clip(e.old, room); room -= o.length;
    const n = clip(e.new, Math.max(0, room)); room -= n.length;
    edits.push({ old: redactText(o), new: redactText(n) });
  }
  return { path, edits };
}
const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");
const INTERRUPT_RE = /^\s*\[Request interrupted/;
const tag = (s: string, t: string) => s.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))?.[1]?.trim() ?? null;

/** Claude Code stores a long paste as `<pasted_content id="x">\n…\n</pasted_content id="x">`: the text inside is what was typed. */
const unpaste = (s: string) => withoutChatOrigin(s).replace(/<pasted_content id="([^"]*)">\n?([\s\S]*?)\n?<\/pasted_content id="\1">/g, "$2");

// ---------- DashSent: a prompt typed on the page, claimed by the transcript line it becomes ----------
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const TTL = 30 * 60_000, SKEW = 5_000, CLAIMED_MAX = 2_000;
export class Sent {
  private list = new Map<string, { text: string; nonce: string | null; at: number; failed?: boolean; why?: string }[]>();
  add(agent: string, text: string, nonce: string | null, now = Date.now()) {
    const l = (this.list.get(agent) ?? []).filter((e) => now - e.at < TTL);
    l.push({ text, nonce, at: now }); this.list.set(agent, l.slice(-50)); // as typed: the page splits picture lines out of it
  }
  /** Transcript lines that already claimed a send (agent + line id -> nonce): every later reader of the same line (a reconnected
   *  stream, a second device, the history route) gets the same nonce, so the page never shows the send and the line as two bubbles. */
  private claimed = new Map<string, string | null>();
  /** The oldest unclaimed send with this text made before the line was written. With the line's id, a line claims once and
   *  then answers the same nonce to every parser that reads it again. */
  claim(agent: string, text: string, ts: number, id?: string): { nonce: string | null } | null {
    const k = id ? `${agent}\n${id}` : "";
    if (k && this.claimed.has(k)) return { nonce: this.claimed.get(k)! };
    const l = this.list.get(agent); if (!l) return null;
    const t = norm(text), i = l.findIndex((e) => norm(e.text) === t && ts + SKEW >= e.at && ts - e.at < TTL);
    if (i < 0) return null;
    const nonce = l.splice(i, 1)[0]!.nonce;
    if (nonce) { this.got.add(`${agent}\n${nonce}`); if (this.got.size > CLAIMED_MAX) this.got.delete(this.got.values().next().value!); }
    if (k) { this.claimed.set(k, nonce); if (this.claimed.size > CLAIMED_MAX) this.claimed.delete(this.claimed.keys().next().value!); }
    return { nonce };
  }
  /** The nonce a line already claimed, without claiming anything (the history route reads lines the stream owns). */
  seen(agent: string, id: string): { nonce: string | null } | null { const k = `${agent}\n${id}`; return this.claimed.has(k) ? { nonce: this.claimed.get(k)! } : null; }
  /** Has a transcript line claimed this nonce (the agent has the send)? */
  had(agent: string, nonce: string) { return this.got.has(`${agent}\n${nonce}`); }
  private got = new Set<string>(); // agent + nonce of every claimed send
  /** Claude Code dropped this send before the agent read it: the page shows a retry. */
  fail(agent: string, nonce: string, why?: string) { const e = this.list.get(agent)?.find((x) => x.nonce === nonce); if (e) { e.failed = true; if (why) e.why = why; } }
  /** A retry of the same nonce replaces the failed entry. */
  drop(agent: string, nonce: string | null) { const l = this.list.get(agent); if (l && nonce) this.list.set(agent, l.filter((e) => e.nonce !== nonce)); }
  /** Sends not yet claimed: the page shows them as "sending". */
  pending(agent: string, now = Date.now()) { return (this.list.get(agent) ?? []).filter((e) => now - e.at < TTL); }
}
export const sent = new Sent();

// ---------- one tool call in plain words ----------
const contentText = (c: unknown): string => typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b && (b as { type?: string }).type === "text" ? String((b as { text?: unknown }).text ?? "") : "")).join("\n") : "";

/** Bytes parsed between two turns of the service loop (updateYielding). */
const CHUNK = 1_000_000;

export class FeedParser {
  items: FeedItem[] = [];
  private index = new Map<string, number>();
  private offset = 0; private rest = ""; private skipPartial = false; private seq = 0;
  private utf8 = new StringDecoder("utf8"); // a chunk can end inside a letter
  private rev = new Map<string, number>();
  private stepAt = new Map<string, number>();
  private toolName = new Map<string, string>();
  constructor(public path: string, private agent: string, private claim: (agent: string, text: string, ts: number, id?: string) => { nonce: string | null } | null = (a, t, ts, id) => sent.claim(a, t, ts, id), tail = TAIL_BYTES, private max = FEED_MAX, private pics: ToolPictures = pictures()) {
    if (tail > 0) { try { const size = statSync(path).size; if (size > tail) { this.offset = size - tail; this.skipPartial = true; } } catch { /* missing: from 0 */ } }
    this.start = this.offset;
  }
  /** The byte the parser started reading at: 0 = it holds the whole transcript. */
  start = 0;
  get cursor() { return this.seq; }
  /** The hook spans the plugin timed (hookSpans.ts) become rows of their tool call. A span can end before the transcript has the
   *  call, so a run with no step yet is tried again at the next update. */
  private spanRev = -1; private spanWaits = false; private spanDone = new Set<string>();
  private syncSpans() {
    const { calls, rev } = spanRunsOf(this.agent);
    if (rev === this.spanRev && !this.spanWaits) return;
    this.spanRev = rev; this.spanWaits = false;
    for (const [use, runs] of calls) for (const run of runs) {
      if (this.spanDone.has(run.id)) continue;
      const step = this.get(use);
      if (step?.kind !== "step") { this.spanWaits = true; continue; }
      this.spanDone.add(run.id);
      for (const name of run.names) {
        // the transcript names a hook that printed something (or said no): that row stands, not a second one
        if ((this.get(use)?.hooks ?? []).some((h) => h.event === run.event && h.name === name)) continue;
        this.addHook(use, { id: `${run.id}:${name}`, event: run.event, name, state: "ok", ms: run.ms }, step.ts);
      }
    }
  }
  /** Read what was appended since last time. */
  update() { this.read(); this.syncSpans(); }
  /** The same, one chunk for each turn of the loop: a long read never holds the service. */
  async updateYielding() {
    while (this.read(CHUNK)) await new Promise<void>((res) => setImmediate(res));
    this.syncSpans();
  }
  /** Parse up to `most` appended bytes; true when more is left. */
  private read(most = Infinity): boolean {
    let size = 0; try { size = statSync(this.path).size; } catch { return false; }
    if (size < this.offset) { this.offset = 0; this.rest = ""; this.utf8 = new StringDecoder("utf8"); this.skipPartial = false; this.items = []; this.index.clear(); this.spanDone.clear(); }
    if (size === this.offset) return false;
    const fd = openSync(this.path, "r"), buf = Buffer.alloc(Math.min(size - this.offset, most));
    try { readSync(fd, buf, 0, buf.length, this.offset); } finally { closeSync(fd); }
    this.offset += buf.length;
    const piece = this.utf8.write(buf);
    if (!piece.includes("\n")) { this.rest += piece; return this.offset < size; } // a line longer than a chunk: split once, at its end
    const lines = (this.rest + piece).split("\n");
    this.rest = lines.pop() ?? "";
    if (this.skipPartial) { lines.shift(); this.skipPartial = false; }
    for (const l of lines) if (l.trim()) this.line(l);
    if (this.items.length > this.max * 2) { this.items = this.items.slice(-this.max); this.index = new Map(this.items.map((it, i) => [it.id, i])); }
    return this.offset < size;
  }
  /** Ids changed after `cursor`, for one reader (each SSE client keeps its own cursor). */
  changedSince(cursor: number): { items: FeedItem[]; cursor: number } {
    const ids = [...this.rev].filter(([, n]) => n > cursor).sort((a, b) => a[1] - b[1]).map(([id]) => id);
    return { items: ids.map((id) => this.get(id)).filter((x): x is FeedItem => !!x), cursor: this.seq };
  }
  recent(n = FEED_MAX) { return this.items.slice(-n); }
  get(id: string) { const i = this.index.get(id); return i === undefined ? undefined : this.items[i]; }
  /** A runtime whose transcript is not Claude Code's names its own line parser (Runtime.parseTranscript): the feed shows the items it
   *  gives, merged by id (a tool output closes the step of its call). None: the Claude Code lines below. */
  private own: ((line: string) => { history?: { id: string }; more?: { id: string }[] } | null) | null = null;
  reading(rt: { parseTranscript?: (line: string) => { history?: { id: string }; more?: { id: string }[] } | null }): this {
    this.own = rt.parseTranscript ? (l) => rt.parseTranscript!(l) : null;
    return this;
  }
  private ownLine(l: string) {
    const r = this.own!(l);
    for (const it of [r?.history, ...(r?.more ?? [])]) {
      if (!it) continue;
      const o = it as FeedItem;
      if (o.kind === "owner" && typeof o.text === "string") { this.userText(o.text, o.id, o.ts); continue; } // as a Claude line: no chat mark, the send claimed, agentnet's own prompts a note
      this.put({ ...this.get(it.id), ...it } as FeedItem);
    }
  }

  private put(it: FeedItem) {
    const i = this.index.get(it.id);
    if (i === undefined) { this.index.set(it.id, this.items.length); this.items.push(it); } else this.items[i] = it;
    this.rev.set(it.id, ++this.seq);
  }

  private line(l: string) {
    if (this.own) { this.ownLine(l); return; }
    let o: Record<string, any>; try { o = JSON.parse(l); } catch { return; }
    if (o.isSidechain) return;
    const ts = Date.parse(String(o.timestamp ?? "")) || 0, type = String(o.type), uuid = String(o.uuid ?? `${ts}-${this.items.length}`);
    if (type === "system" && o.subtype === "compact_boundary") { this.put({ id: uuid, kind: "event", ts, text: "Compacted" }); return; }
    if (o.isCompactSummary) return;
    if (type === "system" && o.subtype === "stop_hook_summary") { stopSummary(o.hookInfos, uuid); return; }
    if (type === "attachment") { // a prompt that arrived mid-turn
      const a = o.attachment ?? {};
      if (a.type === "queued_command" && typeof a.prompt === "string") this.userText(a.prompt, uuid, ts, o.origin, true);
      // a channel message that joined a running turn as a plugin's row (17 Dec 2026, before prompt.submit wait:false): the owner's words all the same
      else if (a.type === "plugin_note" && a.plugin === "agentnet" && Array.isArray(a.content)) { for (const t of a.content as unknown[]) { const ch = typeof t === "string" ? channelMessage(t) : null; if (ch) this.put({ id: uuid, kind: "owner", ts, via: ch.via, text: redactText(clip(ch.text, TEXT_MAX)) }); } }
      else this.hook(a, uuid, ts);
      return;
    }
    if (type !== "user" && type !== "assistant") return;
    const content = o.message?.content;
    if (type === "assistant") { this.assistant(content, uuid, ts); return; }
    // other meta lines are Claude Code's own context; a channel message (Telegram) that finds the agent idle is meta too
    if (o.isMeta && o.origin?.kind !== "channel") { if (this.isInterrupt(content)) this.interrupt(uuid, ts); return; }
    if (Array.isArray(content)) {
      let text = "", n = 0;
      for (const b of content as Record<string, any>[]) {
        if (b.type === "tool_result") this.result(b, ts);
        else if (b.type === "text") { const t = String(b.text ?? ""); if (INTERRUPT_RE.test(t)) this.interrupt(`${uuid}:i${n++}`, ts); else text += t; }
      }
      if (text.trim()) this.userText(text, uuid, ts, o.origin);
    } else if (typeof content === "string") this.userText(content, uuid, ts, o.origin);
  }

  private isInterrupt(c: unknown) { return typeof c === "string" ? INTERRUPT_RE.test(c) : Array.isArray(c) && c.some((b) => b && b.type === "text" && INTERRUPT_RE.test(String(b.text ?? ""))); }
  private interrupt(id: string, ts: number) {
    for (const it of this.items) if (it.kind === "step" && it.status === "running") this.put({ ...it, status: "error", out: "Interrupted" });
    this.put({ id, kind: "event", ts, text: "Interrupted" });
  }

  private assistant(content: unknown, uuid: string, ts: number) {
    if (!Array.isArray(content)) return;
    (content as Record<string, any>[]).forEach((b, k) => {
      if (b.type === "text") {
        const text = String(b.text ?? "").trim();
        if (text && text !== "No response requested.") this.put({ id: `${uuid}:${k}`, kind: "assistant", ts, text: redactText(clip(text, TEXT_MAX)) });
      } else if (b.type === "thinking") { // newer transcripts keep only a signature: the row then says the agent thought, with no text
        const text = String(b.thinking ?? "").trim();
        // a narration block is the agent's prose, summarized by the server: it reads as reply text (blockKind.ts)
        const narration = !!text && blockKind(b.signature) === "narration";
        this.put({ id: `${uuid}:${k}`, kind: narration ? "assistant" : "thinking", ts, ...(text ? { text: redactText(clip(text, TEXT_MAX)) } : {}), ...(narration ? { summarized: true } : {}) });
      } else if (b.type === "tool_use") {
        const id = String(b.id);
        const file = b.name === "Read" && typeof b.input?.file_path === "string" && IMG_FILE.test(b.input.file_path) ? (b.input.file_path as string) : null;
        const input = (b.input ?? {}) as Record<string, unknown>;
        const inp = inputText(String(b.name), input), wrote = stepFile(String(b.name), input);
        const call = callOf(String(b.name), input);
        this.put({ id, kind: "step", ts, ...(call.mcp ? { mcp: call.mcp } : {}), title: redactText(call.title), status: "running", tool: call.tool, ...(inp ? { inp: redactText(inp) } : {}), ...(file ? { img: file } : {}), ...(wrote ? { file: wrote } : {}) });
        this.stepAt.set(id, ts); this.toolName.set(id, String(b.name));
      }
    });
  }

  private result(b: Record<string, any>, ts: number) {
    const id = String(b.tool_use_id ?? ""), step = this.get(id);
    if (!step) return;
    const img = b.is_error || step.img ? null : this.picture(step, b.content);
    const no = b.is_error ? denyOf(strip(contentText(b.content))) : null;
    this.put({ ...step, status: b.is_error ? "error" : "ok", ms: Math.max(0, ts - (this.stepAt.get(id) ?? ts)), out: redactText(outText(step.inp, strip(contentText(b.content)).trim())), ...(img ? { img } : {}) });
    if (no) this.addHook(id, { id: `${id}:deny`, event: no.event, name: nameOf(no.command), state: "blocked", command: no.command, said: no.reason, exit: 2 }, ts);
  }

  /** A hook's own line in the transcript: a row of its tool call, and a card when it said no. */
  private hook(a: Record<string, any>, uuid: string, ts: number) {
    const h = hookRecord(a, uuid);
    if (h) this.addHook(h.use, h.row, ts);
  }
  private addHook(use: string, raw: HookRow, ts: number) {
    const row: HookRow = { ...raw, name: redactText(raw.name), ...(raw.command ? { command: redactText(clip(raw.command, IN_MAX)) } : {}), ...(raw.said ? { said: redactText(clip(raw.said, OUT_MAX)) } : {}) };
    if (row.usualMs === undefined) { const u = usualOf(row.name); if (u !== undefined) row.usualMs = u; }
    const step = this.get(use), tool = this.toolName.get(use);
    if (tool) row.tool = tool;
    if (step?.kind === "step") this.put({ ...step, hooks: [...(step.hooks ?? []).filter((x) => x.id !== row.id && !(x.state === "blocked" && row.state === "blocked" && x.event === row.event)), row] });
    if (row.state !== "blocked") return;
    this.put({ id: `hookblock:${use || row.id}:${row.event}`, kind: "hookblock", ts, block: { name: row.name, event: row.event, reason: row.said ?? "", ...(tool ? { tool } : {}) } });
  }

  /** The kept copy of a picture the result returned: an image block, or an MCP answer's picture link. A link that is still
   *  being read sets `img` later, and the step goes out again. */
  private picture(step: FeedItem, content: unknown): string | null {
    const block = Array.isArray(content) ? (content as Record<string, any>[]).find((b) => b?.type === "image") : null;
    const data = block?.source?.data ?? block?.data;
    if (typeof data === "string") return this.pics.keepData(this.agent, step.id, data);
    if (!step.mcp) return null;
    const have = this.pics.kept(this.agent, step.id), link = have ? null : pictureLink(content);
    if (link) void this.pics.keepLink(this.agent, step.id, link, step.mcp.server).then((img) => { const now = img ? this.get(step.id) : undefined; if (now) this.put({ ...now, img: img! }); });
    return have;
  }

  private userText(raw: string, uuid: string, ts: number, origin?: { kind?: string; name?: string; asUser?: boolean }, mid = false) {
    const s = unpaste(raw).trim();
    if (!s || s.startsWith("<system-reminder>") || s.startsWith("<local-command-caveat>") || s.includes("<task-notification>")) return;
    const cmd = tag(s, "command-name");
    if (cmd) {
      const line = `${cmd} ${tag(s, "command-args") ?? ""}`.trim(), mine = this.claim(this.agent, line, ts, uuid); // typed in the chat: this line is the send
      this.put({ id: uuid, kind: "event", ts, text: redactText(`Ran ${line}`), ...(mine?.nonce ? { nonce: mine.nonce } : {}) }); return;
    }
    if (tag(s, "local-command-stdout") !== null) return;
    if (INTERRUPT_RE.test(s)) { this.interrupt(uuid, ts); return; }
    const auto = autoKind(s);
    if (auto) { if (auto.show === "note") this.put({ id: uuid, kind: "event", ts, text: auto.label, ...(auto.body ? { body: redactText(clip(s, TEXT_MAX)) } : {}) }); return; } // agentnet's own prompt: never the owner
    const m = /^The agentnet plugin sent a message:\s*\n#(\d+)/.exec(s);
    const ownerViaPlugin = !m && origin?.kind === "plugin" && origin.name === "agentnet" && origin.asUser === true; // owner chat handed over by the plugin (ownerPlugin.ts)
    if (m || (origin?.kind === "plugin" && origin.name === "agentnet" && !ownerViaPlugin)) {
      if (m) { this.put({ id: uuid, kind: "delivery", ts, msg: Number(m[1]), ...(mid ? { mid: true } : {}) }); return; }
      // the owner's words that joined a running turn (ownerPlugin.ts steer): a channel message, or a text the chat page sent
      const chMid = channelMessage(s); if (chMid) { this.put({ id: uuid, kind: "owner", ts, via: chMid.via, text: redactText(clip(chMid.text, TEXT_MAX)) }); return; }
      const sentMid = this.claim(this.agent, s, ts, uuid); if (sentMid) { this.put({ id: uuid, kind: "owner", ts, text: redactText(clip(s, TEXT_MAX)), ...(sentMid.nonce ? { nonce: sentMid.nonce } : {}) }); return; }
      return; // the boot prompt of a plugin-started turn is not the owner either
    }
    const ch = channelMessage(s);
    if (ch) { this.put({ id: uuid, kind: "owner", ts, via: ch.via, text: redactText(clip(ch.text, TEXT_MAX)) }); return; }
    if (origin?.kind && origin.kind !== "human" && !ownerViaPlugin) return; // hook / other plugin prompts
    const mine = this.claim(this.agent, s, ts, uuid);
    this.put({ id: uuid, kind: "owner", ts, text: redactText(clip(s, TEXT_MAX)), ...(mine?.nonce ? { nonce: mine.nonce } : {}) });
  }
}

export { claudeHome } from "../runtime/claude";

/** A message the owner sent through a channel plugin, as Claude Code hands it over:
 *  `<channel source="plugin:telegram:telegram" ... image_path="/x.jpg">text</channel>`. The text, its picture as an
 *  `[image: path]` line (the chat shows it), and the channel's name; null for anything else. */
export function channelMessage(s: string): { via: string; text: string; image?: string } | null {
  const m = /^<channel source="([^"]*)"([^>]*)>([\s\S]*)<\/channel>$/.exec(s.trim());
  if (!m) return null;
  const src = m[1]!.split(":").pop() || m[1]!, via = src.charAt(0).toUpperCase() + src.slice(1);
  const img = /\bimage_path="([^"]+)"/.exec(m[2]!)?.[1];
  return { via, text: [m[3]!.trim(), img ? `[image: ${img}]` : ""].filter(Boolean).join("\n"), ...(img ? { image: img } : {}) };
}
