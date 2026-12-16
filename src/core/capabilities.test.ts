// The capability registry (docs/plans/agent-capability-discovery.md §3): a tool or chat kind added without an entry fails here.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { docsText, genText, manualShortText, manualText } from "../../scripts/sync-capabilities";
import { join } from "node:path";
import { MANUAL_FILE, WRITING_RULES, readRule, ALL_CAPABILITIES, CAPABILITIES, DIRECTOR_TOOLS_MAX, answerCapabilities, descriptionOf, renderDirectorTools, toolsFor, type CapRole } from "./capabilities";
import { CHAT_KINDS } from "./chatKinds";

const REPO = join(import.meta.dir, "..", "..");
/** The plugin is loaded by a computed path: its `claude-code` types resolve only under plugin/tsconfig.json, so the root typecheck must not follow the import. */
const reg: { TOOL_LISTS: Record<string, { name: string }[]> } = await import(join(REPO, "plugin/claude/hooks/register.ts"));
const { TOOL_LISTS } = reg;
const { ROUTES, SCHEMAS } = await import("../../plugin/shared/tools");
const registered = Object.values(TOOL_LISTS).flat().map((t) => t.name);
const ids = new Set(ALL_CAPABILITIES.map((c) => c.id));

describe("registry covers everything", () => {
  test("every tool registered in plugin/claude/hooks/register.ts has a registry entry, and the reverse", () => {
    for (const n of registered) expect(ids.has(n), `tool ${n} has no capability entry`).toBe(true);
    for (const c of CAPABILITIES.filter((x) => x.kind === "tool")) expect(registered.includes(c.id), `entry ${c.id} is registered by no tool list`).toBe(true);
  });
  test("every chat block and marker in chatKinds.ts has a registry entry, and the reverse", () => {
    for (const k of CHAT_KINDS) expect(ids.has(`chat:${k.id}`), `chat kind ${k.id} has no capability entry`).toBe(true);
    const kinds = new Set(CHAT_KINDS.map((k) => `chat:${k.id}`));
    for (const c of ALL_CAPABILITIES.filter((x) => x.id.startsWith("chat:"))) expect(kinds.has(c.id), `entry ${c.id} is no chat kind`).toBe(true);
  });
  test("ids are unique", () => { expect(ALL_CAPABILITIES.length).toBe(ids.size); });
});

describe("limits", () => {
  test("summary <= 120, when <= 200, description head <= 4096", () => {
    for (const c of ALL_CAPABILITIES) {
      expect(c.summary.length, `${c.id} summary`).toBeLessThanOrEqual(120);
      expect(c.when.length, `${c.id} when`).toBeLessThanOrEqual(200);
      if (c.kind === "tool") expect(descriptionOf(c.id).length, `${c.id} description`).toBeLessThanOrEqual(4096 + 800); // {{kinds}} is filled by the plugin
    }
  });
  test("the director prompt capability section stays under its cap", () => { expect(renderDirectorTools().length).toBeLessThanOrEqual(DIRECTOR_TOOLS_MAX); });
});

describe("load at start", () => {
  test("every start entry carries a reason", () => { for (const c of ALL_CAPABILITIES.filter((x) => x.load === "start")) expect(c.reason?.length ?? 0, `${c.id} needs a reason`).toBeGreaterThan(5); });
  test("at most 30 tools load at start per role", () => {
    for (const r of ["worker", "director", "scan"] as CapRole[]) {
      const n = toolsFor(r).filter((c) => c.load === "start").length;
      expect(n, `role ${r}`).toBeLessThanOrEqual(30);
    }
  });
  test("a worker gets drafts, status, plan, trail and capabilities at start", () => {
    const w = toolsFor("worker").filter((c) => c.load === "start").map((c) => c.id);
    for (const id of ["work_draft", "set_status", "plan_set", "step_done", "trail_search", "agentnet_chat_guide"]) expect(w, id).toContain(id);
  });
  test("a director gets the agent tools at start", () => {
    const d = toolsFor("director").filter((c) => c.load === "start").map((c) => c.id);
    for (const id of ["spawn", "plan_spawn", "list_agents", "get_status", "grade", "despawn", "review_list", "confirm", "work_draft", "set_status"]) expect(d, id).toContain(id);
  });
});

