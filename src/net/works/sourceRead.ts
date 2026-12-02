// Source reads (docs/plans/sidekick-plan.md 1.5): a source asks for one read-only MCP tool call, and a live session whose plugin has
// that provider's connector makes it, with no model. The ask rides on that agent's long-poll (`sourceReads` in the /poll answer)
// and the answer comes back on POST /agentnet/source-read. With AGENTNET_SOURCE_FIXTURES set, reads answer from files instead
// (`<dir>/<fileKey>/<node id, ":" as "-">.xml|.png`): the demo and verifier data when no connector is signed in.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readersOf } from "../linkCards";
import { setReadDoor, type ReadDoor } from "../sources/index";

export const READ_MS = 20_000;
/** A screenshot answer is base64: the read route takes more than the agent API's usual 64 KB. */
export const ANSWER_MAX = 16 * 1024 * 1024;
/** The body of POST /source-read, or {} when it is too large or not JSON. */
export async function readAnswer(c: { req: { text(): Promise<string> } }): Promise<unknown> {
  try { const t = await c.req.text(); return t.length > ANSWER_MAX ? {} : JSON.parse(t); } catch { return {}; }
}
const MAX_ASKS = 10;
interface Ask { id: string; provider: string; tool: string; args: Record<string, unknown> }
const capable = new Set<string>(); // agent names whose plugin said hello with caps "source-read"
const asks = new Map<string, Ask[]>();
const waiting = new Map<string, { done: (v: unknown) => void; fail: (e: Error) => void; agent: string }>();
let waker: (name: string) => void = () => {};
let seq = 0;

export const setSourceWaker = (fn: (name: string) => void) => { waker = fn; };
export function setSourceCapable(name: string, on: boolean) { if (on) capable.add(name); else { capable.delete(name); asks.delete(name); } }
export const sourceReady = (name: string) => !!asks.get(name)?.length;
/** What the /poll answer carries: the reads this session should make. */
export function sourceTake(name: string): Ask[] | null { const a = asks.get(name) ?? []; asks.delete(name); return a.length ? a : null; }
/** POST /agentnet/source-read {id, ok, result | error}: only the agent that was asked may answer. */
export function sourcePosted(name: string, raw: unknown): boolean {
  const b = (raw && typeof raw === "object" ? raw : {}) as { id?: unknown; ok?: unknown; result?: unknown; error?: unknown };
  const w = typeof b.id === "string" ? waiting.get(b.id) : undefined;
  if (!w || w.agent !== name) return false;
  waiting.delete(b.id as string);
  if (b.ok === true) w.done(b.result); else w.fail(new Error(typeof b.error === "string" ? b.error.slice(0, 200) : "the read failed"));
  return true;
}

export const liveDoor: ReadDoor = (provider, tool, args) => {
  const who = readersOf(provider).find((r) => capable.has(r.name));
  if (!who) return Promise.reject(new Error("source not reachable: no running agent has the connector"));
  const ask: Ask = { id: `sr${Date.now().toString(36)}${(seq++).toString(36)}`, provider, tool, args };
  const q = asks.get(who.name) ?? asks.set(who.name, []).get(who.name)!;
  q.push(ask); if (q.length > MAX_ASKS) q.shift();
  return new Promise((done, fail) => {
    const t = setTimeout(() => { waiting.delete(ask.id); fail(new Error("source not reachable: the read timed out")); }, READ_MS);
    waiting.set(ask.id, { agent: who.name, done: (v) => { clearTimeout(t); done(v); }, fail: (e) => { clearTimeout(t); fail(e); } });
    waker(who.name);
  });
};

/** Reads from files: metadata as text, a screenshot as an image block, like the connector answers. */
export const fixtureDoor = (dir: string): ReadDoor => async (_provider, tool, args) => {
  const file = String(args.fileKey ?? ""), node = String(args.nodeId ?? "").replace(":", "-");
  if (!/^[A-Za-z0-9]{1,64}$/.test(file) || !/^[\w-]{1,40}$/.test(node)) throw new Error("source not reachable: bad fixture address");
  const base = join(dir, file, node);
  if (tool === "get_metadata" && existsSync(base + ".xml")) return { content: [{ type: "text", text: readFileSync(base + ".xml", "utf8") }] };
  if (tool === "get_screenshot" && existsSync(base + ".png")) return { content: [{ type: "image", mimeType: "image/png", data: readFileSync(base + ".png").toString("base64") }] };
  throw new Error("source not reachable: no fixture for this frame");
};

/** Called once by the agent routes when the service starts: reads go through live sessions, or files when fixtures are set. */
export function installReadDoor(env = process.env) { const f = env.AGENTNET_SOURCE_FIXTURES; setReadDoor(f ? fixtureDoor(f) : liveDoor); }

/** Tests only. */
export function sourceReadReset() { capable.clear(); asks.clear(); for (const w of waiting.values()) w.fail(new Error("reset")); waiting.clear(); }
