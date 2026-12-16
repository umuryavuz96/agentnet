// The accounts of one provider on Connections (AGENT-1261): the row data of ProviderSection.vue and AccountRow.vue.
// Nothing here names a provider: the label, the mark and the words come from the answer.
import type { ProviderView } from "../../../../src/net/connections/providers";

/** One account of a provider: its id is the name the owner chose; `label` is the signed-in account word, read live (the id is the name). */
export interface AccountView { id: string; connected: boolean | null; label: string | null; agents: number }
/** A provider's answer with its accounts (GET /v1/connections/providers). */
export type ProviderAccountsView = ProviderView & { accounts: AccountView[] };
export type Tone = "ok" | "warn" | "bad" | "";

/** The chip of one account. A program the service cannot find wins over the sign-in, as for the provider badge. */
export function chipOf(a: Pick<AccountView, "connected">, missing?: string | null): { tone: Tone; word: string } {
  if (missing) return { tone: "bad", word: "Missing program" };
  if (a.connected === true) return { tone: "ok", word: "Connected" };
  if (a.connected === false) return { tone: "warn", word: "Needs sign-in" };
  return { tone: "", word: "Unknown" };
}
/** The overview line under the provider name: "Not connected", "1 account: main", "3 accounts: main, work, test". */
export const accountsLine = (accounts: readonly Pick<AccountView, "id">[]): string =>
  accounts.length === 0 ? "Not connected" : `${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}: ${accounts.map((a) => a.id).join(", ")}`;
/** "Used by 2 agents". */
export const usedBy = (n: number): string => (n === 0 ? "Not used by an agent" : `Used by ${n} ${n === 1 ? "agent" : "agents"}`);
