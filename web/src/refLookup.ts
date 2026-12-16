import { displayStep } from "./plan";
// What a reference chip points at (docs/CHAT-TEXT-MARKERS.md). A commit, branch, pull request or message is asked from
// the service (src/net/chatRefs.ts) and kept as long as the service says (a pull request, up to ten minutes), else 60 s;
// a step or job is looked up in the agent's plan. A hover only reads what is kept, and asks when that is missing or old.
import { knownLink, type LinkKind, type LinkMeta } from "./chatLinks";
import { providerById, typeLook } from "../../plugin/shared/providers";
import { agoWords } from "./trail";
import type { Job } from "./net";
import type { ChipTone } from "./chatMarkers";
import type { FeedItem } from "./chatFeed";
import { splitBlocks } from "./chatBlocks";
import type { Ticket } from "./chatTickets";

export type LookKind = "sha" | "pr" | "branch" | "msg";
export interface RefFile { path: string; add: number | null; del: number | null }
export interface CommitRef { sha: string; short: string; subject: string; body: string; author: string; date: string; branches: string[]; files: RefFile[]; filesChanged: number; insertions: number; deletions: number; pushed: boolean; hasRemote: boolean }
export interface PrRef { number: number; title: string; state: "open" | "merged" | "closed" | "draft"; author: string; branch: string; base: string; url: string; checks: { total: number; passed: number; failed: number; pending: number; skipped: number } }
export interface BranchRef { name: string; base: string; ahead: number; behind: number; latest: { sha: string; short: string; author: string; date: string; subject: string }; url?: string }
export interface MsgRef { from: string; to: string; kind: string; subject: string | null; at: number }
export type RefAnswer = { /** from the service: how long this stays good */ freshMs?: number; /** set here: the time it goes old */ until?: number } & (
  | { available: true; kind: "sha"; id: string; /** folder name of the repository it was found in */ repo?: string; commit: CommitRef }
  | { available: true; kind: "pr"; id: string; repo?: string; pr: PrRef }
  | { available: true; kind: "branch"; id: string; repo?: string; branch: BranchRef }
  | { available: true; kind: "msg"; id: string; repo?: undefined; msg: MsgRef }
  | { available: false; kind: LookKind; id: string; reason: string });

const KEEP_MS = 60_000;
const cache = new Map<string, { until: number; ask: Promise<RefAnswer>; got?: RefAnswer }>();
/** A pull request of a named repository is the same in every chat; anything else belongs to the agent asked. */
const keyOf = (agent: string, kind: LookKind, id: string, repo = "") => (kind === "pr" && repo ? `pr\n${repo.toLowerCase()}#${id}` : `${agent}\n${kind}\n${id}\n${repo}`);
/** The answer already here, or undefined: lets a click open a pull request without waiting. */
export function knownRef(agent: string, kind: LookKind, id: string, repo?: string): RefAnswer | undefined {
  const hit = cache.get(keyOf(agent, kind, id, repo));
  return hit && Date.now() < hit.until ? hit.got : undefined;
}
/** `get` is the page's api(). `repo`: the "owner/repo" a pull request chip names. Never rejects: a request that fails is
 *  a "not available" answer, and is asked again next time. */
export function loadRef(agent: string, kind: LookKind, id: string, get: (path: string) => Promise<RefAnswer>, repo?: string): Promise<RefAnswer> {
  const key = keyOf(agent, kind, id, repo), hit = cache.get(key);
  if (hit && Date.now() < hit.until) return hit.ask;
  const entry: { until: number; ask: Promise<RefAnswer>; got?: RefAnswer } = { until: Date.now() + KEEP_MS, ask: null as unknown as Promise<RefAnswer> };
  entry.ask = get(`v1/panel/agents/${encodeURIComponent(agent)}/ref?kind=${kind}&id=${encodeURIComponent(id)}${repo ? `&repo=${encodeURIComponent(repo)}` : ""}`).then(
    (a) => { entry.until = Date.now() + (a.freshMs ?? KEEP_MS); return (entry.got = { ...a, until: entry.until }); },
    (e: Error): RefAnswer => { cache.delete(key); return { available: false, kind, id, reason: /no such route|not found/i.test(e.message) ? "The agentnet service is older than this page. Restart it to read these details." : "The agentnet service did not answer" }; },
  );
  cache.delete(key); cache.set(key, entry);
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return entry.ask;
}

