// The one list of work kinds (docs/plans/sidekick-architecture.md 4.1). The tool schema (plugin/hooks/register.ts, written by
// scripts/sync-kinds.ts), the validation, the route answers and the web renderers read it. No kind name is typed anywhere else.
// Types and pure functions only: the web may import this file.
import { PROVIDERS } from "../../../plugin/hooks/providers";
import type { Status } from "./model";

/** The subset of JSON Schema the kinds use. `validate` reads exactly these keys. */
export interface JsonSchema {
  type?: "object" | "array" | "string" | "number" | "integer" | "boolean";
  properties?: Record<string, JsonSchema>; required?: string[];
  items?: JsonSchema; minItems?: number; maxItems?: number;
  minLength?: number; maxLength?: number; enum?: string[]; description?: string;
}
/** One failing path of a refused payload: the agent can fix its call from it. */
export interface FieldError { path: string; rule: string; message: string }
export type DraftItem = { id: string } & Record<string, unknown>;
/** What a draft holds. `body` is used by the text kind only. */
export interface Content { items: DraftItem[]; meta: Record<string, unknown>; body: string | null }

export interface KindDef {
  id: string;
  label: string;
  /** an icon name of web/src/ui/icons */
  icon: string;
  /** who creates one: the agent with work_draft open, or the owner (a suggestion's Yes) and work_draft track */
  opens: "agent" | "owner";
  /** the shape work_draft must send ({items, meta, body}); null for tracked */
  content: JsonSchema | null;
  states: Status[];
  labels?: Partial<Record<Status, string>>;
  /** a rule the schema cannot say (a table row's cell count) */
  check?: (c: Content) => FieldError[];
  /** a minimal valid open call, sent back with every refusal */
  example: Record<string, unknown> | null;
  /** the "Your call" buttons when the agent sent no actions (page 10 S12, S13); read live, so a count follows the content */
  actions?: (c: Content) => { id: string; label: string; primary?: boolean }[];
}

export const MAX_ITEMS = 60, MAX_ITEM_BYTES = 4096, MAX_ACTIONS = 4, MAX_BODY = 16000;
const DRAFT_STATES: Status[] = ["open", "waiting", "edited", "acting", "done", "failed", "closed"];
const s = (description?: string, extra: JsonSchema = {}): JsonSchema => ({ type: "string", ...(description ? { description } : {}), ...extra });
const text1 = (description: string, max = 2000): JsonSchema => s(description, { minLength: 1, maxLength: max });
const list = (item: JsonSchema, min = 1, max = MAX_ITEMS): JsonSchema => ({ type: "array", minItems: min, maxItems: max, items: item });
const obj = (properties: Record<string, JsonSchema>, required: string[] = []): JsonSchema => ({ type: "object", properties, ...(required.length ? { required } : {}) });
const id = s("stable item id: 1 to 40 letters, digits, - _ .");
/** The tool a draft goes to, for its logo (docs/plans/sidekick-architecture.md 15.12): a provider id of the registry. */
const tool = (): JsonSchema => s("the tool it goes to, for its logo", { enum: PROVIDERS.map((p) => p.id) });
/** Buttons that ask for a new revision, by id: the panel asks the owner for words with this line, the agent gets them, and the
 *  draft stays open (no run, no result). An action's `ask` is what decides, for a kind's button and an agent's own alike. */
