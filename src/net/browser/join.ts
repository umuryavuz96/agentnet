// The agents' browser joined to the setups (AGENT-1113 job 5). A type's setup names browsers apart from its connections:
// `"browser": ["<service>", "<browser>/<service>"]` (agentEnv.ts). Here the gate (gate.ts) learns who may use which browser and sites,
// the way out learns each browser's whole list, an agent's "sign in with" address becomes a question for the owner, and a host that a
// page needs and that is on no list becomes one line for the owner per service. Everything is read at each call: a change counts at once.
import { db } from "../../core/db";
import { logEvent } from "../../core/logger";
import { namedIn, readDef } from "../agentEnv";
import { NOTICE_FROM } from "../mapPanel";
import { setNeed } from "../needs";
import { enqueueMessage, type AgentRow } from "../routes";
import { browserService } from "../connections/store";
import type { BrowserGrants } from "./gate";
import { matches, noticeAddress, openSignIn } from "./signin";
import { getBrowser, mustBrowser, updateBrowser } from "./store";
import { BrowserError, type BrowserEntry, type BrowserRecord, type SignInView } from "./types";
import { hostIn, type BrowserReach } from "./wayout";

export { namedIn };
const uniq = (l: string[]) => [...new Set(l)];
const byId = (id: string) => db().query("SELECT * FROM agents WHERE id = ?").get(id) as AgentRow | null;
const hostOf = (u: string | null | undefined): string | null => { try { const x = new URL(String(u ?? "")); return /^https?:$/.test(x.protocol) ? x.hostname.toLowerCase() : null; } catch { return null; } };

/** The setup file of an agent row, or null (no setup of its own). */
function setupOf(agentId: string): string | null {
  const r = db().query("SELECT env_def FROM agents WHERE id = ?").get(agentId) as { env_def: string | null } | null;
  try { return (JSON.parse(r?.env_def ?? "null") as { def?: string } | null)?.def ?? null; } catch { return null; }
}
/** The services that an agent's setup names in `browser`; none for a broken setup. */
function servicesOf(agentId: string, browser: string): string[] {
  const f = setupOf(agentId); if (!f) return [];
  try { return namedIn(readDef(f)).filter((x) => x.browser === browser).map((x) => x.service); } catch { return []; }
}
/** A service's entry in this browser: the library's, else a typed address of this browser. */
export const entryOf = (rec: BrowserRecord | null, service: string): BrowserEntry | null => browserService(service)?.browser ?? rec?.addresses?.[service] ?? null;
const labelOf = (service: string) => browserService(service)?.label ?? service;
/** The services of a browser: those it holds a sign-in or a typed address of. */
const servicesIn = (rec: BrowserRecord) => uniq([...Object.keys(rec.services ?? {}), ...Object.keys(rec.addresses ?? {})]);

/** The whole list of one browser for the way out and the gate's guard. */
export function reachOf(browser: string): BrowserReach {
  const rec = getBrowser(browser);
  if (!rec) return { sites: [], helpers: [], asks: [] };
  const sites: string[] = [], helpers: string[] = [], asks: string[] = [];
  for (const s of servicesIn(rec)) {
    const e = entryOf(rec, s); if (!e) continue;
    sites.push(...e.sites); asks.push(...(e.asks ?? [])); helpers.push(...(e.helpers ?? []));
    for (const u of [e.start, e.check, rec.services?.[s]?.signedOutAt]) { const h = hostOf(u); if (h) sites.push(h); } // agentnet's own check page goes through the way out
  }
  for (const l of Object.values(rec.helpers ?? {})) helpers.push(...l);
  return { sites: uniq(sites), helpers: uniq(helpers), asks: uniq(asks) };
}

// ---- questions: an agent's tab at a "sign in with" address -------------------------------------------------------------------

