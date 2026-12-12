// The owner's credential is not for agents (AGENT-1097). An agent runs as the same OS user, so it can read run/root.token, and under
// a house flag a local call needs no token at all. What it cannot change with a variable is which process calls: the port of a local
// request belongs to a process, and the parents of that process say whether it runs in an agent's session.
// It stops an agent that takes the owner's role by accident or with a cleared variable. It is no wall: see SECURITY.md for what passes.
import type { MiddlewareHandler } from "hono";
import { isLoopbackAddr } from "../core/access";
import { hasSession, isPanelToken, isRootToken, isWriteMethod, loopbackRoot, panelLoginOff } from "../core/auth";
import { bearer, problem, type Env } from "../core/http";
import { inTree } from "./procTree";
import { isDirector } from "./roles";
import { agentByToken, byName } from "./routes";
import { live } from "./store";

const READ_MS = 3000;
/** The output of a system tool; "" when it is missing, fails or hangs: then the call goes through, as it did before this check. */
async function read(tool: string, args: string[]): Promise<string> {
  const bin = Bun.which(tool, { PATH: `${process.env.PATH ?? ""}:/usr/sbin:/usr/bin:/sbin:/bin` });
  if (!bin) return "";
  try { return await new Response(Bun.spawn([bin, ...args], { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: READ_MS }).stdout).text(); } catch { return ""; }
}
/** The agent in whose session a process with this local port runs, or null. The director acts for the owner, and a member is a session
 *  the owner started: both may use the owner's credential. */
async function agentBehind(port: number): Promise<string | null> {
  const agents = live().filter((s) => { const a = byName(s.name); return s.pid && a && !isDirector(a) && a.kind !== "member"; });
  if (!agents.length) return null;
  const [files, table] = await Promise.all([read("lsof", ["-nP", "-a", `-iTCP:${port}`, "-sTCP:ESTABLISHED", "-Fp"]), read("ps", ["-A", "-o", "pid=,ppid="])]);
  const callers = files.split("\n").filter((l) => l.startsWith("p")).map((l) => Number(l.slice(1))).filter((p) => p !== process.pid); // the service holds the other end
  const parent = new Map(table.split("\n").map((l) => l.trim().split(/\s+/).map(Number) as [number, number]));
  return agents.find((s) => callers.some((p) => inTree(p, [s.pid!], (x) => parent.get(x) ?? null)))?.name ?? null;
}
/** A page tells its own stream what it shows (stream.ts). It changes nothing, so it counts as a read: an agent with a browser can look at the page. */
const READS = /\/(agentnet|panel)\/watch$/;
/** On every API route, ahead of the credential checks: only a local call that claims the owner's role is looked at. */
export const ownerCaller: MiddlewareHandler<Env> = async (c, next) => {
  const t = bearer(c), flagged = (panelLoginOff() || loopbackRoot()) && isWriteMethod(c.req.method) && !READS.test(c.req.path) && !hasSession(c);
  const claims = t && (isRootToken(t) || isPanelToken(t)) ? true : t && agentByToken(t) ? false : flagged;
  if (!claims) return next();
  const peer = (c.env as { requestIP?: (r: Request) => { address: string; port: number } | null } | undefined)?.requestIP?.(c.req.raw);
  const who = peer && isLoopbackAddr(peer.address) ? await agentBehind(peer.port) : null;
  if (who) return problem(c, 403, "Forbidden", `this call comes from the session of ${who}: an agent does not use the owner's credential. Use the agentnet tools or the agent's own token (AGENTNET_TOKEN_FILE), or ask the boss`, { rule: "agent-as-owner" });
  return next();
};