export const ASKS: Record<string, string> = { change: "What to change", edit: "What to edit", another: "What the next one does differently" };
export const MAX_ASK = 2000;
/** The default buttons: the primary keeps the id "done", so an agent reads one id whatever the kind. */
const acts = (go: string, ...more: [string, string][]) => [{ id: "done", label: go, primary: true }, ...more.map(([id, label]) => ({ id, label }))];
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export const KINDS: KindDef[] = [
  { id: "tracked", label: "Work", icon: "target", opens: "owner", content: null, states: ["open", "done", "closed"], labels: { closed: "Paused" }, example: null },
  { id: "tickets", label: "Tickets", icon: "ticket", opens: "agent", states: DRAFT_STATES, labels: { done: "Created" },
    content: obj({ items: list(obj({ id, title: text1("ticket title", 200), description: s("ticket text"), type: s("story, bug, task, ..."), points: { type: "number" }, parent: s("parent key"),
      check: s("with meta.parent: the ticket's checkable check line"), key: s("the tracker key, set with op result"), url: s("the tracker url, set with op result") }, ["title"])),
      meta: obj({ project: s("tracker project key"), tool: tool(), parent: s("the epic G<n>: the create action splits it into these tickets (ticket_split)") }) }, ["items"]),
    check: (c) => (c.meta.parent === undefined || /^G[1-9]\d*$/.test(String(c.meta.parent)) ? [] : [{ path: "meta.parent", rule: "pattern", message: "meta.parent: the epic's id, like G12" }]),
    example: { op: "open", kind: "tickets", title: "Sign-in tickets", items: [{ id: "t1", title: "Add the sign-in page" }] },
    actions: (c) => acts(`Create ${plural(c.items.length, "ticket")}`, ["change", "Change…"]) },
  { id: "checklist", label: "Checklist", icon: "check", opens: "agent", states: DRAFT_STATES,
    content: obj({ items: list(obj({ id, text: text1("the line", 500), done: { type: "boolean" } }, ["text"])) }, ["items"]),
    example: { op: "open", kind: "checklist", title: "Release checks", items: [{ id: "c1", text: "Tests pass" }] },
    actions: () => acts("Approve", ["change", "Change…"]) },
  { id: "table", label: "Table", icon: "table", opens: "agent", states: DRAFT_STATES,
    content: obj({ meta: obj({ columns: { type: "array", minItems: 1, maxItems: 8, items: text1("column name", 60) } }, ["columns"]),
      items: list(obj({ id, cells: { type: "array", items: s() } }, ["cells"])) }, ["meta", "items"]),
    check: (c) => {
      const n = Array.isArray(c.meta.columns) ? c.meta.columns.length : 0;
      return c.items.flatMap((r, k) => (Array.isArray(r.cells) && r.cells.length !== n ? [{ path: `items[${k}].cells`, rule: "columns", message: `items[${k}].cells: ${n} cells, one per column` }] : []));
    },
    example: { op: "open", kind: "table", title: "Ports", meta: { columns: ["Service", "Port"] }, items: [{ id: "r1", cells: ["web", "4100"] }] },
    actions: () => acts("Approve", ["change", "Change…"]) },
  { id: "text", label: "Text", icon: "text", opens: "agent", states: DRAFT_STATES, labels: { done: "Sent" },
    content: obj({ body: text1("the text", MAX_BODY), meta: obj({ format: s("what it is", { enum: ["message", "commit", "brief", "post"] }), to: s("who it goes to"), reply: s("the words it answers, quoted above the draft"), limit: { type: "integer", description: "the most characters the place takes" }, tool: tool() }) }, ["body"]),
    example: { op: "open", kind: "text", title: "Release note", body: "..." },
    actions: (c) => acts(c.meta.reply ? "Post reply" : c.meta.format === "post" ? "Post" : c.meta.format === "commit" ? "Commit" : "Send", ["edit", "Edit"], ["another", "Ask for another"]) },
  { id: "review", label: "Review", icon: "review", opens: "agent", states: DRAFT_STATES, labels: { done: "Posted" },
    content: obj({ meta: obj({ pr: text1("the pull request's full address", 300), what: s("what the change does"), why: s("why"), suggested: s("your verdict", { enum: ["comment", "changes", "approve"] }), tool: tool(),
      risk: s("how risky the change is, set by you", { enum: ["high", "medium", "low"] }), riskWhy: { type: "array", maxItems: 5, items: text1("one reason for the risk", 160) },
      summary: s("the review's top comment, posted as written", { maxLength: 2000 }), author: s("the pull request's author"), add: { type: "integer", description: "lines added" }, del: { type: "integer", description: "lines removed" }, files: { type: "integer", description: "files changed" },
      ci: s("the checks of the pull request", { enum: ["passed", "failed", "running"] }), sources: { type: "array", maxItems: 6, items: obj({ label: text1("chip text", 60), kind: s("ticket, ci, files, doc") }, ["label"]) },
      head: s("the head commit SHA you reviewed; the post is refused when the pull request moved on", { maxLength: 64 }),
      dryRun: { type: "boolean", description: "true for a rehearsal: the card has no post button and nothing is posted" },
      preparing: s("set while you still read the change: what you do now; the review cannot be opened until you clear it", { maxLength: 120 }) }, ["pr"]),
      items: list(obj({ id, kind: s("finding kind", { enum: ["bug", "question", "nit"] }), text: text1("the finding"), file: s("path"), line: { type: "integer" },
        sure: { type: "boolean", description: "false when you are unsure of this finding" }, note: s("your note on the marked code: the risk in plain words", { maxLength: 600 }),
        evidence: obj({ label: text1("what you checked: a query, a file, a log", 80), detail: s("a figure or a line, e.g. 214 rows", { maxLength: 80 }) }, ["label"]),
        diff: { type: "array", maxItems: 24, items: obj({ k: s("line kind", { enum: ["ctx", "add", "del"] }), n: { type: "integer" }, t: s("the line's text", { maxLength: 200 }) }, ["k", "t"]) },
        mark: s("the part of the diff the note is about; it must occur in a diff line", { maxLength: 120 }) }, ["kind", "text"]), 0, MAX_ITEMS) }, ["meta"]),
    example: { op: "open", kind: "review", title: "Review of the sign-in change", meta: { pr: "https://github.com/o/r/pull/1" }, items: [{ id: "f1", kind: "bug", text: "..." }] },
    actions: () => acts("Post review", ["change", "Change…"]) },
];
/** Old kind names the tool still takes. */
export const KIND_ALIASES: Record<string, string> = { draft: "text" };
export const kindById = (k: string): KindDef | null => KINDS.find((x) => x.id === (KIND_ALIASES[k] ?? k)) ?? null;
/** The kinds an agent opens with work_draft open, then the aliases: the tool's enum. */
export const openKinds = () => [...KINDS.filter((k) => k.opens === "agent").map((k) => k.id), ...Object.keys(KIND_ALIASES)];
export const isDraftKind = (k: string) => kindById(k)?.opens === "agent";

