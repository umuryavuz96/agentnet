import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexLoadedView, codexProjectFiles } from "./codexLoaded";
import { emptyApplied, type SetupBundle } from "./setup";

const root = mkdtempSync(join(tmpdir(), "codex-loaded-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
function folder(name: string) { const p = join(root, name); mkdirSync(join(p, ".git"), { recursive: true }); return p; }
for (const [label, files, expected] of [
  ["agents", ["AGENTS.md"], "AGENTS.md"],
  ["fallback", ["CLAUDE.md"], "CLAUDE.md"],
  ["both", ["CLAUDE.md", "AGENTS.md"], "AGENTS.md"],
  ["override", ["AGENTS.md", "AGENTS.override.md"], "AGENTS.override.md"],
  ["none", [], ""],
] as const) test(`project instruction order: ${label}`, () => {
  const p = folder(label); for (const f of files) writeFileSync(join(p, f), "rule\n");
  expect(codexProjectFiles(p)).toEqual(expected ? [join(p, expected)] : []);
});

test("setup rows keep unknown loads and give dropped servers a reason", () => {
  const work = folder("setup"); writeFileSync(join(work, "CLAUDE.md"), "rule\n");
  const bundle: SetupBundle = { agent: "a", project: work, work, named: [
    { kind: "server", name: "docs", from: "base" }, { kind: "server", name: "mail", from: "type" },
    { kind: "skill", name: "review", from: "job" },
  ], skills: { review: "/skill" }, mcpServers: { docs: { command: "docs" }, mail: { url: "http://localhost" }, missing: { headersHelper: "unknown" } }, keys: [], lifted: { skills: {}, mcpServers: {}, hooks: {} }, rules: { text: "", files: [] }, permissions: { allow: [], ask: [], deny: [] }, hooks: {}, droppedAtBuild: [] };
  const report = { applied: { ...emptyApplied(), skills: ["review"], mcpServers: ["docs", "mail"] }, dropped: [{ part: "mcpServers" as const, item: "mcp missing", why: "unknown helper" }], files: [], visible: [] };
  const view = codexLoadedView("a", work, { bundle, report, caps: {} as never, keys: [], def: "/setup.json", at: 1 });
  expect(view.rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: "server", name: "docs", from: "base", loaded: null }),
    expect.objectContaining({ kind: "server", name: "mail", from: "type", loaded: null }),
    expect.objectContaining({ kind: "server", name: "missing", loaded: false, state: "unknown helper" }),
    expect.objectContaining({ kind: "skill", name: "review", from: "job", loaded: null }),
    expect.objectContaining({ kind: "rule", name: join(work, "CLAUDE.md"), from: "repo", loaded: null }),
  ]));
  expect(view.config).toContain("codex");
});

test("the public setup report does not include server environment values", async () => {
  const { recordSetup, setupReportOf } = await import("../net/setupApply");
  const bundle: SetupBundle = { agent: "report-test", project: root, work: root, skills: {}, mcpServers: { server: { command: "tool", env: { KEY: "fixture-private-value" } } }, keys: ["KEY"], lifted: { skills: {}, mcpServers: {}, hooks: {} }, rules: { text: "", files: [] }, permissions: { allow: [], ask: [], deny: [] }, hooks: {}, droppedAtBuild: [] };
  recordSetup("report-test", bundle, { applied: emptyApplied(), dropped: [], files: [], visible: [] }, {} as never);
  expect(JSON.stringify(setupReportOf("report-test"))).not.toContain("fixture-private-value");
});
