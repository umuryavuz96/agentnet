// Extraction with the light model (docs/plans/sidekick-plan.md 1.6 step 3). New owner and assistant items of a chat attached
// to a work go in batches (at most 8 items or 8,000 characters), redacted, with a system prompt built at run time from the
// enabled sources' kinds plus the work's open items. Each answered item must pass its kind's schema and name a message of
// the batch; anything else is dropped and counted. A bad answer is never half-stored. No cap (owner answer Q5).
import { redactText } from "../feed";
import { jobsOf } from "../jobs";
import { askLight } from "../lightModel";
import { get } from "../store";
import type { AnchorItem, KindDef, Source } from "../sources/types";
import { emitWork } from "./status";
import type { Item, Ref } from "./model";
import { addItem, currentItems, workById } from "./store";
import { jobsOfWork } from "./workJobs";

export const BATCH_ITEMS = 8, BATCH_CHARS = 8_000, ITEM_CHARS = 2_000;
export const FEATURE = "works-extract";

const kindsOf = (sources: Source[]): KindDef[] => {
  const seen = new Set<string>();
  return sources.flatMap((s) => s.kinds).filter((k) => k.extract !== false && !seen.has(k.id) && seen.add(k.id));
};

/** The system prompt: the kinds of every enabled source (id, meaning, schema of `data`, states). */
export function buildSystem(sources: Source[], scope?: { title: string; goals: string[] }): string {
  const kinds = kindsOf(sources).map((k) => `- ${k.id}: ${k.meaning}${k.states ? ` States: ${k.states.filter((s) => s !== k.stale).join(", ")}.` : ""} data schema: ${JSON.stringify(k.schema)}`);
  // the work this read is for (docs/plans/sidekick-architecture.md 15.3): a chat talks about many tasks, the work is one
  const about = scope ? `\nThe work: "${redactText(scope.title)}".${scope.goals.length ? ` Its jobs: ${scope.goals.map((g) => `"${redactText(g).slice(0, 200)}"`).join("; ")}.` : ""}
Only list lines about this work. A message about another task gives no line.` : "";
  return `You read a slice of a work chat between the owner and an agent and list what the work tracks.${about}
Reply with JSON only: {"items":[{"kind":"<kind>","text":"<one short line>","from":"<message id>","quote":"<exact words from that message>","data":{},"state":"<state>","replaces":<open item number>}]}
Kinds:
${kinds.join("\n")}
Rules: "from" is the id in square brackets of the message the line comes from. Only list what the messages say; never invent.
A line already in the open list is not listed again. When a message answers or changes an open line, give the new line with "replaces" set to that line's number.
Give "state" only for kinds that have states. Reply {"items":[]} when nothing counts.`;
}

/** A line's source chip names who said it and when, never the line again (its text is drawn once: 15.4). */
const HM = (t: number) => new Date(t).toTimeString().slice(0, 5);
const line = (i: AnchorItem) => `[${i.id}] ${i.kind}: ${redactText(i.text).slice(0, ITEM_CHARS)}`;
function buildInput(batch: AnchorItem[], open: Item[]): string {
  const o = open.length ? open.map((i) => `#${i.id} ${i.kind} ${i.state ?? ""}: ${i.text}`.replace("  ", " ")).join("\n") : "(none)";
  return `Open lines of this work:\n${o}\n\nMessages:\n${batch.map(line).join("\n")}`;
}

/** A small JSON Schema check: type, properties, required, enum, items. Enough for the kinds' data. */
export function fits(v: unknown, s: Record<string, unknown>): boolean {
  const t = s.type as string | undefined;
  if (s.enum && !(s.enum as unknown[]).includes(v)) return false;
  if (t === "object") {
    if (!v || typeof v !== "object" || Array.isArray(v)) return false;
    const o = v as Record<string, unknown>, props = (s.properties ?? {}) as Record<string, Record<string, unknown>>;
    if (((s.required ?? []) as string[]).some((k) => !(k in o))) return false;
    return Object.entries(props).every(([k, ps]) => !(k in o) || fits(o[k], ps));
  }
  if (t === "array") return Array.isArray(v) && (!s.items || v.every((x) => fits(x, s.items as Record<string, unknown>)));
  if (t === "string") return typeof v === "string";
  if (t === "number") return typeof v === "number" && Number.isFinite(v);
  if (t === "integer") return Number.isInteger(v);
  if (t === "boolean") return typeof v === "boolean";
  return true;
}

const parse = (text: string): { items: unknown[] } | null => {
  const m = /```(?:json)?\s*([\s\S]*?)```/.exec(text), body = (m ? m[1]! : text).trim();
  try { const o = JSON.parse(body) as { items?: unknown }; return Array.isArray(o.items) ? { items: o.items } : null; } catch { return null; }
};

