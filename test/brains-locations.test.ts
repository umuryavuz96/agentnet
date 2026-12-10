import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addLocationBrain } from "../src/net/locations";
import { pickBrain } from "../src/net/brains";

// Brains per location: a spawn in repo A picks A's brain; repo B (no fitting brain) gets the default; A's brain is never used for B.
const root = realpathSync(mkdtempSync(join(tmpdir(), "an-loc-")));
const KEYS = ["AGENTNET_LOCATIONS_DIR", "AGENTNET_BRAINS_DIR", "AGENTNET_SHIPPED_BRAINS_DIR"];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterAll(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
const shipped = join(root, "shipped"), repoA = join(root, "repoA"), repoB = join(root, "repoB");
beforeEach(() => {
  process.env.AGENTNET_LOCATIONS_DIR = join(root, `loc-${Math.random().toString(36).slice(2)}`); process.env.AGENTNET_BRAINS_DIR = join(root, "none"); process.env.AGENTNET_SHIPPED_BRAINS_DIR = shipped;
  mkdirSync(shipped, { recursive: true }); mkdirSync(join(repoA, "sub", "deep"), { recursive: true }); mkdirSync(repoB, { recursive: true });
  for (const n of ["generalist", "backend"]) writeFileSync(join(shipped, `${n}.md`), `---\nname: ${n}\ndescription: ${n}\nversion: 1\n---\nSHIPPED ${n}\n`);
  writeFileSync(join(shipped, "index.json"), JSON.stringify({ default: "generalist", roles: { backend: "backend" } }));
});

test("a spawn in repo A picks A's brain, repo B gets the default, and A's brain is never used for B", () => {
  expect(addLocationBrain(repoA, "backend", "A backend", "A ONLY").ok).toBe(true);
  const a = pickBrain("backend", undefined, repoA)!;
  expect(a.text).toContain("A ONLY"); expect(a.source).toBe("location"); expect(a.why).toContain(repoA);
  const b = pickBrain("backend", undefined, repoB)!;
  expect(b.text).toContain("SHIPPED backend"); expect(b.text).not.toContain("A ONLY"); expect(b.source).toBeUndefined();
  expect(pickBrain("backend", undefined, null)!.text).toContain("SHIPPED backend");
  expect(pickBrain("backend", "backend", repoB)!.text).not.toContain("A ONLY"); // an explicit name does not reach into another location
});

test("a location list that has no fitting brain falls back to the default; the nearest list is checked first, parents next", () => {
  addLocationBrain(repoA, "web-dev", "A web", "A WEB");
  expect(pickBrain("backend", undefined, repoA)!.text).toContain("SHIPPED backend"); // the list has nothing for this role
  addLocationBrain(join(repoA, "sub"), "backend", "sub backend", "SUB BACKEND");
  addLocationBrain(repoA, "backend", "A backend", "A BACKEND");
  expect(pickBrain("backend", undefined, join(repoA, "sub", "deep"))!.text).toContain("SUB BACKEND"); // nearest
  expect(pickBrain("backend", undefined, repoA)!.text).toContain("A BACKEND");
  expect(pickBrain("web-dev", undefined, join(repoA, "sub"))!.text).toContain("A WEB"); // sub has no web-dev: the parent list fits
});

test("a location brain fits by its own name, its last role word or its frontmatter role, and works with brains off", () => {
  addLocationBrain(repoA, "api-helper", "helper", "API HELPER");
  expect(pickBrain("api-helper", undefined, repoA)!.text).toContain("API HELPER");
  expect(pickBrain("lead-api-helper", undefined, repoA)).not.toBeNull();
  addLocationBrain(repoB, "payments", "pay", "PAY");
  const f = join(process.env.AGENTNET_LOCATIONS_DIR!, Bun.spawnSync(["ls", process.env.AGENTNET_LOCATIONS_DIR!]).stdout.toString().split("\n").find((l) => l.startsWith("repob"))!, "brains", "payments.md");
  writeFileSync(f, "---\nname: payments\ndescription: pay\nversion: 1\nrole: billing\n---\nPAY BY ROLE\n");
  expect(pickBrain("billing", undefined, repoB)!.text).toContain("PAY BY ROLE");
  expect(pickBrain("billing", undefined, repoA)!.text).not.toContain("PAY BY ROLE");
  process.env.AGENTNET_SHIPPED_BRAINS_DIR = join(root, "nothing"); // brains off: location brains still work, others stay null
  expect(pickBrain("billing", undefined, repoB)!.text).toContain("PAY BY ROLE"); expect(pickBrain("billing", undefined, repoA)).toBeNull();
});