// ---------- a reference the owner made in the Sidekick panel (`:ref[<id> words]`, GET /v1/panel/refs/{id}) ----------
type PanelRef = import("../../src/net/works/api").RefAnswer;
const panelRefs = new Map<string, Promise<PanelRef | null>>(), panelRead = new Map<string, PanelRef>();
/** A reference never changes once made, so it is read once per page; a failed read is asked again next time. */
export function loadPanelRef(id: string, get: (path: string) => Promise<PanelRef>): Promise<PanelRef | null> {
  let ask = panelRefs.get(id);
  if (!ask) {
    ask = get(`v1/panel/refs/${encodeURIComponent(id)}`).then((a) => { panelRead.set(id, a); return a; }).catch(() => { panelRefs.delete(id); return null; });
    panelRefs.set(id, ask);
  }
  return ask;
}
/** What the chip says beside its label: the status its kind resolved ("from an older version"), null for none, undefined while not read. */
export function panelRefStatus(id: string): string | null | undefined {
  const a = panelRead.get(id);
  return a ? a.resolved?.status ?? null : undefined;
}
/** The work a read reference points at (a draft's chip or a work's line); null: not a work's; undefined: not read yet. */
export function panelRefWork(id: string): number | null | undefined {
  const a = panelRead.get(id);
  return a ? panelRefPlace(a)?.work ?? null : undefined;
}
/** Where a click on the chip goes: the work and, when the reference is a Status line, that line. null: not a work's. */
export function panelRefPlace(a: PanelRef): { work: number; line: number | null } | null {
  const work = Number(a.ref.target.work ?? (a.ref as { workId?: number }).workId), line = Number(a.ref.target.line);
  return Number.isInteger(work) && work > 0 ? { work, line: Number.isInteger(line) && line > 0 ? line : null } : null;
}

export interface StateChip { tone: ChipTone; text: string }
/** The state chips of a card, in the tone chip colours. */
export function stateChips(a: RefAnswer): StateChip[] {
  if (!a.available) return [];
  if (a.kind === "sha") return [a.commit.pushed ? { tone: "ok", text: "pushed" } : { tone: "warn", text: a.commit.hasRemote ? "not pushed" : "local only" }];
  if (a.kind === "msg") return [{ tone: "info", text: a.msg.kind }];
  if (a.kind === "branch") return [{ tone: "info", text: `${a.branch.ahead} ahead` }, ...(a.branch.behind ? [{ tone: "warn" as const, text: `${a.branch.behind} behind` }] : [])];
  const tone = ({ merged: "ok", open: "info", draft: "warn", closed: "bad" } as const)[a.pr.state];
  const failed = a.pr.checks.failed;
  return [{ tone, text: a.pr.state }, ...(failed ? [{ tone: "bad" as const, text: `${failed} ${failed === 1 ? "check" : "checks"} failed` }] : [])];
}
export function checksLine(c: PrRef["checks"]): string {
  if (!c.total) return "No checks";
  return [[c.passed, "passed"], [c.failed, "failed"], [c.pending, "running"], [c.skipped, "skipped"]].filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(" · ");
}

/** The page a click on the chip opens in a new tab: a pull request, or a branch pushed to GitHub. */
export const webPage = (a: RefAnswer) => (!a.available ? undefined : a.kind === "pr" ? a.pr.url : a.kind === "branch" ? a.branch.url : undefined);

