// The `tickets` ui block (docs/CHAT-UI-BLOCKS.md, section "tickets"): a draft of one or more tickets, the same list once the
// tracker (`provider`, an entry of plugin/shared/providers.ts; Jira when not given) has them, or the list with the ones it
// refused. A block written as the old `jira` type reads as a `tickets` block of Jira. Pure: no DOM, no Jira call. The page only shows what the agent wrote and sends
// the owner's choice back as a message; the agent does the writing to Jira.

export type TicketKind = "bug" | "story" | "task" | "epic" | "subtask";
export type JiraPriority = "highest" | "high" | "medium" | "low" | "lowest";
export type JiraState = "draft" | "created" | "refused";
export type JiraLink = { rel: string; key: string; title?: string };
export type Ticket = {
  /** a stable id (a Sidekick draft's item id): rows are keyed by it so an update moves rows instead of redrawing the list */ id?: string;
  title: string; kind: TicketKind; key?: string; status?: string; priority?: JiraPriority; points?: number; description?: string;
  assignee?: string; labels: string[]; component?: string; links: JiraLink[]; /** Jira's reason when it refused this one */ error?: string; /** the retry button's label, with the fix the agent offers */ fix?: string;
};
export type TicketsBlock = {
  type: "tickets"; /** the tracker's registry id */ provider: string; state: JiraState; project: string; board?: string; epic?: { key: string; title: string }; note?: string;
  tickets: Ticket[]; backlog?: string; /** an https address that opens the epic or board in Jira */ url?: string;
};

export const JIRA_KINDS: TicketKind[] = ["bug", "story", "task", "epic", "subtask"];
export const JIRA_PRIORITIES: JiraPriority[] = ["highest", "high", "medium", "low", "lowest"];
/** The block's type, and the one it had when Jira was its only tracker (that name is its provider). */
const OLD_TYPES = new Set(["tickets", "jira"]);
const DEFAULT_PROVIDER = "jira";
const MAX_TICKETS = 12, MAX_LABELS = 6, MAX_LINKS = 6;
const KEY = /^[A-Z][A-Z0-9]{1,9}-\d{1,6}$/;

type Rec = Record<string, unknown>;
const rec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = 200): string | undefined => {
  const s = typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
  return s ? (s.length > max ? s.slice(0, max) + "…" : s) : undefined;
};
const key = (v: unknown) => { const s = typeof v === "string" ? v.trim().toUpperCase() : ""; return KEY.test(s) ? s : undefined; };

function ticket(v: unknown): Ticket | null {
  if (!rec(v)) return null;
  const title = str(v.title, 200);
  if (!title) return null;
  const kind = JIRA_KINDS.includes(String(v.kind).toLowerCase() as TicketKind) ? (String(v.kind).toLowerCase() as TicketKind) : "task";
  const pr = String(v.priority ?? "").toLowerCase() as JiraPriority;
  const pts = typeof v.points === "number" && Number.isFinite(v.points) && v.points >= 0 && v.points <= 100 ? v.points : undefined;
  const labels = (Array.isArray(v.labels) ? v.labels : []).map((l) => str(l, 30)).filter((l): l is string => !!l).slice(0, MAX_LABELS);
  const links = (Array.isArray(v.links) ? v.links : []).flatMap((l): JiraLink[] => {
    if (!rec(l)) return [];
    const k = key(l.key), rel = str(l.rel, 30);
    return k && rel ? [{ rel, key: k, title: str(l.title, 80) }] : [];
  }).slice(0, MAX_LINKS);
  return {
    ...(typeof v.id === "string" && /^[\w.-]{1,40}$/.test(v.id) ? { id: v.id } : {}), title, kind, key: key(v.key), status: str(v.status, 24), priority: JIRA_PRIORITIES.includes(pr) ? pr : undefined, points: pts,
    description: str(v.description, 2000), assignee: str(v.assignee, 40), labels, component: str(v.component, 40), links, error: str(v.error, 300), fix: str(v.fix, 60),
  };
}

/** One tickets block (or an old jira one), checked and trimmed; null when it is not valid. State is read from the data when not given: a ticket with
 *  an error makes it refused, all keyed makes it created, anything else is a draft. */
export function parseTickets(v: unknown, max = MAX_TICKETS): TicketsBlock | null {
  if (!rec(v) || !OLD_TYPES.has(String(v.type)) || !Array.isArray(v.tickets)) return null;
  const tickets = v.tickets.slice(0, max).map(ticket);
  if (!tickets.length || tickets.some((t) => !t)) return null;
  const ts = tickets as Ticket[];
  const project = str(v.project, 10);
  if (!project) return null;
  const given = String(v.state ?? "").toLowerCase();
  const state: JiraState = given === "draft" || given === "created" || given === "refused" ? given
    : ts.some((t) => t.error) ? "refused" : ts.every((t) => t.key) ? "created" : "draft";
  if (state !== "draft" && !ts.some((t) => t.key)) return null; // created or refused means Jira has at least one
  const e = rec(v.epic) ? { key: key(v.epic.key), title: str(v.epic.title, 120) } : null;
  const provider = typeof v.provider === "string" && /^[a-z0-9]{1,30}$/.test(v.provider) ? v.provider : String(v.type) === "tickets" ? DEFAULT_PROVIDER : String(v.type);
  return { type: "tickets", provider, state, project, board: str(v.board, 40), epic: e?.key && e.title ? { key: e.key, title: e.title } : undefined, note: str(v.note, 120), tickets: ts, backlog: str(v.backlog, 120), url: typeof v.url === "string" && /^https:\/\/[^\s]{1,300}$/.test(v.url.trim()) ? v.url.trim() : undefined };
}

export const pointsLabel = (n: number) => (n === 1 ? "1 point" : `${n} points`);
export const ticketCount = (n: number) => (n === 1 ? "1 ticket" : `${n} tickets`);
/** "3 stories, 6 points" for the draft footer. */
export function draftSummary(ts: Ticket[]): string {
  const stories = ts.length, pts = ts.reduce((a, t) => a + (t.points ?? 0), 0);
  return `${stories === 1 ? "1 story" : `${stories} stories`}${pts ? `, ${pointsLabel(pts)}` : ""}`;
}
/** The message Create sends as the owner: the picked drafts, by title. */
export const createMessage = (ts: Ticket[]) => `Create ${ticketCount(ts.length)} in Jira: ${ts.map((t) => t.title).join("; ")}`;
export const retryMessage = (t: Ticket) => `Retry in Jira: ${t.title}`;
export const leaveOutMessage = (t: Ticket) => `Leave out of Jira: ${t.title}`;
export const editMessage = (ts: Ticket[]) => `Change the Jira draft: ${ts.map((t) => t.title).join("; ")}`;
/** Counts for the created and refused header badges. */
export const madeCount = (ts: Ticket[]) => ts.filter((t) => t.key && !t.error).length;
