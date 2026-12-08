// AGENT-959: the label of a tinted tile follows the theme. A fixed light colour was 1.19:1 on the light theme's amber.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("a tinted tile's label takes theme colours only", () => {
  const rule = readFileSync(join(import.meta.dir, "tile.css"), "utf8").match(/\.sk-t\.tint \.sk-l\{[^}]*\}/)![0];
  expect(rule).toContain("var(--muted)");
  expect(rule).not.toMatch(/\bhsla?\(|\brgba?\(|#[0-9a-f]{3}/i);
});
