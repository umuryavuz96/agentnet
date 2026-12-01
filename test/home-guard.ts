// Tests never touch a live data home. The preload calls these: a test run that resolved one writes real token files and databases.
import { mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

type Env = Record<string, string | undefined>;

/** The homes that count as live: the default one, and whatever the shell that started the run pointed AGENTNET_HOME at. */
export const liveHomes = (env: Env = process.env): string[] =>
  [join(env.HOME ?? homedir(), ".local", "share", "agentnet"), ...(env.AGENTNET_HOME ? [env.AGENTNET_HOME] : [])].map((p) => resolve(p));

/** Point this run at a fresh empty home, before any file can import the config. Returns the homes that are now off limits. */
export function isolateHome(env: Env = process.env): string[] {
  const live = liveHomes(env);
  env.AGENTNET_HOME = mkdtempSync(join(tmpdir(), "an-test-home-"));
  return live;
}

export function assertNotLive(root: string, live: string[]): void {
  const r = resolve(root);
  if (live.some((l) => r === l || r.startsWith(l + sep))) throw new Error(`a test resolved the live data home (${r}): set AGENTNET_HOME to a temp folder before importing the config`);
}
