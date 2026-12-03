// The work kinds have one source: src/net/works/kinds.ts. This writes the agent tool's copy into the plugin bundle, which
// cannot import server files at run time. src/net/works/kinds.test.ts keeps them equal.
//   bun scripts/sync-kinds.ts
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toolKinds } from "../src/net/works/kinds";

export const kindsLine = () => `const WORK_KINDS: Record<string, string> = ${JSON.stringify(toolKinds())};`;
export function syncKinds(root: string) {
  const reg = join(root, "plugin", "hooks", "register.ts");
  const text = readFileSync(reg, "utf8"), next = text.replace(/const WORK_KINDS: Record<string, string> = .*;/, kindsLine());
  if (next === text && !text.includes(kindsLine())) throw new Error("register.ts has no WORK_KINDS line");
  writeFileSync(reg, next);
}
if (import.meta.main) { syncKinds(join(import.meta.dir, "..")); console.log(kindsLine()); }