const typeOk = (t: JsonSchema["type"], v: unknown) =>
  t === "object" ? !!v && typeof v === "object" && !Array.isArray(v) : t === "array" ? Array.isArray(v) : t === "integer" ? Number.isInteger(v) : t === "number" ? typeof v === "number" && Number.isFinite(v) : !t || typeof v === t;

/** Checks a value against the subset of JSON Schema above. One error per failing path. Pure. */
export function validate(sc: JsonSchema, v: unknown, path = ""): FieldError[] {
  const at = (p: string) => (path ? `${path}.${p}` : p), here = path || "(root)";
  if (!typeOk(sc.type, v)) return [{ path: here, rule: "type", message: `${here}: a${sc.type === "array" || sc.type === "object" || sc.type === "integer" ? "n" : ""} ${sc.type}` }];
  const out: FieldError[] = [];
  if (typeof v === "string") {
    if (sc.minLength !== undefined && v.trim().length < sc.minLength) out.push({ path: here, rule: "required", message: `${here}: ${sc.minLength} to ${sc.maxLength ?? "any"} characters` });
    if (sc.maxLength !== undefined && v.length > sc.maxLength) out.push({ path: here, rule: "maxLength", message: `${here}: at most ${sc.maxLength} characters` });
    if (sc.enum && !sc.enum.includes(v)) out.push({ path: here, rule: "enum", message: `${here}: one of ${sc.enum.join(", ")}` });
  }
  if (Array.isArray(v)) {
    if (sc.minItems !== undefined && v.length < sc.minItems) out.push({ path: here, rule: "minItems", message: `${here}: at least ${sc.minItems}` });
    if (sc.maxItems !== undefined && v.length > sc.maxItems) out.push({ path: here, rule: "maxItems", message: `${here}: at most ${sc.maxItems}` });
    if (sc.items) v.forEach((x, k) => out.push(...validate(sc.items!, x, `${path}[${k}]`)));
  }
  if (sc.type === "object" && v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    for (const r of sc.required ?? []) {
      const x = o[r];
      if (x === undefined || x === null || (typeof x === "string" && !x.trim())) {
        const p = sc.properties?.[r], range = p?.minLength !== undefined ? `: ${p.minLength} to ${p.maxLength} characters` : p?.minItems ? `: at least ${p.minItems}` : " is required";
        out.push({ path: at(r), rule: "required", message: `${at(r)}${range}` });
      }
    }
    for (const [k, p] of Object.entries(sc.properties ?? {})) if (o[k] !== undefined && o[k] !== null && !(sc.required?.includes(k) && typeof o[k] === "string" && !(o[k] as string).trim())) out.push(...validate(p, o[k], at(k)));
  }
  return out;
}

/** The failing paths of a kind's content; empty when it passes. */
export function checkContent(kind: KindDef, c: Content): FieldError[] {
  if (!kind.content) return [{ path: "kind", rule: "opens", message: `kind ${kind.id} is not opened with work_draft open (use op track)` }];
  const errs = validate(kind.content, { items: c.items, meta: c.meta, ...(c.body !== null ? { body: c.body } : {}) });
  return errs.length ? errs : kind.check?.(c) ?? [];
}

/** The content an open call carries. The old kind `draft` is read as `text`: its body is `body`, else `meta.body`, else the
 *  items' text joined. That is the call root made the day the panel stayed empty, and it now draws. */
export function contentOf(kind: KindDef, b: Record<string, unknown>, items: DraftItem[]): Content {
  const meta = b.meta && typeof b.meta === "object" && !Array.isArray(b.meta) ? { ...(b.meta as Record<string, unknown>) } : {};
  if (kind.id !== "text") return { items, meta, body: null };
  const body = typeof b.body === "string" ? b.body : typeof meta.body === "string" ? meta.body : items.length ? items.map((i) => String(i.text ?? "")).join("\n\n") : null;
  delete meta.body;
  return { items: [], meta, body };
}

/** One line per field of a schema, `*` for required: what the tool's description shows for a kind. Pure. */
export function shapeOf(sc: JsonSchema): string {
  if (sc.type === "array") return `[${sc.items ? shapeOf(sc.items) : ""}]`;
  if (sc.type !== "object") return sc.enum ? sc.enum.join("|") : (sc.type ?? "");
  const req = new Set(sc.required ?? []);
  return `{${Object.entries(sc.properties ?? {}).map(([k, p]) => `${k}${req.has(k) ? "*" : ""}${p.type === "object" || p.type === "array" || p.enum ? `: ${shapeOf(p)}` : ""}`).join(", ")}}`;
}
/** The kinds the agent tool offers and the content each takes. plugin/hooks/register.ts holds a copy (scripts/sync-kinds.ts writes
 *  it; the plugin cannot import server files at run time); kinds.test.ts keeps them equal. */
export const toolKinds = (): Record<string, string> => Object.fromEntries(KINDS.filter((k) => k.content).map((k) => [k.id, shapeOf(k.content!)]));
