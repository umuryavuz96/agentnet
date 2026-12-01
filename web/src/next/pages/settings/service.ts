// The Service card as data (agentnet-mac Sources/Shell/ServiceCard.swift, AppService.swift ServiceState): the state's
// word and tone, and which of the four controls can be used.
import type { ServiceState, ServiceStatus } from "../../desktop";
import type { NextRoute } from "../../router";

/** The scope an address asks Settings for (#/next/settings?scope=mac); null = none asked. This Mac needs the app. */
export function settingsScope(r: NextRoute, desktop: boolean): "server" | "mac" | null {
  const want = r.kind === "page" && r.page === "settings" ? r.query.scope : undefined;
  if (want !== "server" && want !== "mac") return null;
  return desktop ? want : "server";
}

const WORD: Record<ServiceState, string> = {
  running: "Running", stopped: "Stopped", starting: "Starting", stopping: "Stopping", crashed: "Crashed", external: "Running, not managed by this app",
};
const TONE: Record<ServiceState, "ok" | "warn" | "bad" | "neutral"> = {
  running: "ok", stopped: "neutral", starting: "warn", stopping: "warn", crashed: "bad", external: "neutral",
};

/** null = not known yet. A port another program holds is "external" without an agentnet version. */
export function serviceWord(s: ServiceStatus | null): string {
  if (!s) return "Checking";
  return s.state === "external" && !s.version ? "Not managed by this app" : WORD[s.state];
}
export const serviceTone = (s: ServiceStatus | null) => (s ? TONE[s.state] : "warn");

export type Control = "start" | "stop" | "restart";

/** The buttons beside Open Logs (ServiceCard.swift): Stop and Restart while it runs or changes, Start once it is down.
 *  A server this app did not start is never started, stopped or restarted: it gets none. */
export function serviceButtons(s: ServiceStatus | null, acting: boolean): { id: Control; on: boolean }[] {
  if (!s || s.state === "external") return [];
  if (s.state === "stopped" || s.state === "crashed") return [{ id: "start", on: !acting }];
  const on = s.state === "running" && s.owned && !acting;
  return [{ id: "stop", on }, { id: "restart", on }];
}
