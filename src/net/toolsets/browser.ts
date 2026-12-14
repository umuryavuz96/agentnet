// The `browser` tool set (docs/research/agentnet-builtin-toolsets.md sections 3 and 4): Playwright MCP's own tools, proxied. One child
// `@playwright/mcp` per agent and browser, started at the first call with the agent's own token in its env (never on a command line),
// pointed at the gate (browser/gate.ts), closed when idle or when the agent lets go. The gate stays the boundary: it checks the token,
// the sites and the tabs as for any client. The agent sees each browser as its owner's label, a short slug; the browser id stays here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HOST, PORT } from "../../core/config";
import { BASIC_ENV, namedIn, readDef } from "../agentEnv";
import { getBrowser } from "../browser/store";
import { setupFileOf } from "./setupOf";
import { StdioMcp } from "./stdioMcp";
import type { Block, Caller, ToolAnswer, ToolDef, Toolset } from "./registry";

type Json = Record<string, unknown>;
const SNAP = JSON.parse(readFileSync(join(import.meta.dir, "browser-tools.json"), "utf8")) as { version: string; tools: ToolDef[] };
/** The pinned version: a new one changes names or schemas only with a new snapshot (browser-tools.json). */
export const PLAYWRIGHT_MCP = `@playwright/mcp@${SNAP.version}`;
const ACCOUNT = "browser_account", IDLE_MS = 10 * 60_000, POOL_MAX = 16;
const uniq = <T>(l: T[]) => [...new Set(l)];

let program = (): string[] => ["npx", "-y", PLAYWRIGHT_MCP];
let gate = (browser: string) => `ws://${HOST}:${PORT}/browsers/${browser}/cdp`;
/** Tests: the program in place of Playwright MCP (a fake MCP server), and the gate's address (a fake CDP server). */
export function configureBrowserSet(o: { program?: () => string[]; gate?: (browser: string) => string }): void { if (o.program) program = o.program; if (o.gate) gate = o.gate; }

// ---- accounts: the agent's browsers as slugs of their owner's labels ----

/** Slugs for labels: lower case, [a-z0-9-], at most 20 characters; empty gives the id; a clash in one list gets -2, -3. */
export function slugs(items: { id: string; label: string }[]): Record<string, string> {
  const out: Record<string, string> = {}, seen = new Set<string>();
  for (const { id, label } of items) {
    const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 20).replace(/-+$/, "") || id;
    let s = base; for (let n = 2; seen.has(s); n++) s = `${base.slice(0, 20 - String(n).length - 1)}-${n}`;
    seen.add(s); out[id] = s;
  }
  return out;
}
/** The agent's browsers now, from its setup, each with its slug. Empty for no setup or a broken one. */
function accountsOf(agentId: string): { browser: string; slug: string }[] {
  const f = setupFileOf(agentId); if (!f) return [];
  let ids: string[] = []; try { ids = uniq(namedIn(readDef(f)).map((x) => x.browser)); } catch { return []; }
  const s = slugs(ids.map((id) => ({ id, label: getBrowser(id)?.label ?? "" })));
  return ids.map((browser) => ({ browser, slug: s[browser]! }));
}
/** The selection of each agent: kept here, never in a file the agent can write. */
const CHOSEN = new Map<string, string>();
const listText = (acc: { slug: string }[]) => acc.map((a) => a.slug).join(", ");
const fail = (text: string): ToolAnswer => ({ content: [{ type: "text", text }], isError: true });

