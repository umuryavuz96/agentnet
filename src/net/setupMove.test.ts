import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { applyMove, previewMove, undoMove } from "./setupMove";
import { defaultConfigDir, userStateFile } from "../core/layout";

const put = (p: string, value: string) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, value); };
const world = () => { const home = mkdtempSync(join(tmpdir(), "move-home-")); return { home, source: defaultConfigDir(home), agents: join(home, ".agents"), root: join(home, "service") }; };

test("preview and copy an existing setup without leaking secrets; undo restores it", () => {
  const w = world();
  put(join(w.source, "skills", "make", "SKILL.md"), "make");
  put(join(w.source, "rules", "work.md"), "work rules");
  put(join(w.source, "settings.json"), JSON.stringify({ permissions: { allow: ["Read"] }, hooks: { Stop: [{ hooks: [{ type: "command", command: "echo done" }] }] } }));
  put(userStateFile(w.home), JSON.stringify({ mcpServers: { shop: { command: "node", env: { SHOP_KEY: "made-up-secret" } } } }));
  const before = readFileSync(userStateFile(w.home), "utf8");
  const p = previewMove(w); expect(p.items.map((x) => x.kind)).toEqual(expect.arrayContaining(["skill", "rule", "server", "hook", "permission"]));
  expect(JSON.stringify(p)).not.toContain("made-up-secret");
  const result = applyMove(w, p.id, p.items.filter((i) => i.canMove).map((i) => i.id));
  expect(result.ok).toBe(true); expect(JSON.stringify(result)).not.toContain("made-up-secret");
  const base = JSON.parse(readFileSync(join(w.agents, "base", "setup.json"), "utf8"));
  expect(base.skills).toContain("make"); expect(base.servers).toContain("shop");
  expect(readFileSync(join(w.agents, "library", "servers.json"), "utf8")).not.toContain("made-up-secret");
  expect(readFileSync(userStateFile(w.home), "utf8")).toBe(before);
  expect(undoMove(w).ok).toBe(true); expect(existsSync(join(w.agents, "base", "setup.json"))).toBe(false);
  expect(readFileSync(userStateFile(w.home), "utf8")).toBe(before);
});

test("an empty source offers nothing and existing targets stay untouched", () => {
  const w = world(); expect(previewMove(w).items).toEqual([]);
  put(join(w.source, "skills", "make", "SKILL.md"), "source");
  put(join(w.agents, "library", "skills", "make", "SKILL.md"), "owner");
  const p = previewMove(w); expect(p.items[0]?.canMove).toBe(false);
  expect(readFileSync(join(w.agents, "library", "skills", "make", "SKILL.md"), "utf8")).toBe("owner");
});

test("server key conflicts get separate private names and undo keeps later edits", () => {
  const w = world();
  put(join(w.root, "config", "agent-keys.env"), "TOKEN='old'\n");
  put(userStateFile(w.home), JSON.stringify({ mcpServers: { shop: { command: "node", env: { TOKEN: "new" } }, unsafe: { command: "node", args: ["--token", "private"] } } }));
  const p = previewMove(w), unsafe = p.items.find((i) => i.name === "unsafe")!;
  expect(unsafe.canMove).toBe(false); expect(JSON.stringify(p)).not.toContain("private");
  expect(applyMove(w, p.id, p.items.filter((i) => i.canMove).map((i) => i.id)).ok).toBe(true);
  expect(readFileSync(join(w.root, "config", "agent-keys.env"), "utf8")).toContain("SHOP_TOKEN='new'");
  const catalog = JSON.parse(readFileSync(join(w.agents, "library", "servers.json"), "utf8"));
  expect(catalog.shop.env.TOKEN).toBe("${SHOP_TOKEN}");
  put(join(w.agents, "library", "servers.json"), "owner edit");
  expect(undoMove(w).kept).toEqual(["library/servers.json"]); expect(readFileSync(join(w.agents, "library", "servers.json"), "utf8")).toBe("owner edit");
});

test("unavailable referenced keys are reported before copying", () => {
  const w = world(); put(userStateFile(w.home), JSON.stringify({ mcpServers: { shop: { command: "node", env: { TOKEN: "${MISSING}" } } } }));
  const p = previewMove(w); expect(p.items[0]?.canMove).toBe(false); expect(p.items[0]?.why).toContain("key");
});

