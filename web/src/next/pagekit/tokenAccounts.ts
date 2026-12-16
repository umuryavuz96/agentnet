// The list, the add and the remove of token accounts on Connections (AGENT-1308). The token goes to POST once; its field is cleared
// before the call returns, success or not, so nothing keeps the value (same rule as web/src/tokenSave.ts).
import { ref } from "vue";
import type { TokenAccount } from "./tokenAccountView";

export type Call = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
export const ACCOUNTS = "api/v1/accounts";
export const MISSING = "Name the account and paste the token first.";

export function useTokenAccounts(call: Call) {
  const list = ref<TokenAccount[] | null>(null), err = ref(""), saving = ref(false), removing = ref("");
  async function load() {
    try { list.value = (await call<{ accounts: TokenAccount[] }>(ACCOUNTS)).accounts; }
    catch (e) { err.value = (e as Error).message; list.value ??= []; }
  }
  /** `name` and `token` are inputs: the token is read, then emptied at once. Resolves true when the server took it. */
  async function save(name: { value: string }, token: { value: string }): Promise<boolean> {
    const id = name.value.trim(), tok = token.value; token.value = "";
    if (!id || !tok.trim()) { err.value = MISSING; return false; }
    saving.value = true; err.value = "";
    try { await call(ACCOUNTS, { method: "POST", body: { id, token: tok } }); name.value = ""; await load(); return true; }
    catch (e) { err.value = (e as Error).message; return false; }
    finally { saving.value = false; }
  }
  async function remove(id: string): Promise<boolean> {
    removing.value = id; err.value = "";
    try { await call(`${ACCOUNTS}/${encodeURIComponent(id)}`, { method: "DELETE" }); await load(); return true; }
    catch (e) { err.value = (e as Error).message; return false; }
    finally { removing.value = ""; }
  }
  return { list, err, saving, removing, load, save, remove };
}
