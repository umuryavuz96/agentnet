// AGENT-1262 B0: every runtime declares what part of a setup it carries, and the setup writers are not built yet: they say so, part by part.
import { expect, test } from "bun:test";
import { runtimes } from "./index";
import { AGY_SETUP, API_SETUP, CLAUDE_SETUP, CODEX_SETUP, GEMINI_SETUP, SETUP_PARTS, unwrittenReport, type SetupBundle } from "./setup";

const bundle = (): SetupBundle => ({
  agent: "a-1", project: "/p", work: "/p", skills: { tdd: "/lib/skills/tdd" }, mcpServers: { house: { command: "h" } }, keys: [], lifted: { skills: {}, mcpServers: {}, hooks: {} },
  rules: { text: "r", files: [] }, permissions: { allow: ["Read"], ask: [], deny: ["Bash(x:*)"] }, hooks: { Stop: [{ hooks: [{ type: "command", command: "c" }] }] }, droppedAtBuild: [],
});

test("every runtime declares a level for all 6 parts", () => {
  expect(runtimes().length).toBeGreaterThanOrEqual(5);
  for (const rt of runtimes()) {
    expect(Object.keys(rt.setup).filter((k) => k !== "notes" && k !== "visible").sort(), rt.kind).toEqual([...SETUP_PARTS].sort());
    for (const p of SETUP_PARTS) expect(["full", "partial", "none"], `${rt.kind} ${p}`).toContain(rt.setup[p]);
    for (const p of SETUP_PARTS) if (rt.setup[p] !== "full") expect(rt.setup.notes?.[p], `${rt.kind} ${p} needs a note`).toBeTruthy();
  }
});

test("the default runtime declares every part full and its applySetup does nothing", async () => {
  const rt = runtimes().find((r) => r.kind === "claude-code")!;
  for (const p of SETUP_PARTS) expect(rt.setup[p]).toBe("full");
  expect(await rt.applySetup("a-1", bundle())).toEqual({ applied: { skills: [], mcpServers: [], plugins: [], rules: [], permissions: [], hooks: [] }, dropped: [], files: [], visible: rt.setup.visible! });
});

test("another runtime reports each part as dropped with the note, and writes nothing", async () => {
  for (const rt of runtimes().filter((r) => !["claude-code", "antigravity", "codex"].includes(r.kind))) { // antigravity and codex have their writers (antigravitySetup.test.ts, codexSetup.test.ts)
    const rep = await rt.applySetup("a-1", bundle());
    expect(rep.files, rt.kind).toEqual([]);
    expect(rep.dropped.map((d) => d.part).sort(), rt.kind).toEqual([...SETUP_PARTS].sort());
    for (const d of rep.dropped) expect(d.why).toBe("writer not built yet (AGENT-1262 B1/B2/B3)");
    expect(rep.dropped.find((d) => d.part === "skills")!.item).toBe("tdd");
  }
});

test("a codex deny rule for Read, Edit and WebFetch is partial with its note", () => {
  const rt = runtimes().find((r) => r.kind === "codex")!;
  expect(rt.setup.permissions).toBe("partial"); expect(rt.setup.notes?.permissions).toBe("best effort via a shell hook");
});

test("unwrittenReport lists an empty part too", () => {
  expect(unwrittenReport({ ...bundle(), skills: {} }).dropped.find((d) => d.part === "skills")!.item).toBe("(none)");
});

test("the report carries visible: the default kind and the unwritten kinds list what they cannot shut", () => {
  expect(CLAUDE_SETUP.applySetup("a", bundle()).visible.length).toBeGreaterThan(0);
  expect(unwrittenReport(bundle()).visible).toEqual([]);
  expect(unwrittenReport(bundle(), ["x"]).visible).toEqual(["x"]);
  for (const c of [CODEX_SETUP, GEMINI_SETUP, AGY_SETUP]) expect(c.visible!.length).toBeGreaterThan(0);
  expect(API_SETUP.visible).toBeUndefined();
});
