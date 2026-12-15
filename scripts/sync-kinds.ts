// The work kinds have one source: src/net/works/kinds.ts. This writes the agent tool's copy into plugin/shared/tools.ts
// (the plugins cannot import server files at run time), then refreshes the plugin package copies. src/net/works/kinds.test.ts keeps them equal.
//   bun scripts/sync-kinds.ts
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toolKinds } from "../src/net/works/kinds";
import { sharedPluginDir } from "../src/core/layout";
import { syncShared } from "./sync-plugin-shared";

export const kindsLine = () => `const WORK_KINDS: Record<string, string> = ${JSON.stringify(toolKinds())};`;
export function syncKinds(root: string) {
  const reg = join(sharedPluginDir(root), "tools.ts");
  const text = readFileSync(reg, "utf8"), next = text.replace(/const WORK_KINDS: Record<string, string> = .*;/, kindsLine());
  if (next === text && !text.includes(kindsLine())) throw new Error("plugin/shared/tools.ts has no WORK_KINDS line");
  writeFileSync(reg, next);
  syncShared(root);
}
if (import.meta.main) { syncKinds(join(import.meta.dir, "..")); console.log(kindsLine()); }
