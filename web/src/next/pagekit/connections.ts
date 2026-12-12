// The words of the Connections page: what a connection's state says to the owner. Types: src/net/connections/types.ts.
import type { ConnectionView, Rights, Service } from "../../../../src/net/connections/types";

export const RIGHTS: readonly (readonly [Rights, string])[] = [["read", "Read only"], ["all", "Everything"]];
export const rightsText = (r: Rights) => RIGHTS.find(([k]) => k === r)![1];

/** A sentence from the server's short reason text. */
export const sentence = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? "" : ".") : "");

export function toolsText(c: Pick<ConnectionView, "tools" | "rights">): string {
  const all = c.tools.length, read = c.tools.filter((t) => t.readOnly).length;
  if (!all) return "No tool list yet";
  return c.rights === "read" ? `${read} of ${all} tools can read` : `${all} tool${all === 1 ? "" : "s"}`;
}

/** The status chip, the line under it and whether the owner can repair it with a sign-in. */
export interface Status { tone: "" | "ok" | "warn" | "bad"; word: string; note: string; signIn: boolean }
export function statusOf(c: Pick<ConnectionView, "state" | "reason" | "tools" | "rights">): Status {
  const why = sentence(c.reason ?? "");
  switch (c.state) {
    case "new": return { tone: "", word: "Not signed in", note: "Agents can use it after you sign in.", signIn: true };
    // signed in, but it ends soon and cannot be refreshed
    case "ready": return why ? { tone: "warn", word: "Ends soon", note: why, signIn: true } : { tone: "ok", word: "Signed in", note: toolsText(c), signIn: false };
    case "needs-sign-in": return { tone: "warn", word: "Needs you", note: why || "Sign in again.", signIn: true };
    case "error": return { tone: "bad", word: "Error", note: why || "The service gives a wrong answer.", signIn: true };
  }
}

export const usedText = (u: ConnectionView["usedBy"][number]) => (u.agents > 1 ? `${u.type} (${u.agents} agents)` : u.type);

/** The first free name for a service: its id, then id-2, id-3. */
export function freeName(service: Pick<Service, "id">, taken: readonly string[]): string {
  const base = service.id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28) || "service";
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base}-${n}`;
  return name;
}

/** The sign-in page of the service opens in a new tab: only a web address may. */
export const isWeb = (url: string) => URL.canParse(url) && /^https?:$/.test(new URL(url).protocol);
