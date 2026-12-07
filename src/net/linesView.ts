// Step 8b: read views of the lines for root and the panel (docs/internal/one-folder/SPEC-step8b-picks.md §6), and the panel routes
// job 8c's Lines view calls. Panel auth: a panel or root token, a login cookie or loopback sees everything; an agent token reads
// without root fields and gets 403 when it asks for them. Writes (/agentnet-panel/ prefix) are root-only through mount.ts isPanelWrite.
import type { Hono } from "hono";
import { problem, type Env } from "../core/http";
import { audit } from "../core/logger";
import { activateLine, allLines, ewma, forkLine, linesOn, readLine, retireLine, rewardOf, type LineJson } from "./lines";
import { approveProposal, listProposals, proposalsOf, rejectProposal } from "./proposals";
import { bad, body } from "./routes";
import { scoreDb } from "./scores";

type JobRow = { gen: number; job_id: number; closed_at: number; grade: number; provisional: number; verified: number; done: number; rework: number };
const jobsOfLine = (line: string) => scoreDb().query("SELECT gen, job_id, closed_at, grade, provisional, verified, done, rework FROM job_scores WHERE agent = ? AND grade IS NOT NULL ORDER BY closed_at, id").all(line) as JobRow[];
const r2 = (x: number | null) => (x == null ? null : Math.round(x * 100) / 100);

export interface LineRow { line: string; role: string; status: LineJson["status"]; current: number; baseline: number | null; parent: string | null; jobs: number; lastReward: number | null; lastPick: number | null }
/** One row per line, by role then name. Each table is read once: a query per line held the service loop (G613). */
export function linesList(): LineRow[] {
  const graded = scoreDb().query("SELECT agent, gen, job_id, closed_at, grade, provisional, verified, done, rework FROM job_scores WHERE grade IS NOT NULL ORDER BY closed_at, id").all() as (JobRow & { agent: string })[];
  const jobsBy = Map.groupBy(graded, (j) => j.agent);
  const picks = scoreDb().query("SELECT chosen, MAX(ts) AS ts FROM picks WHERE kind = 'line' GROUP BY chosen").all() as { chosen: string | null; ts: number }[];
  const pickBy = new Map(picks.map((p) => [p.chosen, p.ts]));
  return allLines().map(({ line, json }) => {
    const jobs = jobsBy.get(line) ?? [], last = jobs.at(-1);
    return { line, role: json.role, status: json.status, current: json.current, baseline: json.baseline, parent: json.parent, jobs: jobs.length, lastReward: last ? rewardOf(last) : null, lastPick: pickBy.get(line) ?? null };
  }).sort((a, b) => a.role.localeCompare(b.role) || a.line.localeCompare(b.line, undefined, { numeric: true }));
}

export interface PickView { id: number; ts: number; chosen: string | null; prob: number | null; p: number | null; fallback: boolean; candidates: { line: string; n: number; mean: number | null; p?: number }[] }
/** The last `n` line picks of the line's role where this line was a candidate. */
function picksFor(line: string, role: string, n = 50): PickView[] {
  const rows = scoreDb().query("SELECT id, ts, chosen, prob, candidates_json FROM picks WHERE kind = 'line' AND role = ? ORDER BY id DESC LIMIT 500").all(role) as { id: number; ts: number; chosen: string | null; prob: number | null; candidates_json: string | null }[];
  const out: PickView[] = [];
  for (const r of rows) {
    let cands: PickView["candidates"] = []; try { cands = JSON.parse(r.candidates_json ?? "[]"); } catch { /* bad row */ }
    if (!Array.isArray(cands) || !cands.some((c) => c?.line === line)) continue;
    out.push({ id: r.id, ts: r.ts, chosen: r.chosen, prob: r.prob, p: cands.find((c) => c.line === line)?.p ?? null, fallback: r.prob == null, candidates: cands });
    if (out.length >= n) break;
  }
  return out;
}

/** A line's detail: the line file, the reward series, its picks, and (root only) the proposals. */
export function lineDetail(line: string, root: boolean) {
  const json = readLine(line); if (!json) return null;
  const rewards: number[] = [];
  const baselineSeries = jobsOfLine(line).map((j) => { const r = rewardOf(j); rewards.push(r); return { gen: j.gen, job: j.job_id, at: j.closed_at, reward: r, baseline: r2(ewma(rewards)) }; });
  // proposals are root fields (they carry what an agent asked for); the files list holds paths and sizes only
  return { name: line, line: json, baselineSeries, picks: picksFor(line, json.role), ...(root ? { proposals: proposalsOf(line) } : {}) };
}

/** Panel routes: GET list and detail, proposals; POST approve/reject and retire/fork/activate (root-only by the /agentnet-panel/ prefix). */
export function linesPanelRoutes(api: Hono<Env>) {
  const isRootCred = (c: { get: (k: "auth") => Env["Variables"]["auth"] }) => c.get("auth") !== "agent";
  api.get("/agentnet-panel/lines", (c) => c.json({ on: linesOn(), lines: linesList() })); // on: AGENTNET_LINES, so the panel can say "lines are off"
  api.get("/agentnet-panel/lines/proposals", (c) => {
    if (!isRootCred(c)) return problem(c, 403, "Forbidden", "root only");
    const st = c.req.query("status"); return c.json({ proposals: listProposals(st === "pending" || st === "approved" || st === "rejected" ? st : undefined) });
  });
  api.get("/agentnet-panel/lines/:line", (c) => {
    const root = isRootCred(c);
    if (c.req.query("include") === "root" && !root) return problem(c, 403, "Forbidden", "root fields are root only");
    const d = lineDetail(c.req.param("line") ?? "", root); return d ? c.json({ ...d, root }) : problem(c, 404, "Not Found", "no such line");
  });
  api.post("/agentnet-panel/lines/proposals/:id/:op{approve|reject}", async (c) => {
    const id = c.req.param("id"), op = c.req.param("op") as "approve" | "reject", b = await body(c as never);
    try {
      const out = op === "approve" ? approveProposal(id, b) : rejectProposal(id, b);
      if ("error" in out) return out.status === 422 ? bad(c as never, out.error) : problem(c, out.status, out.status === 404 ? "Not Found" : "Conflict", out.error);
      audit(c.get("actor"), `agentnet.proposal.${op}`, id, "ok", c.get("trace"), { line: out.ok.line, kind: out.ok.kind, applied: out.ok.applied ?? "" });
      return c.json({ proposal: out.ok });
    } catch (e) { return problem(c, 409, "Conflict", `agentnet: ${(e as Error).message}`); }
  });
  api.post("/agentnet-panel/lines/:line/:op{retire|fork|activate}", async (c) => {
    const line = c.req.param("line"), op = c.req.param("op"), b = await body(c as never);
    if (!readLine(line)) return problem(c, 404, "Not Found", "no such line");
    try {
      const out = op === "retire" ? retireLine(line, `owner: ${typeof b.reason === "string" && b.reason.trim() ? b.reason.trim().slice(0, 200) : "retired from the panel"}`)
        : op === "fork" ? forkLine(line, typeof b.as === "string" && /^[a-z0-9][a-z0-9-]{1,39}$/.test(b.as) ? b.as : undefined) : { changed: activateLine(line) };
      audit(c.get("actor"), `agentnet.line.${op}`, line, "ok", c.get("trace"), {});
      return c.json({ ...out, line: readLine(line) });
    } catch (e) { return problem(c, 409, "Conflict", `agentnet: ${(e as Error).message}`); }
  });
}
