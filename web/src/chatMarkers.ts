// The agent's text markers from the canvas (Syntax artboard), as pure HTML builders plus a marked extension that md.ts loads.
//   :ok[..] :warn[..] :bad[..] :info[..]   state chip (max 40 chars)   ==text==   highlighted text; alone on a line: key line
//   :val[..] value   :tag[..] tag   :key[⌘ K] key caps
//   > [!NOTE|OK|WARN|BAD]                  callout card              #8931, step 1.2, job 14, PR #12, `839475a`   reference chips
//   `web/src/a.ts:47`                      file chip once checked    ```ts title=web/src/a.ts:30   code block header with numbers
//   `feat/x`, `main`                       branch chip
// Links the chat knows (a Jira ticket, a GitHub pull request or issue) and bare ticket keys are chatLinks.ts.
// A marker that does not parse stays the text the agent typed. Every string that reaches HTML goes through esc().
import type { MarkedExtension, Tokens, TokenizerAndRendererExtension } from "marked";
import { iconSvg, type ChatIcon } from "./chatIcons";
import { VIDEO_EXT_RE } from "../../src/net/videoType";

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

export type ChipTone = "ok" | "warn" | "bad" | "info" | "skip";
export const CHIP_MAX = 40;

const chip = (cls: string, mark: string, text: string, extra = "") =>
  `<span class="cx-chip ${cls}"${extra}>${mark}<b>${esc(text)}</b></span>`;
export const toneChip = (tone: ChipTone, text: string) => chip("cx-" + tone, "", text);
/** `:val[..]` one value: a number that starts with + or − reads as a rise or a fall. */
function valueChip(text: string) {
  const words = text.split(/\s+/).map((w) => (/^\+\d/.test(w) ? `<span class="cx-u">${esc(w)}</span>` : /^[-−]\d/.test(w) ? `<span class="cx-d">${esc(w)}</span>` : `<span>${esc(w)}</span>`));
  const signed = words.some((w) => w.startsWith("<span class"));
  return `<span class="cx-chip cx-val"><b>${signed ? words.join(" ") : esc(text)}</b></span>`;
}
/** `:key[⌘ K]` keys to press, one cap each. */
const keyCaps = (text: string) => text.split(/\s+/).map((k) => chip("cx-kbd", "", k)).join("");
const REFS = {
  msg: "message-circle", ref: "clipboard-list", step: "circle-dot", job: "clipboard-list", sha: "git-commit-horizontal", pr: "git-pull-request", branch: "git-branch", file: "file-text",
} as const satisfies Record<string, ChatIcon>;
/** `data-ref` and `data-id` name what a chip points at; the chat reads them to make it work (components/chat/useRefChips.ts). */
export const refChip = (kind: keyof typeof REFS, text: string, extra = "") =>
  chip("cx-ref", iconSvg(REFS[kind]), text, (kind === "file" ? "" : ` data-ref="${kind}" data-id="${esc(text.replace(/^(?:PR #|#|step |job )/, ""))}"`) + extra);

const SHA = /^(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,10}$/;
// the Mac app's list (Markers.branch): other slashed words are paths
const BRANCH = /^(?:main|master|(?:feat|feature|fix|chore|refactor|perf|build|ci|release|hotfix|bugfix|agentnet)\/[A-Za-z0-9](?:[\w./-]{0,100}[\w-])?)$/;
const EXTS = "ts|tsx|js|mjs|cjs|jsx|vue|json|md|css|scss|html|py|sh|zsh|yml|yaml|toml|rs|go|sql|txt|lock|png|jpg|jpeg|gif|svg|webp|swift|kt|rb|php|c|h|cpp|java|env|conf|" + VIDEO_EXT_RE;
const EXT_END = new RegExp(`\\.(?:${EXTS})$`, "i");
const PATH = new RegExp(`^(?:[\\w@~.+-]+/)*[\\w@.+-]+\\.(?:${EXTS})(?::\\d+(?:-\\d+)?)?$|^(?:~|\\.{1,2})?(?:/?[\\w@.+-]+/)+[\\w@.+-]*(?::\\d+(?:-\\d+)?)?$`, "i");

