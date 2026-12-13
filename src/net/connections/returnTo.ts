// Where a service sends the browser back after a sign-in (AGENT-1170). Loopback opens only on agentnet's own computer, so a sign-in from
// a phone returns to agentnet's own https address when there is one: the fixed one the owner saved (config/connections.json
// `returnAddress`), else the origin of the page that started the sign-in, when that request really came from it. Else loopback, and the
// owner pastes the address. The one-time `state` of the sign-in stays the proof on every address (oauth.ts).
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "hono";
import { dir, PORT } from "../../core/config";

export const CALLBACK = "/connections/callback";
/** The return address on this computer: a service may send the browser to loopback over plain http. */
export const LOOPBACK = `http://127.0.0.1:${PORT}${CALLBACK}`;
const FILE = () => join(dir("config"), "connections.json");
const PROBE_MS = 2 * 60_000;

/** An https origin with no path, query or fragment (a last "/" is fine), as its origin. Else null. */
export function httpsOrigin(x: unknown): string | null {
  if (typeof x !== "string" || !URL.canParse(x.trim())) return null;
  const u = new URL(x.trim());
  return u.protocol === "https:" && !u.username && !u.password && u.pathname === "/" && !u.search && !u.hash ? u.origin : null;
}

const readFile = (): Record<string, unknown> => { try { const j: unknown = JSON.parse(readFileSync(FILE(), "utf8")); return j && typeof j === "object" ? j as Record<string, unknown> : {}; } catch { return {}; } };
/** The owner's one https address of this agentnet, or null (the default). */
export const fixedReturn = (): string | null => httpsOrigin(readFile().returnAddress);
function saveFixed(origin: string | null) {
  const { returnAddress: _, ...rest } = readFile(), tmp = `${FILE()}.tmp`;
  mkdirSync(dir("config"), { recursive: true });
  writeFileSync(tmp, `${JSON.stringify(origin ? { ...rest, returnAddress: origin } : rest, null, 2)}\n`);
  renameSync(tmp, FILE());
}

/** The origin of the page that started a sign-in, when it is https and the browser's own Origin and Host of this request say the same. */
export function pageOrigin(c: Context, asked: unknown): string | null {
  const o = httpsOrigin(asked);
  return o && o === c.req.header("origin") && new URL(o).host === c.req.header("host")?.toLowerCase() ? o : null;
}
/** The origin a sign-in tries first: the fixed one, else the page's own (`pageOrigin`), else none (loopback). */
export const firstOrigin = (page: string | null): string | null => fixedReturn() ?? page;
export const returnAt = (origin: string | null): string => (origin ? `${origin}${CALLBACK}` : LOOPBACK);
/** The origin of a return address that is not loopback, for the button back to agentnet. */
export const ownOrigin = (returnTo: string): string | null => (returnTo === LOOPBACK ? null : new URL(returnTo).origin);

// ---- the check that an address opens this agentnet --------------------------------------------------------------------------

/** One-time words that only this server knows, and the host where a browser asked for them. No secret: they unlock nothing. */
const probes = new Map<string, { until: number; seen?: string }>();
function newProbe(): string {
  for (const [k, p] of probes) if (p.until < Date.now()) probes.delete(k);
  const probe = randomBytes(24).toString("base64url");
  probes.set(probe, { until: Date.now() + PROBE_MS });
  return probe;
}

/** GET /connections/here?probe= (oauth.ts callbackRoute): the browser opened this agentnet under `host`. The page's own CSP lets it
 *  reach no other origin, so the check is a real visit in a tab, which also proves that this browser trusts the address. */
export function seeProbe(probe: string, host: string | undefined): boolean {
  const p = probes.get(probe);
  if (!p || p.until < Date.now()) return false;
  p.seen = host?.toLowerCase();
  return true;
}

/** The owner's side: read, check and save the fixed address. Throws a text for the owner. */
export const returnSetting = {
  get: () => ({ address: fixedReturn() }),
  probe: () => ({ probe: newProbe() }),
  put(address: unknown, probe: unknown): { address: string | null } {
    if (address === null || address === "") { saveFixed(null); return { address: null }; }
    const o = httpsOrigin(address);
    if (!o) throw new Error("the address must start with https:// and have no path, like https://agentnet.example");
    const p = typeof probe === "string" ? probes.get(probe) : undefined;
    if (!p || p.until < Date.now() || p.seen !== new URL(o).host) throw new Error(`agentnet did not answer at ${o}. Open that address in this browser, then save again`);
    probes.delete(probe as string);
    saveFixed(o);
    return { address: o };
  },
};
