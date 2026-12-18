// AGENT-1083: the setup of a type, the base and the library say what an agent loads. The setups are written as YAML here, the files are JSON. Everything runs on a made-up machine in a temp folder.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { mergeOwn, readDef, resolveDef, type Where } from "./agentEnv";

const was = process.env.AGENTNET_AGENTS_DIR; afterAll(() => { if (was === undefined) delete process.env.AGENTNET_AGENTS_DIR; else process.env.AGENTNET_AGENTS_DIR = was; });
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); return f; };
const hook = (command: string, matcher?: string) => ({ ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command }] });

/** A machine with two skills, two servers, one plugin and one hook in the library, a base, and a project. */
function machine() {
  const t = mkdtempSync(join(tmpdir(), "an-env-")), agents = join(t, "agents"), lib = join(agents, "library"), project = join(t, "app"), guard = put(join(lib, "hooks", "guard.py"), "x"), rules = put(join(agents, "base", "rules.md"), "base rules");
  process.env.AGENTNET_AGENTS_DIR = agents;
  for (const n of ["tdd", "brand"]) put(join(lib, "skills", n, "SKILL.md"), n);
  put(join(lib, "plugins", "lsp", ".claude-plugin", "plugin.json"), {});
  put(join(lib, "servers.json"), { house: { command: "$LIBRARY/h" }, keyed: { command: "k", env: { K: "${SHOP_KEY}", L: "${LANG}" }, keys: ["SHOP_KEY"] }, careless: { command: "c", args: ["${OTHER}"] } });
  const base = put(join(agents, "base", "setup.json"), { hooks: { PreToolUse: [hook("python3 $LIBRARY/hooks/guard.py")] }, settings: { autoMode: { on: 1 } }, permissions: { defaultMode: "auto", allow: ["Read"], deny: ["Bash(sudo rm:*)"] } });
  const where: Where = { project, vars: { SHOP_KEY: "1" } };
  const def = (fields = "") => readDef(put(join(agents, "types", "builder", "setup.json"), Bun.YAML.parse(fields) ?? {}));
  return { t, agents, lib, where, def, guard, base, rules, project };
}