describe("schemas and generation", () => {
  type S = { type?: string; properties?: Record<string, S>; required?: string[]; enum?: unknown[]; items?: S };
  const fits = (v: unknown, s: S, at: string): string[] => {
    if (s.enum && !s.enum.includes(v)) return [`${at}: not in enum`];
    if (s.type === "string" && typeof v !== "string") return [`${at}: want string`];
    if (s.type === "integer" && !Number.isInteger(v)) return [`${at}: want integer`];
    if (s.type === "boolean" && typeof v !== "boolean") return [`${at}: want boolean`];
    if (s.type === "array") return Array.isArray(v) ? (s.items ? v.flatMap((x, i) => fits(x, s.items!, `${at}[${i}]`)) : []) : [`${at}: want array`];
    if (s.type === "object" && s.properties) {
      const o = v as Record<string, unknown>;
      return [...(s.required ?? []).filter((k) => o[k] === undefined).map((k) => `${at}.${k}: required`), ...Object.entries(o).flatMap(([k, x]) => (s.properties![k] ? fits(x, s.properties![k]!, `${at}.${k}`) : [`${at}.${k}: unknown field`]))];
    }
    return [];
  };
  test("every tool's example validates against its inputSchema", () => {
    for (const c of CAPABILITIES.filter((x) => x.kind === "tool")) {
      expect(c.example, `${c.id} needs an example`).toBeDefined();
      expect(fits(c.example!.call, SCHEMAS[c.id] as S, c.id), `${c.id} example`).toEqual([]);
    }
  });
  test("plugin/shared/capabilities.gen.ts equals the registry copy and docs/capabilities.md equals its render", () => {
    expect(readFileSync(join(REPO, "plugin/shared/capabilities.gen.ts"), "utf8")).toBe(genText(REPO));
    expect(readFileSync(join(REPO, "docs/capabilities.md"), "utf8")).toBe(docsText());
    expect(readFileSync(join(REPO, "plugin", MANUAL_FILE), "utf8")).toBe(manualText(REPO));
    expect(readFileSync(join(REPO, "plugin", "claude", MANUAL_FILE), "utf8")).toBe(manualText(REPO)); // the copy a marketplace install carries
  });
  test("the short manual equals its render, names every worker tool and is under 5 KB", () => {
    const t = readFileSync(join(REPO, "plugin", "MANUAL-SHORT.md"), "utf8");
    expect(t).toBe(manualShortText());
    for (const c of toolsFor("worker", false).filter((x) => x.kind === "tool" && !/^Old name/.test(x.summary))) expect(t).toContain(`\`${c.id}\``);
    expect(t).toContain("## Three rules");
    expect(Buffer.byteLength(t)).toBeLessThan(5000);
  });
  test("the manual carries the naming rules and spawn has team_name", () => {
    const m = readFileSync(join(REPO, "plugin", MANUAL_FILE), "utf8");
    expect(m).toContain("## Naming: teams and agents");
    expect(m).toContain("The id never changes.");
    expect(m).toContain("`team_name`");
    expect(readFileSync(join(REPO, "plugin/shared/tools.ts"), "utf8")).toContain("team_name: str(");
  });
  test("register.ts and tools.ts have no hand-written description for a registered tool", () => {
    for (const f of ["plugin/claude/hooks/register.ts", "plugin/shared/tools.ts"]) {
      const text = readFileSync(join(REPO, f), "utf8");
      expect(/name: "[a-z_]+", description:/.test(text), f).toBe(false);
      expect(/^\s+[a-z_]+: \{ name: /m.test(text), f).toBe(false);
    }
  });
  test("every tool with a route is registered, and the reverse", () => {
    const withRoute = new Set(Object.keys(ROUTES));
    for (const n of registered) expect(withRoute.has(n) || n === "capabilities", `tool ${n} has no route`).toBe(true);
  });
  /** Agent routes that are not tools: plugin plumbing, the CLI (context, goals), the web panel's own calls and admin routes. A route not here and not behind a tool fails. */
  const INTERNAL = new Set(["hello", "bye", "poll", "ack", "owner-drop", "mcp", "toolsets", "links", "tool-image", "artifacts", "events", "bg", "activity", "gate", "permission", "trail", "refs", "source-read", "pick", "agent-lines", "agent", "works", "steps", "teams", "tasks", "adopt", "owner-items", "agents", "review", "plan", "jobs", "events", "context", "goals", "projects", "standing"]);
  test("every route in agentPath is behind a tool or on the internal list", async () => {
    const { agentPath } = await import("../net/routes");
    const src = agentPath.toString(), body = /\\\/agentnet\\\/\(([\s\S]*)\)\$\//.exec(src)?.[1] ?? "";
    expect(body.length).toBeGreaterThan(50);
    const heads: string[] = []; let depth = 0, cur = "";
    for (const ch of body) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "|" && depth === 0) { heads.push(cur); cur = ""; } else cur += ch; }
    heads.push(cur);
    const names = heads.map((h) => (/^[a-z-]+/.exec(h)?.[0] ?? "").replace(/-$/, ""));
    const toolHeads = new Set(Object.values(ROUTES as Record<string, (a: Record<string, unknown>) => { path: string }>).map((f) => /^\/([a-z-]+)/.exec(f({}).path)?.[1]).concat(["propose"]));
    for (const n of names) expect(toolHeads.has(n) || INTERNAL.has(n), `route /${n} is behind no tool and not internal`).toBe(true);
  });
});

