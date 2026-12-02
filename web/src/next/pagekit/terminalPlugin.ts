// Settings > Terminal sessions: use agentnet in claude sessions started in a terminal. Status, install, update and remove of the
// agentnet plugin in the owner's own Claude Code (src/net/pluginInstall.ts). Nothing is installed until the button is pressed.
import { reactive } from "vue";
import { api, toast } from "../../ui/api";

export type PluginState = "no-claude" | "not-installed" | "current" | "update" | "moved" | "disabled";
export interface PluginStatus { state: PluginState; installed: boolean; installedVersion: string | null; appVersion: string | null; marketplacePath: string | null; appPath: string }
export const tp = reactive({ status: null as PluginStatus | null, busy: false, error: "" });

const vee = (v: string | null | undefined) => (v ? "v" + v.replace(/^v/, "") : "–");
/** The pill: what is the state, in few words. */
export function pill(s: PluginStatus | null): { text: string; tone: "ok" | "warn" | "neutral" } {
  if (!s) return { text: "…", tone: "neutral" };
  switch (s.state) {
    case "current": return { text: `Installed ${vee(s.installedVersion)}`, tone: "ok" };
    case "update": return { text: `${vee(s.installedVersion)}, app has ${vee(s.appVersion)}`, tone: "warn" };
    case "moved": return { text: "Installed from another folder", tone: "warn" };
    case "disabled": return { text: "Switched off", tone: "warn" };
    case "no-claude": return { text: "Claude Code not found", tone: "warn" };
    default: return { text: "Not installed", tone: "neutral" };
  }
}
/** The main button: what it says and whether it does anything. */
export function mainButton(s: PluginStatus | null): { label: string; disabled: boolean } {
  if (!s || s.state === "no-claude") return { label: "Use agentnet in terminal sessions", disabled: true };
  if (s.state === "not-installed") return { label: "Use agentnet in terminal sessions", disabled: false };
  if (s.state === "disabled") return { label: "Turn On", disabled: false };
  if (s.state === "current") return { label: "Up to date", disabled: true };
  return { label: "Update", disabled: false };
}
/** One line under the row. */
export const hint = (s: PluginStatus | null): string =>
  !s ? "" : s.state === "no-claude" ? "Install Claude Code first (Setup on the Agents page)."
    : s.installed ? "A claude session you start in a terminal joins agentnet. Open sessions pick it up after /reload-plugins." : "Adds the agentnet plugin to your own Claude Code (user scope). Nothing changes until you press the button.";

export const load = () => api<PluginStatus>("v1/panel/plugin-install").then((s) => { tp.status = s; tp.error = ""; }, (e: Error) => { tp.error = e.message; });
export async function run(what: "install" | "uninstall"): Promise<void> {
  if (tp.busy) return;
  tp.busy = true; tp.error = "";
  try {
    tp.status = await api<PluginStatus>(what === "install" ? "v1/panel/plugin-install" : "v1/panel/plugin-install/uninstall", { method: "POST" });
    toast(what === "uninstall" ? "agentnet removed from your terminal sessions" : tp.status.state === "current" ? "agentnet is installed for terminal sessions" : "Done");
  } catch (e) { tp.error = (e as Error).message || "That did not work"; }
  finally { tp.busy = false; }
}
