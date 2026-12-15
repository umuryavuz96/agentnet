// Open a web link in the default browser of this machine. The OS picks the program (`open` on macOS, `xdg-open` elsewhere):
// no browser is named here. A browser sign-in (connect.ts `browser`) uses it: the server opens the link the CLI printed.
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The OS command that opens a link with the default handler. */
export const openCommand = (platform: string = process.platform): string => (platform === "darwin" ? "open" : "xdg-open");
/** Only a web link is opened: a file or app link would run something else. */
export const webUrl = (u: unknown): string | null => {
  if (typeof u !== "string" || u.length > 4000) return null;
  try { const x = new URL(u.trim()); return x.protocol === "https:" || x.protocol === "http:" ? x.toString() : null; } catch { return null; }
};
/** Open a link with the OS default handler. True when the command ended with exit 0 in time. */
export type UrlOpener = (url: string) => Promise<boolean>;
export const openUrl: UrlOpener = async (url) => {
  const u = webUrl(url);
  if (!u) return false;
  try {
    const p = Bun.spawn([openCommand(), u], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    const t = setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, 10_000);
    const code = await p.exited; clearTimeout(t);
    return code === 0;
  } catch { return false; }
};

/** A folder with an `open` and an `xdg-open` that only write the link they get to a file. Put it first in the PATH of a sign-in CLI:
 *  the CLI no longer opens a window itself (no second tab), and the server reads the exact link the CLI wants opened. */
export interface OpenCatch { dir: string; path(base: string | undefined): string; url(): string | null; remove(): void }
export function catchOpen(): OpenCatch {
  const dir = mkdtempSync(join(tmpdir(), "an-open-")), file = join(dir, "url");
  for (const n of ["open", "xdg-open"]) { const f = join(dir, n); writeFileSync(f, `#!/bin/sh\nprintf '%s' "$1" > '${file}.tmp' && mv '${file}.tmp' '${file}'\nexit 0\n`); chmodSync(f, 0o755); }
  return {
    dir,
    path: (base) => `${dir}:${base ?? "/usr/bin:/bin"}`,
    url: () => { try { return webUrl(readFileSync(file, "utf8")); } catch { return null; } },
    remove: () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ } },
  };
}