/** An open question to the owner. `url` stays on the server: it can hold the site's own state. */
interface Ask { id: string; agentId: string; agent: string; browser: string; service: string; label: string; address: string; url: string; at: number }
export type AskView = Omit<Ask, "agentId" | "url">;
const asks = new Map<string, Ask>();
let nextAsk = 0, opener: (browser: string, body: Record<string, unknown>) => Promise<SignInView> = openSignIn;
/** Tests: a stand-in for the sign-in window. undefined puts back the real one. */
export function configureJoin(o: { openSignIn?: (browser: string, body: Record<string, unknown>) => Promise<SignInView> }): void { opener = o.openSignIn ?? openSignIn; }

const ASK_TODO = { action: "Open Connections and answer the question: Allow or No.", button: "open-connections" as const };
/** Tell an agent one plain sentence from agentnet. */
function tell(agentId: string, subject: string, text: string) { const to = byId(agentId); if (to) enqueueMessage(NOTICE_FROM, to, text, "info", null, subject); }

function ask(agentId: string, browser: string, address: string, url?: string): void {
  const full = url ?? `https://${address}`, rec = getBrowser(browser), name = byId(agentId)?.name;
  if (!rec || !name) return;
  const service = servicesIn(rec).find((s) => entryOf(rec, s)?.asks?.some((p) => { try { return matches(p, full); } catch { return false; } }));
  if (!service || [...asks.values()].some((a) => a.agentId === agentId && a.browser === browser && a.address === address)) return;
  const a: Ask = { id: String(++nextAsk), agentId, agent: name, browser, service, label: labelOf(service), address, url: full, at: Date.now() };
  asks.set(a.id, a);
  setNeed(agentId, "browser-ask", address, { ...ASK_TODO, why: `${name} wants to sign in to ${hostOf(full) ?? address} with your ${a.label} account.` });
  logEvent("info", "browser sign-in question", { browser, service, agent: name });
}
export const listAsks = (): AskView[] => [...asks.values()].map(({ agentId: _, url: __, ...v }) => v);
/** The owner's answer. No: the tab stays stopped and the agent hears it. Allow: the sign-in window opens at that address; the owner
 *  presses the button in it. A window that cannot open (one is open already) keeps the question. */
export async function answerAsk(id: string, answer: "allow" | "no"): Promise<{ ask: AskView; signIn?: SignInView }> {
  const a = asks.get(id);
  if (!a) throw new BrowserError(`no open question ${id}`, 404);
  const host = hostOf(a.url) ?? a.address;
  let signIn: SignInView | undefined;
  if (answer === "allow") signIn = await opener(a.browser, { service: a.service, at: a.url });
  asks.delete(id);
  setNeed(a.agentId, "browser-ask", a.address, null, "check");
  if (answer === "no") tell(a.agentId, `no sign-in at ${host}`, `The owner said no: do not sign in at ${host} with the ${a.label} account. That page stays stopped. Tell your boss if your task needs it.`);
  else tell(a.agentId, `sign-in at ${host} allowed`, `The owner allowed the sign-in at ${host} with the ${a.label} account and signs in in a window now. Open the page again in a minute.`);
  logEvent("info", "browser sign-in question answered", { browser: a.browser, service: a.service, answer });
  const { agentId: _, url: __, ...view } = a;
  return { ask: view, ...(signIn ? { signIn } : {}) };
}

// ---- hosts that a page needs and that are on no list --------------------------------------------------------------------------

/** An agent's page loaded from a host on no list of its browser. One open question per service collects such hosts. A page of agentnet's
 *  own check never comes here, and nothing here adds a host to a list: only the owner's Allow does. */
