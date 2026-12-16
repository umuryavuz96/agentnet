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
  type Login = { state: "starting" | "waiting" | "done" | "failed" | "cancelled"; url: string | null; needsCode: boolean; reason: string | null };
  const login = ref<Login | null>(null), signing = ref("");
  const path = (id: string) => `${ACCOUNTS}/${encodeURIComponent(id)}/signin`;
  /** `type` "normal": the provider's own sign-in into the account's folder (also Sign in again); "token": a token agentnet keeps. */
  async function start(id: string, type: "normal" | "token" = "normal") {
    if (!id.trim()) { err.value = "Name the account first."; return false; }
    err.value = ""; signing.value = id.trim(); login.value = { state: "starting", url: null, needsCode: false, reason: null };
    try { login.value = await call<Login>(path(signing.value), { method: "POST", body: { type } }); return true; }
    catch (e) { err.value = (e as Error).message; signing.value = ""; login.value = null; return false; }
  }
  async function refresh() {
    if (!signing.value) return;
    try { login.value = await call<Login>(path(signing.value)); if (login.value.state === "done") await load(); }
    catch (e) { err.value = (e as Error).message; }
  }
  async function sendCode(code: string) {
    try { login.value = await call<Login>(`${path(signing.value)}/code`, { method: "POST", body: { code } }); }
    catch (e) { err.value = (e as Error).message; }
  }
  async function cancel() {
    const id = signing.value; signing.value = ""; login.value = null;
    if (id) { try { await call(path(id), { method: "DELETE" }); } catch { /* already ended */ } }
  }
  return { list, err, saving, removing, load, save, remove, login, signing, start, refresh, sendCode, cancel };
}