interface Answered { kind: string; text: string; from: string; quote?: string; data?: Record<string, unknown>; state?: string; replaces?: number }
export interface ExtractResult { stored: Item[]; dropped: number; /** why each dropped item was dropped */ reasons: string[]; calls: number; tokens: number; ok: boolean }

/** Reads one batch: one model call, then every item checked before any is stored. */
async function extractBatch(workId: number, agent: string, batch: AnchorItem[], sources: Source[]): Promise<ExtractResult> {
  const kinds = new Map(kindsOf(sources).map((k) => [k.id, k]));
  const open = currentItems(workId).filter((i) => i.state !== null && (kinds.get(i.kind)?.open ?? []).includes(i.state));
  const w = workById(workId), goals = jobsOfWork(workId).map((j) => { const s = get(j.agentId); return s ? jobsOf(s).find((x) => x.id === j.jobId)?.goal ?? null : null; }).filter((g): g is string => !!g);
  const ans = await askLight({ feature: FEATURE, system: buildSystem(sources, w ? { title: w.title, goals } : undefined), input: buildInput(batch, open), workId });
  if (!ans) return { stored: [], dropped: 0, reasons: [], calls: 1, tokens: 0, ok: false };
  const p = parse(ans.text);
  if (!p) return { stored: [], dropped: 1, reasons: ["answer is not JSON with items"], calls: 1, tokens: ans.tokens, ok: true };
  const ids = new Map(batch.map((i) => [i.id, i])), current = new Map(currentItems(workId).map((i) => [i.id, i]));
  const good: Answered[] = [];
  let dropped = 0;
  const reasons: string[] = [];
  for (const raw of p.items) {
    const a = raw as Answered, k = a && typeof a === "object" ? kinds.get(a.kind) : undefined;
    const data = a?.data ?? {};
    const why = !k ? `unknown kind ${String(a?.kind)}` : typeof a.text !== "string" || !a.text.trim() ? "no text"
      : typeof a.from !== "string" || !ids.has(a.from) ? `message ${String(a.from)} not in the batch` : !fits(data, k.schema) ? "data fails the schema"
      : a.state != null && k.states && (!k.states.includes(a.state) || a.state === k.stale) ? `state ${a.state}`
      : k.askedBy === "agent" && ids.get(a.from)!.kind === "owner" && (k.open ?? []).includes(a.state ?? k.states?.[0] ?? "") ? `an open ${k.id} comes from the agent, not the owner` : a.replaces != null && current.get(a.replaces)?.kind !== a.kind ? `replaces ${a.replaces}` : null;
    if (why) { dropped++; reasons.push(why); continue; }
    // a state on a kind that has none, or an explicit null, is noise, not a reason to drop the line
    good.push({ ...a, state: k!.states && a.state != null ? a.state : undefined, replaces: a.replaces ?? undefined });
  }
  const stored = good.map((a) => {
    const k = kinds.get(a.kind)!, msg = ids.get(a.from)!;
    const quote = typeof a.quote === "string" && a.quote && redactText(msg.text).includes(a.quote) ? a.quote : null;
    const ref: Ref = { kind: "msg", source: "chat", target: { agent, item: a.from }, ...(quote ? { selector: { type: "quote" as const, exact: quote } } : {}), label: `${msg.kind === "owner" ? "you" : agent} · ${HM(msg.ts)}` };
    return addItem(workId, { kind: a.kind, text: redactText(a.text.trim()).slice(0, 500), ref, by: "extract", data: a.data ?? {}, state: a.state ?? k.states?.[0] ?? null, replaces: a.replaces ?? null, at: msg.ts });
  });
  return { stored, dropped, reasons, calls: 1, tokens: ans.tokens, ok: true };
}

/** Splits new owner and assistant items into batches and reads them in order; tells the page once at the end, when it stored something. */
export async function extractChat(workId: number, agent: string, items: AnchorItem[], sources: Source[]): Promise<ExtractResult> {
  const todo = items.filter((i) => (i.kind === "owner" || i.kind === "assistant") && i.text.trim());
  const sum: ExtractResult = { stored: [], dropped: 0, reasons: [], calls: 0, tokens: 0, ok: true };
  let batch: AnchorItem[] = [], chars = 0;
  const flush = async () => {
    if (!batch.length) return;
    const r = await extractBatch(workId, agent, batch, sources);
    sum.stored.push(...r.stored); sum.dropped += r.dropped; sum.reasons.push(...r.reasons); sum.calls += r.calls; sum.tokens += r.tokens; sum.ok &&= r.ok;
    batch = []; chars = 0;
  };
  for (const i of todo) {
    const n = Math.min(i.text.length, ITEM_CHARS);
    if (batch.length >= BATCH_ITEMS || (batch.length && chars + n > BATCH_CHARS)) await flush();
    batch.push(i); chars += n;
  }
  await flush();
  const w = workById(workId);
  if (w && sum.stored.length) emitWork(workId, ["items", "chip"], sources);   // nothing stored: no revision, so each one has an item that names its writer
  return sum;
}