function missing(agentId: string, browser: string, url: string, referer?: string): void {
  const host = hostOf(url), rec = getBrowser(browser), name = byId(agentId)?.name;
  if (!host || !rec || !name) return;
  const r = reachOf(browser);
  if (hostIn([...r.sites, ...r.helpers], host)) return; // on the list: another agent's site, not a missing helper
  const mine = servicesOf(agentId, browser), from = hostOf(referer);
  const service = (from && mine.find((s) => hostIn(entryOf(rec, s)?.sites ?? [], from))) || mine[0];
  if (!service || rec.blocked?.[service]?.includes(host)) return;
  const q = rec.missing?.[service];
  if (q?.hosts.includes(host)) return;
  updateBrowser(browser, { missing: { ...rec.missing, [service]: q ? { ...q, hosts: [...q.hosts, host] } : { hosts: [host], agent: name, at: Date.now() } } });
  logEvent("info", "browser host on no list", { browser, service, host: host.slice(0, 120), agent: name });
}
/** The owner's answer for all hosts of one service's question: Allow puts them in its helpers, No keeps them off for good. */
export function answerHosts(browser: string, service: string, answer: "allow" | "no"): BrowserRecord {
  const rec = mustBrowser(browser), q = rec.missing?.[service];
  if (!q) throw new BrowserError(`no question about hosts of ${service} in the browser ${browser}`, 404);
  const { [service]: _, ...rest } = rec.missing!, key = answer === "allow" ? "helpers" : "blocked", was = rec[key] ?? {};
  logEvent("info", "browser hosts answered", { browser, service, answer, hosts: q.hosts.length });
  return updateBrowser(browser, { missing: rest, [key]: { ...was, [service]: uniq([...(was[service] ?? []), ...q.hosts]) } });
}

// ---- sign-in pages on another host: an agent's tab passes them, never stays --------------------------------------------------

/** A sign-in page of the agent's own services in this browser: the hosts of `start` and `signedOutAt`, but never an `asks` or `refused`
 *  address. The tab may pass it (a session renewal goes there and back); it is no site of the agent. */
function passes(agentId: string, browser: string, url: string): boolean {
  const host = hostOf(url), rec = getBrowser(browser);
  if (!host || !rec) return false;
  let ok = false;
  for (const s of servicesOf(agentId, browser)) {
    const e = entryOf(rec, s); if (!e) continue;
    if ([...(e.asks ?? []), ...(e.refused ?? [])].some((p) => { try { return matches(p, url); } catch { return false; } })) return false;
    if ([e.start, rec.services?.[s]?.signedOutAt].some((u) => hostOf(u) === host)) ok = true;
  }
  return ok;
}
/** The tab stayed on a sign-in page (the gate blanked it): check the sign-in there, and tell the agent in one sentence. */
async function lingered(agentId: string, browser: string, url: string): Promise<void> {
  const host = hostOf(url) ?? "a sign-in page";
  const states = await noticeAddress(browser, url).catch(() => null);
  const lost = Object.entries(states ?? {}).filter(([, s]) => s === "needs-sign-in").map(([s]) => labelOf(s));
  if (lost.length) tell(agentId, `sign-in lost: ${lost.join(", ")}`, `Your page went to the sign-in page at ${host} and stayed there: the sign-in at ${lost.join(", ")} is lost. agentnet closed the page and asks the owner to sign in again. Wait, then open the page again.`);
  else tell(agentId, `page closed at ${host}`, `Your page went to the sign-in page at ${host} and stayed there. Only the owner signs in, so agentnet closed the page. Open the page again; when it stops there again, tell your boss.`);
  logEvent("info", "browser tab stayed on a sign-in page", { browser, host: host.slice(0, 120), lost: lost.length });
}

/** Who may use which browser, from the setups (server.ts gives it to the gate). */
export const setupBrowserGrants: BrowserGrants = {
  sites(agentId, browser) {
    const rec = getBrowser(browser), named = servicesOf(agentId, browser);
    const sites = uniq(named.flatMap((s) => entryOf(rec, s)?.sites ?? [])).sort();
    return sites.length ? sites : null;
  },
  reach: reachOf,
  ask,
  missing,
  passes,
  lingered: (agentId, browser, url) => void lingered(agentId, browser, url),
};
