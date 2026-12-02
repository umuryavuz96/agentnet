import { expect, test } from "bun:test";
import { join } from "node:path";

// The generic check (docs/plans/sidekick-plan.md section 4): no product name in the core or the panel's web parts.
test("no product name in src/net/works or web/src/components/works", () => {
  const root = join(import.meta.dir, "../../.."), hits: string[] = [];
  for (const dir of ["src/net/works", "web/src/components/works"].filter((d) => require("node:fs").existsSync(join(root, d)))) {
    for (const f of new Bun.Glob("**/*.{ts,vue}").scanSync({ cwd: join(root, dir), onlyFiles: true })) {
      if (f.endsWith(".test.ts")) continue;
      const text = require("node:fs").readFileSync(join(root, dir, f), "utf8") as string;
      for (const m of text.matchAll(/\b(jira|figma|lokalise|swift|ios)\b/gi)) hits.push(`${dir}/${f}: ${m[0]}`);
    }
  }
  expect(hits).toEqual([]);
});
