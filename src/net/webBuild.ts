// Which build of the web app the server serves now: the hashed entry file of web/dist/index.html. The stream's `hello`
// carries it, so a page that stays open for days sees a new build and loads it (web/src/ui/newBuild.ts).
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The folder the service serves the web app from. */
export const webDist = (): string => process.env.AGENTNET_WEB_DIR ?? fileURLToPath(new URL("../../web/dist", import.meta.url));

let seen: { path: string; at: number; build: string } | null = null;
/** The entry script of the served index.html ("assets/index-AbC123.js"), "" when there is no build. Read again only when the file changes. */
export function webBuild(dist: string = webDist()): string {
  const path = join(dist, "index.html");
  try {
    const at = statSync(path).mtimeMs;
    if (seen?.path === path && seen.at === at) return seen.build;
    const m = /<script[^>]*\ssrc="\.?\/?(assets\/[^"]+\.js)"/.exec(readFileSync(path, "utf8"));
    seen = { path, at, build: m?.[1] ?? "" };
    return seen.build;
  } catch { return ""; }
}
