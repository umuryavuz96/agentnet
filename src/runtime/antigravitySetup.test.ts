// AGENT-1262 B3, design check 4: the Antigravity writer puts the whole setup into the agent's own home. No `agy` runs here: the files are the proof.
// The provider's own lists are proved live (PROBE-1262-Antigravity.md, ANTIGRAVITY-LIVE.md).
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeConfig } from "./antigravityConfig";
import { AGY_VISIBLE, applyAntigravitySetup, permissionRules, splitRules } from "./antigravitySetup";
import type { SetupBundle } from "./setup";

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "agy-setup-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const P = { bun: "/bin/bun", bridge: "/repo/plugin/bridge" };
const json = (f: string) => JSON.parse(readFileSync(f, "utf8"));

function fixture(): SetupBundle {
  const lib = tmp();
  for (const n of ["tdd", "review"]) { mkdirSync(join(lib, n, "refs"), { recursive: true }); writeFileSync(join(lib, n, "SKILL.md"), `---\nname: ${n}\ndescription: d ${n}\n---\nbody\n`); writeFileSync(join(lib, n, "refs", "a.md"), "ref"); }
  return {
    agent: "a-1", project: "/p", work: "/p", skills: { tdd: join(lib, "tdd"), review: join(lib, "review") },
    mcpServers: {
      local: { command: "node", args: ["srv.js"], env: { PLAIN: "1", KEYED: "${MY_KEY}" } },
      expand: { command: "node", args: ["--root", "${WORK_DIR}/x"] },
      web: { type: "http", url: "https://mcp.example.test/mcp", headersHelper: "token-helper" },
      open: { type: "http", url: "https://open.example.test/mcp" },
      secret: { type: "http", url: "https://s.example.test/mcp", headers: { Authorization: "Bearer SECRET-VALUE" } },
    },
    keys: ["MY_KEY"], lifted: { skills: {}, mcpServers: {}, hooks: {} }, rules: { text: "Rule one.\n\nRule two.", files: [] },
    permissions: { allow: ["Bash(git status:*)", "mcp__local__ping"], ask: ["Bash(git push *)", "WebFetch(domain:example.test)"], deny: ["Bash(rm -rf:*)", "Read(/secret/**)", "Edit(/etc/**)", "mcp__web", "Bash(*glob inside*)", "Task(x)"] },
    hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "check.sh", timeout: 5 }] }], Stop: [{ hooks: [{ type: "command", command: "done.sh" }] }], UserPromptSubmit: [{ hooks: [{ type: "command", command: "p.sh" }] }], SessionEnd: [{ hooks: [{ type: "command", command: "end.sh" }] }] },
    droppedAtBuild: ["plugin pl"],
  };
}

test("skills: each folder is copied whole into config/skills/<name>; a stale folder goes", () => {
  const home = tmp(); mkdirSync(join(home, ".gemini", "config", "skills", "old"), { recursive: true });
  const rep = applyAntigravitySetup(home, fixture(), P);
  const sk = join(home, ".gemini", "config", "skills");
  expect(readdirSync(sk).sort()).toEqual(["review", "tdd"]);
  expect(existsSync(join(sk, "tdd", "SKILL.md"))).toBe(true); expect(existsSync(join(sk, "tdd", "refs", "a.md"))).toBe(true);
  expect(rep.applied.skills.sort()).toEqual(["review", "tdd"]);
});

test("mcp_config.json: the agentnet entry stays, the bundle's servers come in, an old one goes, no secret value is written", () => {
  const home = tmp();
  writeConfig(home, P); // the adapter's own file (agentnet)
  const f = join(home, ".gemini", "config", "mcp_config.json"), old = json(f); old.mcpServers.stale = { command: "x" }; writeFileSync(f, JSON.stringify(old));
  const rep = applyAntigravitySetup(home, fixture(), P), m = json(f).mcpServers;
  expect(Object.keys(m).sort()).toEqual(["agentnet", "expand", "local", "open", "web"]);
  expect(m.local).toEqual({ command: "sh", args: ["-c", 'export KEYED="${MY_KEY}"; exec "node" "srv.js"'], env: { PLAIN: "1" }, disabled: false }); // agy does not expand ${VAR}: sh does
  expect(m.expand.command).toBe("sh"); expect(m.expand.args[1]).toContain('"${WORK_DIR}/x"');
  expect(m.open).toEqual({ url: "https://open.example.test/mcp", disabled: false });
  expect(m.web.command).toBe("/bin/bun"); expect(m.web.args).toEqual(["/repo/plugin/bridge/mcp-http.ts", "--url", "https://mcp.example.test/mcp", "--token-helper", "token-helper"]);
  expect(readFileSync(f, "utf8")).not.toContain("SECRET-VALUE");
  expect(rep.dropped.find((d) => d.part === "mcpServers" && d.item === "secret")?.why).toContain("header");
  expect(rep.applied.mcpServers.sort()).toEqual(["expand", "local", "open", "web"]);
});