// ---- the child pool ----
interface Child { mcp: StdioMcp; agentId: string; browser: string; last: number; timer: ReturnType<typeof setTimeout> }
const POOL = new Map<string, Child>();
const keyOf = (agentId: string, browser: string) => `${agentId}\n${browser}`;
/** The command line of a child: the program and the gate's address. Never a token. */
export const childArgs = (_agentId: string, browser: string) => [...program(), "--cdp-endpoint", gate(browser)];
function envOf(token: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of BASIC_ENV) if (process.env[k] !== undefined) env[k] = process.env[k]!;
  env.PLAYWRIGHT_MCP_CDP_HEADERS = `Authorization: Bearer ${token}`;
  return env;
}
async function closeChild(key: string) { const c = POOL.get(key); if (!c) return; POOL.delete(key); clearTimeout(c.timer); await c.mcp.close(); }
function childOf(agentId: string, browser: string, token: string): Child {
  const key = keyOf(agentId, browser), had = POOL.get(key);
  if (had && !had.mcp.closed) { had.last = Date.now(); had.timer.refresh(); return had; }
  if (had) void closeChild(key);
  if (POOL.size >= POOL_MAX) { const old = [...POOL.entries()].sort((a, b) => a[1].last - b[1].last)[0]; if (old) void closeChild(old[0]); }
  const c: Child = { mcp: new StdioMcp(childArgs(agentId, browser), envOf(token)), agentId, browser, last: Date.now(), timer: setTimeout(() => void closeChild(key), IDLE_MS) };
  c.timer.unref?.();
  POOL.set(key, c);
  return c;
}
export const liveChildren = (agentId: string) => [...POOL.values()].filter((c) => c.agentId === agentId).length;
/** Close every child of an agent; with `keep`, only those of browsers not in it (a browser left the setup). */
export async function release(agentId: string, keep?: readonly string[]): Promise<void> {
  for (const [k, c] of [...POOL]) if (c.agentId === agentId && !keep?.includes(c.browser)) await closeChild(k);
  if (!keep || !keep.includes(CHOSEN.get(agentId) ?? "")) CHOSEN.delete(agentId);
}
export async function closeAll(): Promise<void> { for (const k of [...POOL.keys()]) await closeChild(k); CHOSEN.clear(); }

// ---- the set ----
const ACCOUNT_PARAM = { type: "string", description: "the account to use for this call (a name from browser_account); optional" };
const withAccount = (t: ToolDef): ToolDef => {
  const s = t.inputSchema as Json, props = (s.properties ?? {}) as Json;
  return { ...t, inputSchema: { ...s, type: "object", properties: { ...props, account: ACCOUNT_PARAM } } };
};
const ACCOUNT_TOOL: ToolDef = {
  name: ACCOUNT, readOnly: false, deferred: true,
  description: "The browser accounts you may use. No `use`: lists them and says which one is selected. With `use`: selects that account for your next browser calls.",
  inputSchema: { type: "object", properties: { use: { type: "string", description: "the account to select" } } },
};
const blocksOf = (r: Json): Block[] => ((r.content ?? []) as Json[]).flatMap((b): Block[] => b?.type === "text" && typeof b.text === "string" ? [{ type: "text", text: b.text }]
  : b?.type === "image" && typeof b.data === "string" ? [{ type: "image", data: b.data, mimeType: String(b.mimeType ?? "image/png") }] : []);

export const browserSet: Toolset = {
  name: "browser",
  names: [...SNAP.tools.map((t) => t.name), ACCOUNT],
  offered: (a: Caller) => accountsOf(a.id).length > 0,
  tools: (a: Caller) => [...SNAP.tools.map(withAccount), ...(accountsOf(a.id).length > 1 ? [ACCOUNT_TOOL] : [])],
  async call(a: Caller, tool: string, args: Json): Promise<ToolAnswer> {
    const acc = accountsOf(a.id), named = (s: unknown) => acc.find((x) => x.slug === s);
    const chosen = acc.find((x) => x.browser === CHOSEN.get(a.id));
    if (tool === ACCOUNT) {
      if (args.use === undefined) return { content: [{ type: "text", text: `Accounts: ${listText(acc)}. Selected: ${chosen?.slug ?? "none"}.` }] };
      const x = named(args.use); if (!x) return fail(`No account ${String(args.use)}. Accounts: ${listText(acc)}.`);
      CHOSEN.set(a.id, x.browser); return { content: [{ type: "text", text: `Selected: ${x.slug}.` }] };
    }
    const { account, ...rest } = args;
    let use = acc.length === 1 ? acc[0] : chosen;
    if (account !== undefined && acc.length > 1) { use = named(account); if (!use) return fail(`No account ${String(account)}. Accounts: ${listText(acc)}. Call browser_account with one of them, or pass account.`); }
    if (!use) return fail(`Two or more accounts are set up: ${listText(acc)}. Call browser_account with one of them, or pass account.`);
    if (!a.token) return fail("agentnet: this call carries no agent token");
    try {
      const r = await childOf(a.id, use.browser, a.token).mcp.call(tool, rest);
      return { content: blocksOf(r), ...(r.isError === true ? { isError: true } : {}) };
    } catch (e) { return fail(`The browser tool failed: ${(e as Error).message}`); }
  },
  release: (agentId) => release(agentId, accountsOf(agentId).map((x) => x.browser)), // only the browsers that left the setup
};
