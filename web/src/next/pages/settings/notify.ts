// What the "Notifications" section of Settings says (desktop/src/notify.js status). Pure: state in, words out.
export interface NotifyState {
  supported: boolean; running: boolean; closed?: boolean;
  /** the last look at the server's pending asks; http null = nothing answered */
  lastLook: { at: number; http: number | null; error?: string } | null;
  shown: number; lastShownAt: number | null; lastError: string | null;
  /** one switch per kind; an older app has none */
  kinds?: { id: string; label: string; on: boolean }[];
}
export interface TestResult { ok: boolean; error?: string }
export type Tone = "ok" | "warn" | "bad" | "neutral";

/** One word and one line of why. The first thing that is wrong wins: the owner fixes that, then sees the next. */
export function notifyView(s: NotifyState | null): { tone: Tone; word: string; note: string } {
  if (!s) return { tone: "neutral", word: "Unknown", note: "The app did not answer." };
  if (!s.supported) return { tone: "bad", word: "Not supported", note: "This Mac says the app cannot show notifications. Check System Settings > Notifications." };
  if (s.lastError) return { tone: "bad", word: "Blocked", note: `macOS refused the last one: ${s.lastError}. Allow agentnet in System Settings > Notifications.` };
  if (s.closed || !s.running) return { tone: "warn", word: "Not watching", note: "The app is not watching this server for asks right now." };
  if (!s.lastLook) return { tone: "neutral", word: "Starting", note: "The first look at the server has not finished yet." };
  if (s.lastLook.http === null) return { tone: "warn", word: "Server not answering", note: "The app cannot reach the server, so it cannot see new asks." };
  if (s.lastLook.http === 401 || s.lastLook.http === 403) return { tone: "bad", word: "Signed out", note: `The server refused the app's look (HTTP ${s.lastLook.http}), so no ask can notify. Pair this app again.` };
  if (s.lastLook.http >= 400) return { tone: "bad", word: "Server error", note: `The server answered HTTP ${s.lastLook.http} to the app's look, so no ask can notify.` };
  return { tone: "ok", word: "On", note: "Each kind that is on shows one notification per event. Use the button to check that macOS shows it." };
}
export const testWords = (r: TestResult): string => (r.ok ? "Sent. If you saw nothing, check System Settings > Notifications > agentnet." : r.error ?? "The test did not show.");
