// Event sources (docs/research/events.md): each turns what a service sends into AgentEvents and calls handle().
// Plane: a webhook on the existing port, signed with HMAC SHA-256. GitHub: a poller with the user's own `gh` login, only for the
// repos that some agent's rules name. A GitHub webhook can be added later: it makes the same events.
import { createHmac, timingSafeEqual } from "node:crypto";
import { logEvent } from "../core/logger";
import { runLater } from "../core/run";
import type { AgentEvent } from "./eventRules";
import type { AgentRules } from "./events";

type J = Record<string, unknown>;
const obj = (x: unknown): J => (x && typeof x === "object" && !Array.isArray(x) ? x as J : {});
const str = (x: unknown) => (typeof x === "string" ? x : typeof x === "number" ? String(x) : "");
const names = (x: unknown, k: string) => (Array.isArray(x) ? x.map((v) => str(obj(v)[k])).filter(Boolean).join(",") : "");
const clean = (f: Record<string, string>) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ""));

// ---------- Plane ----------
/** The secret of the webhook, from the service's env (the owner's env file). No secret: the route answers 503. */
export const planeSecret = () => process.env.AGENTNET_PLANE_WEBHOOK_SECRET || null;
export function planeSigned(raw: string, sig: string | null, secret: string): boolean {
  if (!sig || !/^[0-9a-f]{64}$/i.test(sig)) return false;
  const want = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(want, Buffer.from(sig, "hex"));
}
/** One Plane webhook body as an event, or null for a kind no rule can name. */
export function planeEvent(body: unknown, delivery: string, now: number): AgentEvent | null {
  const b = obj(body), d = obj(b.data), action = str(b.action), project = str(obj(d.project_detail).identifier);
  const ticket = (seq: string) => (project && seq ? `${project}-${seq}` : `issue ${str(d.issue) || str(d.id)}`);
  if (b.event === "issue" && action) return { source: "plane", kind: `issue.${action}`, subject: ticket(str(d.sequence_id)), id: delivery, at: now, title: str(d.name) || "(no title)",
    fields: clean({ project, state: str(obj(d.state_detail).name), priority: str(d.priority), assignee: names(d.assignee_details, "display_name"), label: names(d.label_details, "name") }) };
  if (b.event === "issue_comment" && action) return { source: "plane", kind: `comment.${action}`, subject: ticket(str(obj(d.issue_detail).sequence_id)), id: delivery, at: now,
    title: (str(d.comment_stripped) || "(comment)").slice(0, 200), fields: clean({ project }) };
  return null;
}

// ---------- GitHub ----------
const ts = (x: unknown) => Date.parse(str(x)) || 0;
/** One poll of a repo: its events API list and its workflow runs, as events newer than `since`. */
export function githubEvents(repo: string, events: unknown, runs: unknown, since: number): AgentEvent[] {
  const out: AgentEvent[] = [];
  for (const raw of Array.isArray(events) ? events : []) {
    const e = obj(raw), p = obj(e.payload), at = ts(e.created_at); if (at <= since) continue;
    const pr = obj(p.pull_request), is = obj(p.issue), author = str(obj(e.actor).login), action = str(p.action);
    const ev = (kind: string, num: unknown, title: unknown, url: unknown, branch = "") =>
      out.push({ source: "github", kind, subject: `${repo}#${str(num)}`, id: str(e.id), at, title: str(title) || "(no title)", ...(str(url) ? { url: str(url) } : {}), fields: clean({ repo, branch, author }) });
    if (e.type === "PullRequestEvent" && (action === "opened" || action === "closed")) ev(action === "closed" ? (pr.merged ? "pr.merged" : "pr.closed") : "pr.opened", pr.number, pr.title, pr.html_url, str(obj(pr.head).ref));
    else if (e.type === "PullRequestReviewEvent") ev("review.submitted", pr.number, pr.title, obj(p.review).html_url, str(obj(pr.head).ref));
    else if (e.type === "IssuesEvent" && (action === "opened" || action === "closed")) ev(`issue.${action}`, is.number, is.title, is.html_url);
    else if (e.type === "IssueCommentEvent" && action === "created") ev("issue.comment", is.number, is.title, obj(p.comment).html_url);
  }
  for (const raw of Array.isArray(obj(runs).workflow_runs) ? obj(runs).workflow_runs as unknown[] : []) {
    const r = obj(raw), at = ts(r.updated_at), c = str(r.conclusion);
    if (r.status !== "completed" || at <= since || (c !== "failure" && c !== "success")) continue;
    out.push({ source: "github", kind: c === "failure" ? "ci.failed" : "ci.passed", subject: `${repo} ${str(r.name)} ${str(r.head_branch)}`.trim(), id: `run:${str(r.id)}:${c}`, at,
      title: `${str(r.name)} ${c} on ${str(r.head_branch)}`, ...(str(r.html_url) ? { url: str(r.html_url) } : {}), fields: clean({ repo, branch: str(r.head_branch), author: str(obj(r.actor).login) }) });
  }
  return out;
}
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
/** The repos that github rules name. A rule with no repo watches nothing: the poller never lists all of the user's repos. */
export const reposToPoll = (all: AgentRules[]): string[] =>
  [...new Set(all.flatMap((a) => a.rules).filter((r) => r.source === "github" && REPO.test(r.where?.repo ?? "")).map((r) => r.where!.repo!.toLowerCase()))].sort();

const POLL_MS = 60_000;
type Gh = (path: string) => Promise<unknown>;
const ghApi: Gh = async (path) => { const r = await runLater(["gh", "api", path], { timeout: 30_000 }); if (r.code) throw new Error(`gh api ${path}: ${r.err.trim().slice(0, 200) || r.code}`); return JSON.parse(r.out); };
/** One poll of every watched repo. `seen`: per repo, the newest time handed on; a repo seen the first time starts now, so old events never wake anyone. */
export async function pollGithub(rules: AgentRules[], seen: Map<string, number>, handle: (e: AgentEvent) => unknown, gh: Gh = ghApi, now = Date.now()) {
  for (const repo of reposToPoll(rules)) {
    const since = seen.get(repo); if (since === undefined) { seen.set(repo, now); continue; }
    try {
      const evs = githubEvents(repo, await gh(`repos/${repo}/events?per_page=30`), await gh(`repos/${repo}/actions/runs?per_page=10`), since);
      for (const e of evs) handle(e);
      seen.set(repo, Math.max(since, ...evs.map((e) => e.at)));
    } catch (e) { logEvent("warn", "github poll failed", { repo, error: String(e) }); }
  }
}
export function startGithubPoller(rules: () => AgentRules[], handle: (e: AgentEvent) => unknown) {
  if (process.env.AGENTNET_SWEEP === "0" || process.env.AGENTNET_GITHUB_POLL === "0") return;
  const seen = new Map<string, number>(); let busy = false;
  setInterval(() => { if (busy) return; busy = true; void pollGithub(rules(), seen, handle).finally(() => { busy = false; }); }, POLL_MS);
}