test("undo finishes when an edited file is kept", () => {
  const w = world(); put(join(w.source, "rules", "work.md"), "source"); put(join(w.source, "skills", "one", "SKILL.md"), "skill");
  const p = previewMove(w); expect(applyMove(w, p.id, p.items.map((i) => i.id)).ok).toBe(true);
  put(join(w.agents, "base", "rules.md"), "edited"); expect(undoMove(w).kept).toEqual(["base/rules.md"]);
  const next = previewMove(w), rule = next.items.find((i) => i.kind === "rule")!, skill = next.items.find((i) => i.kind === "skill")!;
  expect(rule.canMove).toBe(false); expect(rule.why).toContain("already exist");
  expect(applyMove(w, next.id, [skill.id]).ok).toBe(true);
});

test("installed plugins are offered while disabled or missing plugins are explained", () => {
  const w = world(), plugin = join(w.source, "plugins", "cache", "tool");
  put(join(plugin, ".claude-plugin", "plugin.json"), "{}");
  put(join(w.source, "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "tool@market": [{ installPath: plugin }] } }));
  put(join(w.source, "settings.json"), JSON.stringify({ enabledPlugins: { "tool@market": true, "missing@market": true } }));
  const p = previewMove(w); expect(p.items.find((i) => i.name === "tool")?.canMove).toBe(true);
  expect(p.items.find((i) => i.name === "missing")?.canMove).toBe(false);
  expect(applyMove(w, p.id, p.items.filter((i) => i.canMove).map((i) => i.id)).ok).toBe(true);
  expect(existsSync(join(w.agents, "library", "plugins", "tool", ".claude-plugin", "plugin.json"))).toBe(true);
});

test("local settings add user hooks and permissions to the preview", () => {
  const w = world();
  put(join(w.source, "settings.json"), JSON.stringify({ permissions: { allow: ["Read"] } }));
  put(join(w.source, "settings.local.json"), JSON.stringify({ permissions: { deny: ["Write"] } }));
  const p = previewMove(w); expect(p.items.filter((i) => i.kind === "permission").map((i) => i.name.split(":")[0])).toEqual(["allow", "deny"]);
});

test("hook scripts are copied and their commands point to the library", () => {
  const w = world(), script = join(w.source, "hooks", "guard.sh"); put(script, "#!/bin/sh\nexit 0\n");
  put(join(w.source, "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: `sh ${script}` }] }] } }));
  const p = previewMove(w), hook = p.items.find((i) => i.kind === "hook")!;
  expect(hook.canMove).toBe(true);
  expect(applyMove(w, p.id, [hook.id]).ok).toBe(true);
  const base = JSON.parse(readFileSync(join(w.agents, "base", "setup.json"), "utf8"));
  expect(base.hooks.Stop[0].hooks[0].command).toBe("sh $LIBRARY/hooks/guard.sh");
  expect(readFileSync(join(w.agents, "library", "hooks", "guard.sh"), "utf8")).toBe(readFileSync(script, "utf8"));
});

test("permission rules can be chosen one at a time", () => {
  const w = world(); put(join(w.source, "settings.json"), JSON.stringify({ permissions: { allow: ["Read", "Write"] } }));
  const p = previewMove(w), permissions = p.items.filter((i) => i.kind === "permission");
  expect(permissions).toHaveLength(2); expect(permissions[0]!.name).toContain("Read");
  expect(applyMove(w, p.id, [permissions[0]!.id]).ok).toBe(true);
  expect(JSON.parse(readFileSync(join(w.agents, "base", "setup.json"), "utf8")).permissions.allow).toEqual(["Read"]);
});

test("a broken existing base is never overwritten", () => {
  const w = world(), base = join(w.agents, "base", "setup.json");
  put(base, "{broken"); put(join(w.source, "skills", "one", "SKILL.md"), "source");
  const p = previewMove(w); expect(p.items[0]?.canMove).toBe(false); expect(readFileSync(base, "utf8")).toBe("{broken");
});

test("adding shared keys preserves the existing key file text", () => {
  const w = world(), file = join(w.root, "config", "agent-keys.env");
  put(file, "# keep this comment\nexport TOKEN='old'\n");
  put(userStateFile(w.home), JSON.stringify({ mcpServers: { shop: { command: "node", env: { TOKEN: "new" } } } }));
  const p = previewMove(w); expect(applyMove(w, p.id, p.items.map((i) => i.id)).ok).toBe(true);
  expect(readFileSync(file, "utf8")).toStartWith("# keep this comment\nexport TOKEN='old'\n");
  expect(readFileSync(file, "utf8")).toContain("SHOP_TOKEN='new'");
  expect(statSync(file).mode & 0o777).toBe(0o600); expect(statSync(dirname(file)).mode & 0o777).toBe(0o700);
  const backups = readdirSync(join(w.root, "setup-move")).filter((n) => n.startsWith("backup-"));
  expect(backups.length).toBeGreaterThan(0); for (const n of backups) expect(statSync(join(w.root, "setup-move", n)).mode & 0o777).toBe(0o600);
});

test("a parent folder name does not make an owner hook an agentnet hook", () => {
  const w = world(); const nested = join(w.home, "agentnet-demo"); w.source = join(nested, "config");
  const script = join(w.source, "hooks", "check.sh"); put(script, "exit 0");
  put(join(w.source, "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: `sh ${script}` }] }] } }));
  expect(previewMove(w).items[0]?.canMove).toBe(true);
});

test("agentnet hooks and plugins are not copied twice", () => {
  const w = world();
  put(join(w.source, "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "/opt/agentnet/hooks/check.sh" }] }] }, enabledPlugins: { "agentnet@market": true } }));
  const p = previewMove(w); expect(p.items.find((i) => i.kind === "hook")?.canMove).toBe(false); expect(p.items.some((i) => i.kind === "plugin")).toBe(false);
});

test("a source changed after preview is not copied", () => {
  const w = world(), file = join(w.source, "skills", "one", "SKILL.md"); put(file, "first");
  const p = previewMove(w); put(file, "changed");
  expect(applyMove(w, p.id, [p.items[0]!.id]).ok).toBe(false);
  expect(existsSync(join(w.agents, "base", "setup.json"))).toBe(false);
});

test("safe server arguments and URLs move, while secret-like values stay", () => {
  const w = world(); put(userStateFile(w.home), JSON.stringify({ mcpServers: {
    npm: { command: "npx", args: ["-y", "@scope/server-package"] },
    web: { type: "http", url: "https://example.test/mcp?version=1" },
    token: { command: "node", args: ["--token", "madeup-secret"] },
    urlSecret: { type: "http", url: "https://example.test/mcp?key=abc123abc123abc123abc123" },
  } }));
  const p = previewMove(w); expect(p.items.find((i) => i.name === "npm")?.canMove).toBe(true); expect(p.items.find((i) => i.name === "web")?.canMove).toBe(true);
  expect(p.items.find((i) => i.name === "token")?.canMove).toBe(false); expect(p.items.find((i) => i.name === "urlSecret")?.canMove).toBe(false);
  expect(JSON.stringify(p)).not.toContain("madeup-secret");
});

test("HTTP header values move to private keys and the library keeps references", () => {
  const w = world(); put(userStateFile(w.home), JSON.stringify({ mcpServers: { remote: { type: "http", url: "https://example.test/mcp", headers: { Authorization: "Bearer madeup-header-secret", "X-Api-Key": "another-madeup-secret" } } } }));
  const p = previewMove(w); expect(p.items[0]?.canMove).toBe(true); expect(JSON.stringify(p)).not.toContain("madeup-header-secret");
  expect(applyMove(w, p.id, [p.items[0]!.id]).ok).toBe(true);
  const entry = JSON.parse(readFileSync(join(w.agents, "library", "servers.json"), "utf8")).remote;
  expect(entry.headers.Authorization).toMatch(/^Bearer \$\{\w+\}$/); expect(entry.headers["X-Api-Key"]).toMatch(/^\$\{\w+\}$/);
  expect(JSON.stringify(entry)).not.toContain("madeup-header-secret");
});

test("a skill link inside home copies its contents, while outside and nested links are refused", () => {
  const w = world(), { symlinkSync } = require("node:fs"), skills = join(w.source, "skills");
  const target = join(w.home, "shared", "one"); put(join(target, "SKILL.md"), "hello"); mkdirSync(skills, { recursive: true }); symlinkSync(target, join(skills, "one"));
  const outside = mkdtempSync(join(tmpdir(), "outside-")); put(join(outside, "SKILL.md"), "outside"); symlinkSync(outside, join(skills, "outside"));
  const p = previewMove(w); expect(p.items.find((i) => i.name === "one")?.canMove).toBe(true); expect(p.items.find((i) => i.name === "outside")?.canMove).toBe(false);
  expect(applyMove(w, p.id, [p.items.find((i) => i.name === "one")!.id]).ok).toBe(true);
  expect(readFileSync(join(w.agents, "library", "skills", "one", "SKILL.md"), "utf8")).toBe("hello");
});

test("scoped rules are refused and guide imports are expanded inside the source", () => {
  const w = world(); put(join(w.source, "rules", "scoped.md"), "---\npaths: [src/**]\n---\nscoped\n");
  put(join(w.source, "CLAUDE.md"), "Start\n@notes.md\nEnd\n"); put(join(w.source, "notes.md"), "Imported text");
  const p = previewMove(w), scoped = p.items.find((i) => i.name === "scoped.md")!, guide = p.items.find((i) => i.name === "CLAUDE.md")!;
  expect(scoped.canMove).toBe(false); expect(scoped.why).toBe("It loads only for some files."); expect(guide.canMove).toBe(true);
  expect(applyMove(w, p.id, [guide.id]).ok).toBe(true);
  expect(readFileSync(join(w.agents, "base", "rules.md"), "utf8")).toContain("Imported text");
});

test("unsafe guide imports name the blocked import", () => {
  const w = world(); put(join(w.source, "CLAUDE.md"), "Read @../outside.md\n"); put(join(w.home, "outside.md"), "not moved");
  const guide = previewMove(w).items.find((i) => i.name === "CLAUDE.md")!;
  expect(guide.canMove).toBe(false); expect(guide.why).toContain("outside.md");
});

test("a linked skill in a secret folder and a nested link are refused", () => {
  const w = world(), { symlinkSync } = require("node:fs"), skills = join(w.source, "skills"); mkdirSync(skills, { recursive: true });
  const secret = join(w.home, ".ssh", "private-skill"); put(join(secret, "SKILL.md"), "secret"); symlinkSync(secret, join(skills, "secret"));
  const dir = join(w.home, "shared", "nested"); put(join(dir, "SKILL.md"), "ok"); symlinkSync(secret, join(dir, "ref")); symlinkSync(dir, join(skills, "nested"));
  const p = previewMove(w); expect(p.items.find((i) => i.name === "secret")?.canMove).toBe(false); expect(p.items.find((i) => i.name === "nested")?.canMove).toBe(false);
});

test("server checks accept long package names and reject key prefixes in arguments", () => {
  const w = world(); put(userStateFile(w.home), JSON.stringify({ mcpServers: {
    normal: { command: "npx", args: ["-y", "@scope/a-very-long-package1234567890"] },
    bad: { command: "node", args: ["sk-madeupcredential"] },
    dangerous: { command: "node", args: ["--header=Authorization: Bearer hidden"] },
    path: { type: "http", url: "https://example.test/aB1234567890cdEF123456" },
  } }));
  const p = previewMove(w); expect(p.items.find((i) => i.name === "normal")?.canMove).toBe(true);
  for (const n of ["bad", "dangerous", "path"]) expect(p.items.find((i) => i.name === n)?.canMove).toBe(false);
  expect(JSON.stringify(p)).not.toContain("hidden");
});

test("header references copy into a server-specific private name", () => {
  const w = world(); put(join(w.root, "config", "agent-keys.env"), "TOKEN='old'\n");
  put(userStateFile(w.home), JSON.stringify({ mcpServers: { remote: { type: "http", url: "https://example.test/mcp", headers: { Authorization: "Bearer ${TOKEN}" } } } }));
  const p = previewMove(w); expect(p.items[0]?.canMove).toBe(true); expect(applyMove(w, p.id, [p.items[0]!.id]).ok).toBe(true);
  const entry = JSON.parse(readFileSync(join(w.agents, "library", "servers.json"), "utf8")).remote;
  expect(entry.headers.Authorization).toBe("Bearer ${REMOTE_AUTHORIZATION}");
  expect(readFileSync(join(w.root, "config", "agent-keys.env"), "utf8")).toContain("REMOTE_AUTHORIZATION='old'");
});

test("the copy result keeps counts without item names or key values", async () => {
  const { moveCounts } = await import("./setupMove"); const w = world();
  put(join(w.source, "skills", "one", "SKILL.md"), "contents");
  put(userStateFile(w.home), JSON.stringify({ mcpServers: { tool: { command: "node", env: { KEY: "madeup-secret" } } } }));
  const p = previewMove(w); expect(applyMove(w, p.id, p.items.map((i) => i.id)).ok).toBe(true);
  expect(moveCounts(w)).toEqual({ skill: 1, server: 1 });
  expect(JSON.stringify(moveCounts(w))).not.toContain("madeup-secret");
  expect(undoMove(w).ok).toBe(true); expect(moveCounts(w)).toBeNull();
});

test("undo returns kept paths relative to the agent setup", () => {
  const w = world(); put(join(w.source, "rules", "work.md"), "source");
  const p = previewMove(w); expect(applyMove(w, p.id, [p.items[0]!.id]).ok).toBe(true);
  put(join(w.agents, "base", "rules.md"), "owner edit");
  expect(undoMove(w).kept).toEqual(["base/rules.md"]);
});

test("undo archives kept backups and permits a later copy", () => {
  const w = world(), base = join(w.agents, "base", "setup.json");
  put(base, '{"description":"original"}\n'); put(join(w.source, "skills", "one", "SKILL.md"), "skill");
  const p = previewMove(w); expect(applyMove(w, p.id, [p.items[0]!.id]).ok).toBe(true);
  put(base, '{"description":"changed"}\n');
  const result = undoMove(w); expect(result.kept).toEqual(["base/setup.json"]); expect(result.backup).toMatch(/^setup-move\/kept-/);
  const archived = join(w.root, result.backup!); expect(statSync(archived).mode & 0o777).toBe(0o700);
  const files = readdirSync(archived); expect(files.length).toBeGreaterThan(0);
  for (const n of files) expect(statSync(join(archived, n)).mode & 0o777).toBe(0o600);
  expect(files.filter((n) => n.startsWith("backup-")).some((n) => readFileSync(join(archived, n), "utf8").includes("original"))).toBe(true);
  const next = previewMove(w); expect(next.items[0]?.canMove).toBe(true); expect(applyMove(w, next.id, [next.items[0]!.id]).ok).toBe(true);
});

test("mixed hook groups copy only the owner hook and keep the matcher", () => {
  const w = world();
  put(join(w.source, "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "/opt/agentnet/hooks/check.sh" }, { type: "command", command: "echo owner" }] }] } }));
  const p = previewMove(w), hook = p.items.find((i) => i.kind === "hook")!;
  expect(hook.canMove).toBe(true); expect(applyMove(w, p.id, [hook.id]).ok).toBe(true);
  const base = JSON.parse(readFileSync(join(w.agents, "base", "setup.json"), "utf8"));
  expect(base.hooks.PreToolUse).toEqual([{ matcher: "Bash", hooks: [{ type: "command", command: "echo owner" }] }]);
});

test("undo reports a file when its backup is missing", () => {
  const w = world(), base = join(w.agents, "base", "setup.json"), { rmSync } = require("node:fs");
  put(base, '{"description":"original"}\n'); put(join(w.source, "skills", "one", "SKILL.md"), "skill");
  const p = previewMove(w); expect(applyMove(w, p.id, [p.items[0]!.id]).ok).toBe(true);
  const folder = join(w.root, "setup-move"), data = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
  const entry = data.entries.find((e: { target: string }) => e.target === base); rmSync(entry.backup);
  expect(undoMove(w).kept).toEqual(["base/setup.json"]);
});

test("undo refuses a linked backup", () => {
  const w = world(), base = join(w.agents, "base", "setup.json"), { rmSync, symlinkSync } = require("node:fs");
  put(base, '{"description":"original"}\n'); put(join(w.source, "skills", "one", "SKILL.md"), "skill");
  const p = previewMove(w); expect(applyMove(w, p.id, [p.items[0]!.id]).ok).toBe(true);
  const folder = join(w.root, "setup-move"), data = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
  const entry = data.entries.find((e: { target: string }) => e.target === base), other = join(w.home, "other"); put(other, "unrelated");
  rmSync(entry.backup); symlinkSync(other, entry.backup);
  expect(undoMove(w).kept).toEqual(["base/setup.json"]); expect(readFileSync(base, "utf8")).not.toBe("unrelated");
});

test("undo never exposes the shared key file path", () => {
  const w = world(); put(userStateFile(w.home), JSON.stringify({ mcpServers: { tool: { command: "node", env: { KEY: "example" } } } }));
  const p = previewMove(w); expect(applyMove(w, p.id, [p.items[0]!.id]).ok).toBe(true);
  put(join(w.root, "config", "agent-keys.env"), "KEY='changed'\n");
  const out = undoMove(w); expect(out.kept).toEqual(["shared keys"]); expect(JSON.stringify(out)).not.toContain(w.home);
});
