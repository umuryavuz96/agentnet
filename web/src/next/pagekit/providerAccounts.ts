import { ref } from "vue";
import type { ProviderView } from "./providers";
import type { TokenAccount } from "./tokenAccountView";
import type { Call } from "./tokenAccounts";

export function useProviderAccounts(call: Call, kind: string) {
  const base = `v1/panel/connections/providers/${encodeURIComponent(kind)}`;
  const list = ref<TokenAccount[] | null>(null), err = ref(""), signing = ref(""), login = ref<ProviderView["login"]>(null);
  async function load() {
    try { list.value = (await call<{ accounts: TokenAccount[] }>(`${base}/accounts`)).accounts; }
    catch (e) { err.value = (e as Error).message; }
  }
  async function post(action: string, extra: Record<string, unknown> = {}) {
    const id = signing.value, here = () => signing.value === id; // an answer that comes after the sheet closed is for nobody
    try {
      const answer = await call<{ provider: ProviderView }>(`${base}/${action}`, { method: "POST", body: { account: id, ...extra } });
      if (!here()) return false;
      login.value = answer.provider.login;
      if (login.value?.state === "done") await load();
      return true;
    } catch (e) { if (here()) err.value = (e as Error).message; return false; }
  }
  async function start(id: string, method?: string, clientOpens = false) {
    if (!id.trim()) { err.value = "Name the account first."; return false; }
    err.value = ""; signing.value = id.trim();
    if (await post("start", { ...(method ? { method } : {}), ...(clientOpens ? { clientOpens: true } : {}) })) return true;
    if (signing.value === id.trim()) signing.value = "";
    return false;
  }
  async function remove(id: string) {
    try { await call(`${base}/accounts/${encodeURIComponent(id)}`, { method: "DELETE" }); await load(); }
    catch (e) { err.value = (e as Error).message; }
  }
  async function close() {
    const id = signing.value, done = login.value?.state === "done";
    signing.value = ""; login.value = null;
    // also before the first answer and after a failure: the service then stops the CLI and keeps no empty account
    if (id && !done) { try { await call(`${base}/cancel`, { method: "POST", body: { account: id } }); } catch (e) { err.value = (e as Error).message; } }
    await load();
  }
  return { list, err, signing, login, load, post, start, remove, close };
}
