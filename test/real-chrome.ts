// The one switch for a test that needs the real Chrome: it runs only with AGENTNET_REAL_CHROME=1, and then on a throwaway profile with
// the mock keychain (src/net/browser/chrome.ts MOCK_KEYCHAIN). With no switch the test is skipped and AGENTNET_CHROME is the fake
// (test/fixtures/fake-chrome, set by test/preload.ts), so no test starts the real Chrome by accident.
import { existsSync } from "node:fs";

/** The real Chrome's program, or null when AGENTNET_REAL_CHROME is not "1" or there is none. Same places as chrome.ts findChrome. */
export function realChrome(): string | null {
  if (process.env.AGENTNET_REAL_CHROME !== "1") return null;
  const own = process.env.AGENTNET_CHROME;
  if (own) return existsSync(own) ? own : null;
  if (process.platform === "darwin") { const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; return existsSync(mac) ? mac : null; }
  for (const n of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) { const p = Bun.which(n); if (p) return p; }
  return null;
}