/** What a backticked span is: a short sha, a branch, a file path, or plain code (null). */
export function codespanKind(s: string): "sha" | "branch" | "file" | null {
  if (SHA.test(s)) return "sha";
  // a name with a file ending is a file, whatever folder it starts with
  if (BRANCH.test(s) && !EXT_END.test(s)) return "branch";
  if (s.length <= 120 && !/\s/.test(s) && PATH.test(s)) return "file";
  return null;
}
/** A chip shows the base name. `full` is the path the service found it at (a folder's ends in `/`): the hover shows it, so the
 *  folder of a file, and a match in another folder, stay visible. */
export function fileChip(path: string, full?: string) {
  const [, name = path, line = ""] = /([^/]*?)(:\d+(?:-\d+)?)?\/*$/.exec(path) ?? [];
  const dir = !!full?.endsWith("/");
  return `<span class="cx-chip cx-ref" data-path="${esc(path)}"${dir ? ' data-dir=""' : ""}${full ? ` title="${esc(full)}"` : ""}>${iconSvg(dir ? "folder" : REFS.file)}<b>${esc(name || path)}${dir ? "/" : ""}${line ? `<i>${esc(line)}</i>` : ""}</b></span>`;
}
/** A path the page has not checked yet: plain code (canvas Files: "No chip, no card, no error") until checkFileChips finds it. */
export const pathCode = (path: string, label = path) => `<code class="cx-pq" data-pq="${esc(path)}">${esc(label)}</code>`;

// The file check: a path becomes a chip only when the service finds the file (its recent working folders, project, home). One probe per agent and
// path; the answer is kept, so a feed frame that re-renders the text swaps the chip back in at once, with no second request.
const probed = new Map<string, string | null | Promise<string | null>>();
/** Turn every unchecked path code under `root` into a file chip when `find` answers the full path it found. Each element once. */
export function checkFileChips(root: ParentNode, agent: string, find: (path: string) => Promise<string | null>): void {
  for (const el of root.querySelectorAll<HTMLElement>("code.cx-pq[data-pq]:not([data-pc])")) {
    const path = el.dataset.pq!, file = path.replace(/:\d+(?:-\d+)?$/, ""), key = agent + "\n" + file;
    el.dataset.pc = "";
    const swap = (full: string | null) => { if (full && el.isConnected) el.outerHTML = fileChip(path, full); };
    let hit = probed.get(key);
    if (hit === null || typeof hit === "string") { swap(hit); continue; }
    if (!hit) { hit = find(file).catch(() => null).then((full) => (probed.set(key, full), full)); probed.set(key, hit); }
    void hit.then(swap);
  }
}

// ---- inline extensions
const TONES = "ok|warn|bad|info|skip|val|tag|key|mark|ref";
/** `:ref[<id> words]`: a reference the owner made in the Sidekick panel (web/src/works/refer.ts writes it on send). */
const REF_MARK = /^:ref\[([A-Za-z0-9]{12}) ([^\]\n]{1,80})\]/;
const chipExt: TokenizerAndRendererExtension = {
  name: "cxChip", level: "inline",
  start: (s) => s.match(new RegExp(`:(?:${TONES})\\[`))?.index,
  tokenizer(src) {
    if (src.startsWith(":ref[")) { const r = REF_MARK.exec(src); return r && r[2]!.trim() ? { type: "cxChip", raw: r[0], tone: "ref", id: r[1], text: r[2]!.trim() } : undefined; }
    const m = new RegExp(`^:(${TONES})\\[([^\\]\\n]{1,${CHIP_MAX}})\\]`).exec(src);
    if (m && m[2]!.trim()) return { type: "cxChip", raw: m[0], tone: m[1], text: m[2]!.trim() };
  },
  renderer(t) {
    const kind = t.tone as string, text = t.text as string;
    if (kind === "ref") return chip("cx-ref", iconSvg(REFS.ref), text, ` data-ref="ref" data-id="${esc(t.id as string)}"`);
    if (kind === "val") return valueChip(text);
    if (kind === "key") return keyCaps(text);
    if (kind === "mark") return `<span class="cx-hl look">${esc(text)}</span>`;
    return kind === "tag" ? chip("cx-tag", "", text) : toneChip(kind as ChipTone, text);
  },
};
const hlExt: TokenizerAndRendererExtension = {
  name: "cxHl", level: "inline",
  start: (s) => s.indexOf("=="),
  tokenizer(src) {
    const m = /^==(?=\S)([^\n]*?\S)==(?!=)/.exec(src);
    if (m && !m[1]!.includes("==")) return { type: "cxHl", raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]!) };
  },
  renderer(t) { return `<span class="cx-hl">${this.parser.parseInline(t.tokens ?? [])}</span>`; },
};
const REF_RE = /(?:\bPR #\d{1,6}|#\d{1,6}|\bstep \d{1,3}(?:\.\d{1,3})?|\bjob \d{1,6})(?![\w.]*\w|\d)/;
const refExt: TokenizerAndRendererExtension = {
  name: "cxRef", level: "inline",
  start(s) {
    for (const m of s.matchAll(/(?:PR #|#|\bstep |\bjob )\d/g)) if (m.index === 0 || !/[\w/&]/.test(s[m.index! - 1]!)) return m.index;
  },
  tokenizer(src) {
    const m = REF_RE.exec(src);
    if (m?.index === 0) return { type: "cxRef", raw: m[0], text: m[0] };
  },
  renderer(t) {
    const s = t.text as string;
    return refChip(s.startsWith("PR") ? "pr" : s.startsWith("#") ? "msg" : s.startsWith("step") ? "step" : "job", s);
  },
};

// ---- callouts
const CALLOUT_ICON: Record<string, ChatIcon> = { NOTE: "info", OK: "circle-check", WARN: "triangle-alert", BAD: "circle-x" };
/** `> [!OK] Title` (or the first line when more follow) becomes the title; the rest is the body (already HTML). */
export function parseCallout(inner: string): { kind: string; title: string; body: string } | null {
  const m = /^\[!(NOTE|OK|WARN|BAD)\][ \t]*([^\n]*)\n?/i.exec(inner);
  if (!m) return null;
  let title = m[2]!.trim(), body = inner.slice(m[0].length).trim();
  if (!title && body.includes("\n")) { const i = body.indexOf("\n"); title = body.slice(0, i).trim(); body = body.slice(i + 1).trim(); }
  return { kind: m[1]!.toUpperCase(), title, body };
}
export const calloutHtml = (kind: string, title: string, bodyHtml: string, titleHtml = esc(title)) =>
  `<div class="cx-callout ${kind === "NOTE" ? "cx-note" : "cx-" + kind.toLowerCase()}"><span class="cx-tile">${iconSvg(CALLOUT_ICON[kind] ?? "info", 16)}</span><div class="cx-cbody">${title ? `<b class="cx-ctitle">${titleHtml}</b>` : ""}${bodyHtml}</div></div>\n`;

// ---- code block
const FOLD_LINES = 8;
const KW = new Set("const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of type interface enum as readonly public private static void null undefined true false this def lambda None True False fn pub mut use impl struct func package go select echo then fi done".split(" "));
const hashComment = new Set(["sh", "bash", "zsh", "shell", "py", "python", "yaml", "yml", "toml", "rb", "ruby", "env"]);
/** One line to HTML: comment, string and keyword colours only. */
export function hlLine(line: string, lang: string): string {
  const cm = hashComment.has(lang) ? /#.*$/ : /\/\/.*$|^\s*\/?\*.*$/;
  const re = new RegExp(`(${cm.source})|("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\`)|\\b([A-Za-z_]\\w*)\\b`, "g");
  let out = "", last = 0;
  for (let m: RegExpExecArray | null; (m = re.exec(line)); ) {
    const cls = m[1] ? "cx-c" : m[2] ? "cx-s" : KW.has(m[3]!) ? "cx-k" : "";
    if (!cls) continue;
    out += esc(line.slice(last, m.index)) + `<span class="${cls}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + esc(line.slice(last));
}
/** `ts title=web/src/a.ts:30` into language, file and start line. */
export function parseFence(info: string | undefined): { lang: string; file: string; start: number | null } {
  const s = info ?? "";
  const lang = s.match(/^[\w+#.-]{1,20}/)?.[0] ?? "";
  const t = /\btitle=(\S{1,200})/.exec(s)?.[1] ?? "";
  const m = /^(.*?)(?::(\d{1,6}))?$/.exec(t)!;
  return { lang, file: m[1]!, start: m[2] ? Number(m[2]) : null };
}
export function codeHtml(text: string, info: string | undefined): string {
  const { lang, file, start } = parseFence(info);
  const l = lang.toLowerCase(), diff = l === "diff" || l === "patch";
  const rows = text.replace(/\n$/, "").split("\n");
  const num = file && start != null;
  const lines = rows.map((r, i) => {
    const body = diff ? esc(r) : hlLine(r, l);
    const cls = diff ? (r.startsWith("+") ? " cx-add" : r.startsWith("-") ? " cx-del" : "") : "";
    return `<span class="cx-ln${cls}"${num ? ` data-n="${start! + i}"` : ""}>${body}\n</span>`;
  }).join("");
  const cut = rows.length > FOLD_LINES;
  const name = file ? `<span class="cx-fn" data-path="${esc(file)}">${iconSvg("file-code", 13)}${esc(file)}${start != null ? `<i>:${start}</i>` : ""}</span>` : `<span class="cx-fn"></span>`;
  return `<div class="md-code${num ? " cx-num" : ""}${cut ? " cut" : ""}"><div class="md-ch">${name}<span class="cx-lang">${esc(lang || "text")}</span><button type="button" class="md-copy">${iconSvg("copy", 12)}<span>Copy</span></button></div><pre><code>${lines}</code></pre>${cut ? `<button type="button" class="md-more" aria-expanded="false">${iconSvg("chevron-down", 13)}<span>Show all ${rows.length} lines</span></button>` : ""}</div>\n`;
}

/** Everything md.ts hands to marked.use(). */
export const markers: MarkedExtension = {
  extensions: [chipExt, hlExt, refExt],
  renderer: {
    code({ text, lang }: Tokens.Code) { return codeHtml(text, lang); },
    codespan(this: { parser: unknown }, tok: Tokens.Codespan) {
      const raw = tok.text.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e]!);
      const k = codespanKind(raw);
      if (k === "sha" || k === "branch") return refChip(k, raw);
      if (k === "file") return pathCode(raw);
      return `<code>${esc(raw)}</code>`;
    },
    paragraph(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, { tokens }: Tokens.Paragraph) {
      const one = tokens.length === 1 && tokens[0]!.type === "cxHl";
      if (one) return `<p class="cx-key">${this.parser.parseInline((tokens[0] as unknown as { tokens: Tokens.Generic[] }).tokens)}</p>\n`;
      // Bold words that open a paragraph are marked: a card block shows them as its title line (chatText.css .ub-card).
      const lead = tokens[0]?.type === "strong" ? `<strong class="cx-lead">${this.parser.parseInline((tokens[0] as Tokens.Strong).tokens)}</strong>` : "";
      return `<p>${lead}${this.parser.parseInline(lead ? tokens.slice(1) : tokens)}</p>\n`;
    },
  },
};