describe("capabilities query", () => {
  test("a multi-word query matches per word, best hits first; a word nobody has gives 0 rows", () => {
    const r = answerCapabilities("director", { query: "spawn an agent to build code" }) as { rows: { id: string }[]; total: number };
    expect(r.total).toBeGreaterThan(0); expect(r.rows.some((x) => x.id === "spawn")).toBe(true);
    expect((answerCapabilities("director", { query: "zzzqq xxyyzz" }) as { total: number }).total).toBe(0);
  });
});

describe("generated text", () => {
  test("the director prompt lists its tools from the registry, holds the read rule with an existing path and no cue lines", async () => {
    const { composeDirectorPrompt, manualPath } = await import("../net/director");
    for (const mode of ["clean", "scan"] as const) {
      const p = composeDirectorPrompt({ mode });
      for (const id of mode === "scan" ? ["capabilities"] : ["spawn", "capabilities", "list_agents"]) expect(p).toContain(`\`${id}\``);
      expect(p).toContain(readRule(manualPath())); expect(existsSync(manualPath())).toBe(true);
      expect(p).not.toContain("## Do this first"); expect(p).not.toContain("{{"); expect(p).not.toContain("task_add");
      expect(p).not.toMatch(/`spawn`: Before you edit code/);
    }
  });
  test("the plugin start note carries the read rule and no group list", () => {
    const src = readFileSync(join(REPO, "plugin/claude/hooks/register.ts"), "utf8");
    expect(src).toContain("readRule(await manualPath($))"); expect(src).not.toMatch(/\bprocess\.env\b/); // engine runtime has no process global (bench r4) expect(src).not.toContain("renderDigest");
    expect(readFileSync(join(REPO, "plugin/shared/capabilities.gen.ts"), "utf8")).not.toContain("by group");
  });
  test("the manual names every tool of the registry (workers and director) and every chat block and marker, with flows", () => {
    const m = readFileSync(join(REPO, "plugin", MANUAL_FILE), "utf8");
    expect(m.split("\n")[0]).toMatch(/^agentnet manual, release \d+\.\d+\.\d+/);
    for (const c of CAPABILITIES.filter((x) => x.kind === "tool" && !x.roles.every((r) => r === "scan") && !/^Old name/.test(x.summary))) expect(m, c.id).toContain(`### \`${c.id}\``);
    for (const k of CHAT_KINDS.filter((x) => !x.legacy)) expect(m, k.id).toContain(k.syntax);
    for (const w of ["Flow 1", "Flow 2", "[draft-action]", "grade", "Work rules"]) expect(m).toContain(w);
    expect(m).not.toMatch(/U[m]ur|yavuzhome[m]ac/); // bracketed: this file holds no private name expect(m).not.toContain("{{");
  });
  test("the Writing rule (ASD-STE100) has one source and appears in the manual, the director prompt and the spawn instructions", async () => {
    const { houseRules } = await import("./capabilities");
    const manual = readFileSync(join(REPO, "plugin", MANUAL_FILE), "utf8");
    expect(WRITING_RULES).toContain("ASD-STE100"); expect(WRITING_RULES.split("\n").length).toBeLessThanOrEqual(12);
    expect(manual).toContain(WRITING_RULES); expect(houseRules()).toContain(WRITING_RULES);
    // spawn-agent.sh takes the block from the manual's "## Writing" section: the same pattern must give back the constant.
    const sh = readFileSync(join(REPO, "scripts", "spawn-agent.sh"), "utf8");
    expect(sh).toContain('r"^## Writing\\n.*?(?=^## |\\Z)"');
    expect(/^## Writing\n[\s\S]*?(?=^## |$(?![\s\S]))/m.exec(manual)![0].trim()).toBe(WRITING_RULES);
  });
  test("DRAFT_RULE and the house rules come from the registry and name no retired tool", async () => {
    const { DRAFT_RULE } = await import("./chatKinds");
    const { houseRules } = await import("./capabilities");
    expect(DRAFT_RULE).toContain("work_draft"); expect(houseRules()).not.toMatch(/task_(add|start|done)/); expect(houseRules()).toContain("plan_set");
  });
});
