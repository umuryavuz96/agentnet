// What the "App update" card on Settings says for each state of the desktop app's updater.
import type { AppUpdateState } from "../next/desktop";

export interface AppUpdateView {
  pill: string; tone: "ok" | "new" | "bad" | "off";
  note: string;
  /** 0 to 100 while a download runs, else null */
  percent: number | null;
  restart: boolean;
  /** the check button's words; null: this app cannot check */
  check: "Check now" | "Try again" | "Checking…" | null;
  busy: boolean;
}

export function appUpdateView(s: AppUpdateState): AppUpdateView {
  const base: AppUpdateView = { pill: "Not checked yet", tone: "off", note: "The app looks for a new version every hour.", percent: null, restart: false, check: "Check now", busy: false };
  const view: Record<AppUpdateState["phase"], Partial<AppUpdateView>> = {
    off: { pill: "Updates are off", note: "This app has no update address.", check: null },
    idle: {},
    checking: { pill: "Checking…", check: "Checking…", busy: true },
    downloading: { pill: `Downloading ${s.percent ?? 0}%`, tone: "new", note: `Version ${s.version} is on its way.`, percent: s.percent ?? 0, busy: true },
    current: { pill: "Up to date", tone: "ok" },
    ready: { pill: `v${s.version} is ready`, tone: "new", note: "It installs when you quit, or restart now.", restart: true },
    failed: { pill: "Update failed", tone: "bad", note: s.why ?? "", check: "Try again" },
  };
  const out = { ...base, ...view[s.phase] };
  if (s.installFailed && s.phase !== "failed") out.note = `The last install failed: ${s.installFailed}.`;
  return out;
}
