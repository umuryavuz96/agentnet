import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-proof-"));
const agents = mkdtempSync(join(tmpdir(), "sd-proof-agents-"));
process.env.AGENTNET_AGENTS_DIR = agents;
const { Database } = await import("bun:sqlite");
const { db, useDatabase } = await import("../core/db");
const st = await import("./store");
const p = await import("./proofSetting");
const { parseEvidence, verifyEvidence } = await import("./evidence");
const { readDef } = await import("./agentEnv");
type Evidence = import("./jobs").Evidence;

useDatabase(new Database(":memory:")); st._reset(); st.ensureSchema(); // its own db: other files in the same run make agents with these names
const put = (file: string, j: unknown) => { mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, JSON.stringify(j)); };
const row = (name: string, soul: string) => db().run("INSERT INTO agents (id, name, gen, soul, spawned_at, kind) VALUES (?, ?, 1, ?, 0, 'agent')", [`id-${name}`, name, soul]);
const ev = (kind: Evidence["kind"], value: string, ok: boolean | null = true): Evidence => ({ kind, value, ok });
afterAll(() => rmSync(agents, { recursive: true, force: true }));

describe("parseProof", () => {
  test("accepts kinds, at and a taste line", () => {
    expect(p.parseProof({ kinds: ["shot", "test"], taste: "dark, 1920" })).toEqual({ kinds: ["shot", "test"], at: "job", taste: "dark, 1920" });
    expect(p.parseProof({ kinds: ["page"], at: "step" })).toEqual({ kinds: ["page"], at: "step" });
  });
  test("refuses no kinds, an unknown kind, a bad at, a long taste", () => {
    for (const x of [{ kinds: [] }, { kinds: ["photo"] }, { kinds: ["shot"], at: "week" }, { kinds: ["shot"], taste: "x".repeat(201) }, "shot", null]) expect("error" in (p.parseProof(x) as object)).toBe(true);
  });
  test("a setup file takes proof as a field; a bad one names it", () => {
    put(join(agents, "types", "web-dev", "setup.json"), { proof: { kinds: ["shot"] } });
    expect(() => readDef(join(agents, "types", "web-dev", "setup.json"))).not.toThrow();
    put(join(agents, "types", "bad-dev", "setup.json"), { proof: { kinds: ["photo"] } });
    expect(() => readDef(join(agents, "types", "bad-dev", "setup.json"))).toThrow(/proof/);
  });
});

describe("where the setting comes from", () => {
  test("agent row > identity > base > none", () => {
    put(join(agents, "base", "setup.json"), { proof: { kinds: ["test"] } });
    put(join(agents, "types", "web-dev", "setup.json"), { proof: { kinds: ["shot", "video"] } });
    row("web-dev-1", "web-dev"); row("ops-1", "ops");
    expect(p.proofOf("web-dev-1")).toEqual({ proof: { kinds: ["shot", "video"], at: "job" }, from: "identity" });
    expect(p.proofOf("ops-1")).toEqual({ proof: { kinds: ["test"], at: "job" }, from: "base" });
    p.setAgentProof("web-dev-1", { kinds: ["report"], at: "job" });
    expect(p.proofOf("web-dev-1").from).toBe("agent");
    expect(p.proofOf("web-dev-1").proof?.kinds).toEqual(["report"]);
    p.setAgentProof("web-dev-1", null);
    expect(p.proofOf("web-dev-1").from).toBe("identity");
    rmSync(join(agents, "base", "setup.json"));
    expect(p.proofOf("ops-1")).toEqual({ proof: null, from: "none" });
  });
  test("a standing agent's file wins over its identity", () => {
    put(join(agents, "agents", "helper", "setup.json"), { identity: "web-dev", proof: { kinds: ["page"] } });
    row("helper", "web-dev");
    expect(p.proofOf("helper")).toEqual({ proof: { kinds: ["page"], at: "job" }, from: "standing" });
  });
});

describe("matching and the gates", () => {
  test("each kind matches its evidence line", () => {
    expect(p.matches("shot", ev("shot", "/x/a.png"))).toBe(true);
    expect(p.matches("shot", ev("shot", "/x/a.png", false))).toBe(false);
    expect(p.matches("video", ev("shot", "/x/a.mp4"))).toBe(true);
    expect(p.matches("shot", ev("shot", "/x/a.mp4"))).toBe(false);
    expect(p.matches("report", ev("file", "/x/r.pdf"))).toBe(true);
    expect(p.matches("page", ev("file", "/x/index.html"))).toBe(true);
    expect(p.matches("page", ev("file", "https://example.com/app", null))).toBe(true);
    expect(p.matches("page", ev("file", "/x/r.pdf"))).toBe(false);
    expect(p.matches("test", ev("check", "bun test 4 pass 0 fail"))).toBe(true);
    expect(p.matches("test", ev("check", "2 fail", false))).toBe(false);
  });
  test("missing: <kind> <why> is parsed as evidence and stands in for the kind", () => {
    const l = parseEvidence(["missing: shot this machine has no screen"]);
    expect(l).toEqual([{ kind: "missing", value: "shot this machine has no screen" }]);
    expect(p.missingKinds({ kinds: ["shot", "test"], at: "job" }, [ev("missing", "shot no screen", null), ev("check", "1 pass 0 fail")])).toEqual([]);
  });
  test("step gate: only with at step; refuses a step without a chosen kind and names the line to write", () => {
    const s = { kinds: ["shot" as const], at: "step" as const };
    expect(p.stepProofGate({ ...s, at: "job" }, "1.2", [ev("commit", "abc1234")])).toBeNull();
    const r = p.stepProofGate(s, "1.2", [ev("commit", "abc1234")]);
    expect(r).toContain("step 1.2"); expect(r).toContain("shot: <path"); expect(r).toContain("missing: shot");
    expect(p.stepProofGate(s, "1.2", [ev("shot", "/a.png")])).toBeNull();
  });
  test("job gate: each kind once in the job's closed steps", () => {
    const s = { kinds: ["shot" as const, "test" as const], at: "job" as const };
    const r = p.jobProofGate(s, 3, [[ev("shot", "/a.png")], [ev("commit", "abc1234")]]);
    expect(r).toContain("job 3"); expect(r).toContain("test"); expect(r).not.toContain("shot:");
    expect(p.jobProofGate(s, 3, [[ev("shot", "/a.png")], [ev("check", "9 pass 0 fail")]])).toBeNull();
  });
  test("start text names kinds, the rule, the taste and the missing line", () => {
    const t = p.proofText({ kinds: ["shot", "report"], at: "step", taste: "dark theme" }, "identity");
    for (const w of ["shot:", "file: <path>.pdf", "every step", "dark theme", "missing: <kind>"]) expect(t).toContain(w);
    expect(p.proofText(null, "none")).toBe("");
  });
});

describe("review 19050", () => {
  test("file: https://... through the real parse and verify path gives kind page", async () => {
    const l = parseEvidence(["file: https://example.com/app"]);
    if ("error" in l) throw new Error(l.error);
    const [e] = await verifyEvidence(l, { id: "x", project: agents });
    expect(e!.ok).toBeNull();
    expect(p.matches("page", e!)).toBe(true);
  });
});
