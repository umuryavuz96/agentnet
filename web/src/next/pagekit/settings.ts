// Settings as data (agentnet-mac Sources/Screens/Admin/SettingsScreen.swift, old pages/Settings.vue): server health,
// the director and the words of the update card.
import type { Phase, Status } from "../../ui/update";
import { ago } from "./format";

export interface Health { home?: string; version?: string; api?: number; minClientApi?: number; features?: string[]; deprecations?: string[] }
export interface Director {
  home?: string; dir?: string; dirError?: string | null; tools?: Record<string, boolean>; triage?: string; root?: boolean; session?: boolean; sessionName?: string;
  precheck?: { repos?: number | null } | null; launch?: { error?: string | null } | null; auth?: { signedIn?: boolean } | null;
}

export const vee = (v: string | null | undefined) => (v ? "v" + v.replace(/^v/, "") : "–");
export const headText = (s: Status | null) => (!s ? "" : s.available ? `${vee(s.latest)} available` : "up to date");
/** "Released 12 Nov · Checked 3 min ago". checkedAt is in seconds. */
export function releaseLine(s: Status | null, now: number): string {
  if (!s) return "";
  const day = s.published ? new Date(s.published) : null;
  return [
    day && !Number.isNaN(day.getTime()) ? `Released ${day.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : "",
    s.checkedAt ? `Checked ${ago(s.checkedAt * 1000, now)}` : "Never checked",
  ].filter(Boolean).join(" · ");
}
/** The update is running (or waiting for agentnet to come back). */
export const updating = (p: Phase) => p === "running" || p === "restarting" || p === "lost";
export const finished = (p: Phase) => p === "done" || p === "rolled-back" || p === "rollback-failed" || p === "refused";
export function resultText(p: Phase, to: string, reason?: string): string {
  const why = reason ? `: ${reason}` : ".";
  if (p === "done") return `Updated to ${to}.`;
  if (p === "rolled-back") return `Rolled back${why}`;
  if (p === "rollback-failed") return `The update and the rollback failed${why}`;
  if (p === "refused") return `Update refused${why}`;
  return "";
}
export function directorState(d: Director): { text: string; tone: "ok" | "warn" | "neutral" } {
  if (d.auth?.signedIn === false) return { text: "not signed in", tone: "warn" };
  return d.root ? { text: "connected", tone: "ok" } : { text: "not running", tone: "neutral" };
}
export const triageText = (t: string | undefined) => (t === "ok" ? "Working" : t ? t.charAt(0).toUpperCase() + t.slice(1) : "Off");
/** A home folder reads as "~". */
export const folderText = (dir: string | undefined, home: string | undefined) =>
  !dir ? "–" : home && dir === home ? "~ (home)" : home && dir.startsWith(home + "/") ? "~" + dir.slice(home.length) : dir;