describe("readDef", () => {
  const { t, def } = machine();
  test("the name is that of the folder; fields that are not there are empty", () => {
    expect(def("description: x\nskills: [tdd]\nservers: [house]\nkeys: [SHOP_KEY]\nchrome: true\ntools: [Read, Bash]")).toMatchObject({ name: "builder", skills: ["tdd"], servers: ["house"], keys: ["SHOP_KEY"], chrome: true, tools: ["Read", "Bash"], plugins: [], common: true, account: "main" });
  });
  test("every bad field is named in one error; a server is a name and is never written out here", () => {
    expect(() => def("skils: [tdd]\nmodel: 3\nskills: tdd\nchrome: yes please\nhooks: { PreToolUse: guard }\nservers: [{ chat: { command: c } }]")).toThrow(/skils.*model.*skills.*chrome.*hooks.*servers/s);
  });
  test("a name cannot leave its folder, and a variable that agentnet sets cannot be named", () => {
    for (const k of ["skills", "plugins", "servers"]) expect(() => def(`${k}: [../../x]`)).toThrow(k);
    for (const v of ["AGENTNET_ROOT_TOKEN_FILE", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN", "A=B"]) expect(() => def(`keys: [${v}]`)).toThrow("keys");
  });
  test("a file that is no JSON object, has another name, or is not there, is refused", () => {
    const f = put(join(t, "x", "setup.json"), "text");
    expect(() => readDef(f)).toThrow(f); expect(() => readDef(put(f, "[]"))).toThrow("not an object"); expect(() => readDef(`${f}.no`)).toThrow("cannot read"); expect(() => readDef(put(join(t, "x", "y.json"), "{}"))).toThrow("setup.json");
  });
});

describe("resolveDef", () => {
  test("a type can set a Claude Code setting of its own, so nothing that comes with Claude Code is a fixed choice", () => {
    const m = machine(), r = resolveDef(m.def("settings: { enabledPlugins: { x@builtin: false } }"), m.where);
    expect(r.settings).toEqual({ autoMode: { on: 1 }, enabledPlugins: { "x@builtin": false } });
  });
  test("a good setup gives its own things from the library on top of the base", () => {
    const m = machine(), r = resolveDef(m.def("skills: [tdd]\nservers: [house, keyed]\nplugins: [lsp]"), m.where);
    expect(r.missing).toEqual([]); expect(r.skills).toEqual({ tdd: join(m.lib, "skills", "tdd") }); expect(r.plugins).toEqual({ lsp: join(m.lib, "plugins", "lsp") });
    expect(r.mcpServers).toEqual({ house: { command: join(m.lib, "h") }, keyed: { command: "k", env: { K: "${SHOP_KEY}", L: "${LANG}" } } }); expect(r.env).toEqual(["SHOP_KEY"]); // the key of its server, by name
    expect(r.rules).toEqual([m.rules]); expect(r.hooks.PreToolUse).toEqual([hook(`python3 ${m.guard}`)]); expect(Object.keys(r.hooks)).toEqual(["PreToolUse", "Elicitation"]); expect(String(r.hooks.Elicitation![0]!.hooks[0]!.command)).toMatch(/hooks\/elicitation\.ts"$/); // agentnet's own hook: a connector's question goes to the chat (AGENT-1325) expect(r.hookFiles).toEqual([m.guard]); expect(r.settings).toEqual({ autoMode: { on: 1 } });
    expect(r.permissions).toEqual({ defaultMode: "auto", allow: ["Read"], deny: ["Bash(sudo rm:*)"] });
  });
  test("a server entry reaches Claude Code without the fields that are only for agentnet's pages", () => {
    const m = machine();
    put(join(m.lib, "servers.json"), { shop: { command: "s", args: ["--x"], keys: [], label: "Shop", about: "buys", scopes: ["read"], clientHelp: "see docs", browser: "main", auth: { kind: "oauth" } } });
    expect(resolveDef(m.def("servers: [shop]"), m.where).mcpServers).toEqual({ shop: { command: "s", args: ["--x"] } });
  });
  test("each named thing that is not there is named, all at once", () => {
    const m = machine(); rmSync(m.guard); rmSync(m.rules); const r = resolveDef(m.def("skills: [tdd, nope]\nservers: [ghost, keyed, careless]\nplugins: [none]\nkeys: [NO_SUCH]\nhooks: { Stop: [{ hooks: [{ type: command, command: 'python3 /no/hook.py' }] }] }"), { ...m.where, vars: {} });
    expect(r.missing).toEqual(["skill nope", "plugin none", "server ghost", "key NO_SUCH", "key SHOP_KEY", "key OTHER (not in the keys of the server careless)", `hook file ${m.guard}`, "hook file /no/hook.py"]);
  });
  test("its own hooks, rights and rules come on top of the base", () => {
    const m = machine(), own = put(join(m.project, "own.py"), "x"), more = put(join(m.agents, "types", "builder", "rules.md"), "mine");
    const r = resolveDef(m.def(`hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: command, command: 'python3 $CLAUDE_PROJECT_DIR/own.py' }] }] }\npermissions: { defaultMode: dontAsk, allow: [WebFetch], deny: [Bash(kill *)] }`), m.where);
    expect(r.missing).toEqual([]); expect(r.hooks.PreToolUse).toHaveLength(2); expect(r.hookFiles).toEqual([m.guard, own]); expect(r.rules).toEqual([m.rules, more]);
    expect(r.permissions).toEqual({ defaultMode: "dontAsk", allow: ["Read", "WebFetch"], deny: ["Bash(sudo rm:*)", "Bash(kill *)"] });
    expect(resolveDef(m.def("common: false"), m.where)).toMatchObject({ rules: [more], hookFiles: [m.guard] });
  });
  test("a base that is broken is named; one that is gone is the shipped base: its hooks and rights would be lost without a word", () => {
    const m = machine(), d = m.def(); put(m.base, { hooks: { PreToolUse: "guard" }, permision: {} }); expect(resolveDef(d, m.where).missing).toEqual([`field hooks of ${m.base} (bad)`, `field permision of ${m.base} (bad)`]);
    for (const x of ["{", "[]"]) { put(m.base, x); expect(resolveDef(d, m.where).missing).toEqual([`file ${m.base}`]); } rmSync(m.base); expect(resolveDef(d, m.where).missing).toEqual([]); // no file: the base that ships with agentnet
    put(m.base, {}); expect(resolveDef(d, m.where)).toMatchObject({ missing: [], hooks: {}, permissions: { allow: [], deny: [] } }); // no opinion of its own: an empty base is a base
  });
});

test("shared servers and plugins reach every type", () => {
  const m = machine();
  put(join(m.lib, "h"), "program");
  put(m.base, { servers: ["house"], plugins: ["lsp"] });
  const r = resolveDef(m.def(), m.where);
  expect(r.missing).toEqual([]);
  expect(r.mcpServers).toEqual({ house: { command: join(m.lib, "h") } });
  expect(r.plugins).toEqual({ lsp: join(m.lib, "plugins", "lsp") });
});

test("standing off removes items from the base", () => {
  const m = machine();
  put(m.base, { skills: ["tdd"], servers: ["house"], plugins: ["lsp"] });
  const identity = m.def();
  const agent = mergeOwn(join(m.agents, "agents", "one", "setup.json"), "one", { off: { skills: ["tdd"], servers: ["house"], plugins: ["lsp"] } }, identity);
  const r = resolveDef(agent, m.where);
  expect(r.skills).toEqual({}); expect(r.mcpServers).toEqual({}); expect(r.plugins).toEqual({});
});

test("unavailable base entries warn without blocking a start", () => {
  const m = machine();
  put(m.base, { skills: ["gone"], servers: ["keyed", "absent"], plugins: ["gone"] });
  const r = resolveDef(m.def(), { ...m.where, vars: {} });
  expect(r.missing).toEqual([]); expect(r.mcpServers).toEqual({});
  expect(r.warnings.length).toBeGreaterThan(0);
  expect(resolveDef(m.def("servers: [keyed]"), { ...m.where, vars: {} }).missing).toContain("key SHOP_KEY");
});

test("a standing setup accepts off for shared plugins", () => {
  const m = machine(); m.def();
  put(m.base, { plugins: ["lsp"] });
  const file = put(join(m.agents, "agents", "one", "setup.json"), { identity: "builder", off: { plugins: ["lsp"] } });
  expect(resolveDef(readDef(file), m.where).plugins).toEqual({});
});

test("base server with a missing program or folder is omitted with a warning", () => {
  const m = machine();
  put(join(m.lib, "servers.json"), { noProgram: { command: join(m.t, "absent") }, noFolder: { command: "/bin/sh", cwd: join(m.t, "absent") } });
  put(m.base, { servers: ["noProgram", "noFolder"] });
  const r = resolveDef(m.def(), m.where);
  expect(r.missing).toEqual([]); expect(r.mcpServers).toEqual({});
  expect(r.warnings).toEqual(["server noProgram is unavailable", "server noFolder is unavailable"]);
});

test("HTTP header references reach the default runtime without key values", () => {
  const m = machine();
  put(join(m.lib, "servers.json"), { remote: { type: "http", url: "https://example.test/mcp", headers: { Authorization: "Bearer ${REMOTE_KEY}" }, keys: ["REMOTE_KEY"] } });
  put(m.base, { servers: ["remote"] });
  const r = resolveDef(m.def(), { ...m.where, vars: { REMOTE_KEY: "fixture-secret" } });
  expect(r.missing).toEqual([]); expect(r.mcpServers.remote).toEqual({ type: "http", url: "https://example.test/mcp", headers: { Authorization: "Bearer ${REMOTE_KEY}" } });
  expect(JSON.stringify(r)).not.toContain("fixture-secret");
});