export interface PlanCard { head: string; state: StateChip; title: string; line: string }
const STATE_TONE: Record<string, ChipTone> = { done: "ok", blocked: "warn", failed: "bad", dropped: "warn" };
/** The hover card of a step or job chip, or null when the plan has no such one. */
export function planCard(jobs: readonly Job[] | undefined, kind: "step" | "job", id: string): PlanCard | null {
  const at = planTarget(jobs, kind, id), job = at && jobs!.find((j) => j.id === at.job);
  if (!job) return null;
  const state = (text: string): StateChip => ({ tone: STATE_TONE[text] ?? "info", text });
  const step = job.steps.find((s) => s.n === at!.step);
  if (step) return { head: `step ${job.id}.${step.n}`, state: state(step.status), title: displayStep(step), line: job.goal ? `Job ${job.id}: ${job.goal}` : `Job ${job.id}` };
  const live = job.steps.filter((s) => s.status !== "dropped"), done = live.filter((s) => s.status === "done").length;
  return { head: `job ${job.id}`, state: state(job.outcome ?? "open"), title: job.goal ?? job.brief ?? "No goal written", line: live.length ? `${done} of ${live.length} steps done` : "No steps" };
}

/** What the chat's `tickets` blocks say about a ticket. */
export type TicketFacts = Pick<Ticket, "title" | "status" | "assignee" | "priority"> & { kind: Ticket["kind"] };
/** Every ticket the `tickets` blocks (and old `jira` ones) of these texts name, by key; the newest word on a key wins. */
export function chatTickets(texts: readonly string[]): Map<string, TicketFacts> {
  const out = new Map<string, TicketFacts>();
  for (const text of texts) {
    if (!/"(tickets|jira)"/.test(text)) continue;
    for (const part of splitBlocks(text)) {
      if (part.kind !== "ui") continue;
      for (const b of part.blocks) {
        if (b.type !== "tickets") continue;
        if (b.epic && !out.has(b.epic.key)) out.set(b.epic.key, { title: b.epic.title, kind: "epic" });
        for (const t of b.tickets) if (t.key) out.set(t.key, t);
      }
    }
  }
  return out;
}