test("rules: files with trigger always_on, each under 24,000 bytes; old agentnet files go", () => {
  const home = tmp(), dir = join(home, ".gemini", "config", "rules"); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "agentnet-setup-9.md"), "old"); writeFileSync(join(dir, "owner.md"), "keep");
  const big = fixture(); big.rules.text = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} ` + "x".repeat(1500)).join("\n\n");
  applyAntigravitySetup(home, big, P);
  const files = readdirSync(dir).filter((n) => n.startsWith("agentnet-setup-")).sort();
  expect(files.length).toBeGreaterThan(1); expect(files).not.toContain("agentnet-setup-9.md"); expect(existsSync(join(dir, "owner.md"))).toBe(true);
  for (const n of files) { const t = readFileSync(join(dir, n), "utf8"); expect(Buffer.byteLength(t)).toBeLessThan(24000); expect(t.startsWith("---\ntrigger: always_on\n---\n")).toBe(true); }
  expect(splitRules("a\n\nb", 100)).toEqual(["a\n\nb"]);
  expect(splitRules("x".repeat(30), 10).every((c) => c.length <= 10)).toBe(true);
});

test("permissions: Claude rules map to agy rules in antigravity-cli/settings.json; the trusted workspace stays; the rest is reported", () => {
  const home = tmp(), f = join(home, ".gemini", "antigravity-cli", "settings.json"); mkdirSync(join(home, ".gemini", "antigravity-cli"), { recursive: true }); writeFileSync(f, JSON.stringify({ trustedWorkspaces: ["/p"], permissions: { allow: ["command(old)"] } }));
  const rep = applyAntigravitySetup(home, fixture(), P), s = json(f);
  expect(s.trustedWorkspaces).toEqual(["/p"]);
  expect(s.permissions.allow).toEqual(["command(git status)", "mcp(local/ping)"]);
  expect(s.permissions.ask).toEqual(["command(git push)", "read_url(example.test)"]);
  expect(s.permissions.deny).toEqual(["command(rm -rf)", "read_file(/secret/**)", "write_file(/etc/**)", "mcp(web/*)"]);
  expect(rep.dropped.filter((d) => d.part === "permissions").map((d) => d.item).sort()).toEqual(["deny Bash(*glob inside*)", "deny Task(x)"]);
  expect(permissionRules({ allow: [], ask: [], deny: ["Bash(a b *)", "Bash(npm:*)", "Bash(ls)"] }).map.deny).toEqual(["command(a b)", "command(npm)", "command(ls)"]);
});

test("hooks: with the shim, one named hook; tool events grouped, the rest flat; UserPromptSubmit is PreInvocation and reported approximate; no SessionEnd", () => {
  const home = tmp(), rep = applyAntigravitySetup(home, fixture(), { ...P, shim: true }), h = json(join(home, ".gemini", "config", "hooks.json"))["agentnet-setup"];
  expect(h.enabled).toBe(true);
  expect(h.PreToolUse).toEqual([{ matcher: "Bash", hooks: [{ type: "command", command: "/bin/bun /repo/plugin/bridge/hook.ts antigravity run -- check.sh", timeout: 5 }] }]);
  expect(h.Stop).toEqual([{ type: "command", command: "/bin/bun /repo/plugin/bridge/hook.ts antigravity run -- done.sh", timeout: 30 }]);
  expect(h.PreInvocation[0].command).toContain("p.sh");
  expect(h.SessionEnd).toBeUndefined();
  expect(rep.dropped.find((d) => d.part === "hooks" && d.item === "SessionEnd")?.why).toContain("no equal");
  expect(rep.dropped.find((d) => d.part === "hooks" && d.item === "UserPromptSubmit")?.why).toContain("approximate");
});

test("hooks without the shim (not built yet): every hook is reported dropped and no hooks file is written", () => {
  const home = tmp(), rep = applyAntigravitySetup(home, fixture(), P);
  expect(existsSync(join(home, ".gemini", "config", "hooks.json"))).toBe(false);
  expect(rep.dropped.filter((d) => d.part === "hooks").length).toBe(4);
});

test("report: plugins dropped at build are named; visible lists what the CLI still shows; a second run changes nothing", () => {
  const home = tmp(), a = applyAntigravitySetup(home, fixture(), P), b = applyAntigravitySetup(home, fixture(), P);
  expect(a.dropped.find((d) => d.part === "plugins")?.item).toBe("plugin pl");
  expect(a.visible).toEqual([...AGY_VISIBLE]); expect(AGY_VISIBLE.join(" ")).toContain(".agents/skills");
  expect(b.applied).toEqual(a.applied); expect(b.files.sort()).toEqual(a.files.sort());
  expect(a.files.every((f) => f.startsWith(home))).toBe(true);
});
