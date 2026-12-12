// Saves a Claude token for an account: the one way the page does it (Settings, the setup window, an agent's sign-in need).
// The token goes to POST /api/v1/accounts once. The field is cleared before the call returns, success or not, and the value
// never reaches a toast, a log, the URL or storage.
import { ref, type Ref } from "vue";
import { api } from "./ui/api";

export function useTokenSave(field: Ref<HTMLInputElement | null>, account: () => string, saved: () => unknown) {
  const err = ref(""), saving = ref(false);
  async function save() {
    const el = field.value; if (!el) return;
    const token = el.value; el.value = ""; // cleared before the call returns: nothing keeps the value
    if (!token.trim()) { err.value = "Paste the token first."; el.focus(); return; }
    saving.value = true; err.value = "";
    try { await api("api/v1/accounts", { method: "POST", body: { id: account(), token } }); await saved(); }
    catch (e) { err.value = (e as Error).message; el.focus(); }
    finally { saving.value = false; }
  }
  return { err, saving, save };
}