/** The hover card of a ticket or an issue chip. Read from the chip and the chat; nothing is asked or made up. */
export interface LinkCard { head: string; tag: string; state: StateChip | null; title: string | null; rows: [label: string, value: string, avatar?: { picture?: string }][]; /** the card's kind of item (a ticket's type): its tile in the header */ type?: { name: string; hue: string; mark: string }; line: string | null; foot: string; /** the chip's mark: a brand logo or the site's icon */ logo?: string; icon?: string; /** the thing's last comment */ comment?: { by: string; text: string } }
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const statusTone = (s: string): ChipTone => (/done|closed|resolved|released|merged/i.test(s) ? "ok" : /block|refused|won.t/i.test(s) ? "bad" : /review|test/i.test(s) ? "warn" : "info");
const TAG: Partial<Record<LinkKind, string>> = { commit: "Commit", repo: "Repository" };
/** The registry's name of the product that owns a link. */
const labelOfLink = (link: { provider?: string } | null) => (link?.provider ? providerById(link.provider)?.label : undefined);
/** A link of any other kind: what it is, its title, and the whole address it opens. `title`: the chip's own words. */
export function pageCard(href: string, title: string): LinkCard {
  const link = knownLink(href);
  let address = href.replace(/^https?:\/\//i, "");
  try { address = decodeURI(address); } catch { /* as written */ }
  const head = link?.kind === "commit" || link?.kind === "repo" ? link.name : link?.kind === "ticket" ? link.id : link?.hidden ? link.name : address.split(/[/?#]/, 1)[0]!;
  return { head, tag: (link && (link.kind === "page" ? labelOfLink(link) : TAG[link.kind])) ?? "", state: null, title: title && title !== head ? title : null, rows: [], line: link?.hidden ? "A part of this address looked like a secret and is hidden" : address, foot: "Click to open in a new tab", logo: link?.logo };
}
/** `title`: the words the link had beside the name, empty when none. */
export function linkCard(kind: "ticket" | "issue", id: string, title: string, href: string, repo?: string, facts?: TicketFacts | null): LinkCard {
  const logo = knownLink(href)?.logo;
  if (kind === "issue") return { head: `#${id}`, tag: "Issue", state: null, title: title || null, rows: [], line: repo ?? null, foot: "Click to open the issue in a new tab", logo };
  const name = facts?.title ?? (title || null);
  const rows: LinkCard["rows"] = [];
  if (facts?.assignee) rows.push(["Assignee", facts.assignee]);
  if (facts?.priority) rows.push(["Priority", cap(facts.priority)]);
  return {
    head: id, tag: facts ? cap(facts.kind) : "", state: facts?.status ? { tone: statusTone(facts.status), text: facts.status } : null, title: name, rows,
    // with no words for it anywhere, the card says where it leads
    line: name ? null : `Opens on ${/^https:\/\/([^/]+)/.exec(href)?.[1] ?? labelOfLink(knownLink(href))}`, foot: "Click to open the ticket in a new tab", logo,
  };
}

/** The same card with what an agent's MCP server read about the thing: its title, status and owner. */
export function withCard(card: LinkCard, meta: LinkMeta | undefined, href: string): LinkCard {
  const link = knownLink(href), kind = link?.kind;
  // the "Opens on" line gives way to the source's word that there is no such ticket
  if (meta?.missing && kind === "ticket" && card.line) return { ...card, line: "Ticket not found" };
  if (!meta?.mcp) return card;
  const def = link?.provider ? providerById(link.provider) : undefined;
  const label = def?.ownerLabel || "Owner";
  // the words a richer card adds, in the order a reader looks for them; a row the card has no word for is left out
  const when = meta.updated ? Date.parse(meta.updated) : NaN;
  const extra: [string, string | undefined][] = [["Priority", meta.priority], ["Reporter", meta.reporter], ["Parent", meta.parent], ["Updated", Number.isNaN(when) ? undefined : agoWords(Date.now() - when)]];
  const given = extra.filter((e): e is [string, string] => !!e[1]);
  const owner = meta.owner || def?.ownerNone;
  const own = new Set([...(owner ? [label] : []), ...given.map(([l]) => l)]);
  const look = meta.type ? typeLook(link?.provider, meta.type) : null;
  return {
    ...card, title: meta.title ?? card.title, state: meta.status ? { tone: statusTone(meta.status), text: meta.status } : card.state,
    ...(meta.type ? { tag: meta.type, ...(look ? { type: { name: meta.type, ...look } } : {}) } : {}),
    rows: [...card.rows.filter(([l]) => !own.has(l)), ...(owner ? [(meta.owner && (meta.type || meta.avatar) ? [label, owner, { picture: meta.avatar }] : [label, owner]) as LinkCard["rows"][number]] : []), ...given],
    ...(meta.comment ? { comment: { by: meta.commentBy ?? "", text: meta.comment } } : {}),
    // a ticket's "Opens on" line stood in for the title
    line: kind === "ticket" && meta.title ? null : card.line,
  };
}

/** The job, and the step when one is named, behind `job 14`, `step 1.2` or `step 3` (a step of the current job). */
export function planTarget(jobs: readonly Job[] | undefined, kind: "step" | "job", id: string): { job: number; step: number | null } | null {
  const [a, b] = id.split(".").map(Number) as [number, number | undefined];
  const job = kind === "job" || b != null ? jobs?.find((j) => j.id === a) : jobs?.at(-1);
  if (!job) return null;
  if (kind === "job") return { job: job.id, step: null };
  const n = b ?? a;
  return !job.legacy && job.steps.some((s) => s.n === n) ? { job: job.id, step: n } : null;
}

/** The trail row of message `id` among the chat's work runs: the run's key and the row's id. */
export function messageTarget(works: readonly { key: string; items: readonly FeedItem[] }[], id: number): { key: string; item: string } | null {
  for (const w of works) { const it = w.items.find((i) => i.msg === id); if (it) return { key: w.key, item: it.id }; }
  return null;
}
