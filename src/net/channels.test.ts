import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { channelEnv, channelProblem, channelServer, channelVars, hasToken, holderOf, parseChannel } from "./channels";

const top = mkdtempSync(join(tmpdir(), "an-channels-")); afterAll(() => rmSync(top, { recursive: true, force: true }));
let n = 0;
/** A state folder: its token (null = no .env) and its pid files. */
const folder = (token: string | null = "not-a-token", pids: Record<string, number> = {}, parent = mkdtempSync(join(top, `s${n++}-`))) => {
  const dir = mkdtempSync(join(parent, "bot-"));
  if (token !== null) writeFileSync(join(dir, ".env"), `STUB_BOT_TOKEN=${token}\n`);
  for (const [f, pid] of Object.entries(pids)) writeFileSync(join(dir, f), `${pid}\n`);
  return dir;
};
const ch = (state: string, spec = "server:stub") => ({ spec, state });
const gone = () => { const p = Bun.spawnSync(["true"]); return p.pid; };

describe("the spec", () => {
  test("a plugin channel and a server channel; anything else is refused", () => {
    expect(parseChannel("plugin:stub@market")).toEqual({ kind: "plugin", name: "stub", plugin: "stub@market" });
    expect(parseChannel("server:my-bot")).toEqual({ kind: "server", name: "my-bot" });
    for (const bad of ["", "stub", "plugin:stub", "server:", "plugin:a b@c", "server:x;rm"]) expect(parseChannel(bad)).toBeNull();
  });
  test("the MCP server name: a plugin's own server, else the name of the spec", () => {
    const cfg = mkdtempSync(join(top, "cfg-")), dir = join(cfg, "stub"); mkdirSync(join(cfg, "plugins"), { recursive: true }); mkdirSync(dir);
    writeFileSync(join(dir, ".mcp.json"), JSON.stringify({ mcpServers: { poller: { command: "x" } } }));
    writeFileSync(join(cfg, "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "stub@market": [{ installPath: dir }] } }));
    expect(channelServer("plugin:stub@market", cfg)).toBe("plugin:stub:poller");
    expect(channelServer("plugin:other@market", cfg)).toBe("plugin:other:other");
    expect(channelServer("server:stub", cfg)).toBe("stub");
  });
  test("the state folder variable comes from the name", () => {
    expect(channelEnv({ spec: "server:my-bot", state: "/s" })).toEqual({ MY_BOT_STATE_DIR: "/s" });
    expect(channelVars("server:my-bot")).toEqual(["MY_BOT_BOT_TOKEN", "MY_BOT_STATE_DIR"]);
  });
});

describe("who may start", () => {
  test("a folder with a token and no live process is free", () => {
    expect(channelProblem(ch(folder("t", { "bot.pid": gone() })), [])).toBeNull();
  });
  test("no folder, a relative folder, no token, an empty token", () => {
    expect(channelProblem(ch(join(top, "none")), [])).toContain("no state folder");
    expect(channelProblem(ch("rel/dir"), [])).toContain("full path");
    expect(channelProblem(ch(folder(null)), [])).toContain("STUB_BOT_TOKEN");
    expect(channelProblem(ch(folder("")), [])).toContain("STUB_BOT_TOKEN");
    expect(hasToken(ch(folder("x")))).toBe(true);
  });
  test("a live process of any pid file in the folder holds it", () => {
    for (const f of ["bot.pid", "run.pid"]) {
      const dir = folder("t", { [f]: process.pid });
      expect(holderOf(dir)).toEqual({ pid: process.pid, file: f });
      expect(channelProblem(ch(dir), [])).toContain(`${f}: pid ${process.pid}`);
    }
  });
  test("a pid that a later process got is not the holder", () => {
    const dir = folder("t", { "bot.pid": process.pid }), old = new Date(Date.now() - 365 * 86_400_000);
    utimesSync(join(dir, "bot.pid"), old, old);
    expect(holderOf(dir)).toBeNull();
  });
  test("a poller whose claude is gone does not hold the folder: the plugin replaces it. Any other process does", () => {
    const orphan = (p: number) => (p === process.pid ? 1 : null), left = (p: number) => (p === process.pid ? 77 : 1), own = (p: number) => (p === process.pid ? 77 : 88);
    const dir = folder("t", { "bot.pid": process.pid });
    expect(holderOf(dir, orphan)).toBeNull(); expect(holderOf(dir, left)).toBeNull(); expect(holderOf(dir, own)?.pid).toBe(process.pid);
    expect(holderOf(folder("t", { "run.pid": process.pid }), orphan)?.file).toBe("run.pid");
  });
  test("a plugin that is not installed would leave the agent deaf: refused", () => {
    expect(channelProblem(ch(folder(), "plugin:stub@market"), [], mkdtempSync(join(top, "cfg-")))).toContain("not installed");
  });
  test("another agent has the folder", () => {
    const dir = folder();
    expect(channelProblem(ch(dir), [{ name: "bot-one", channel: JSON.stringify(ch(dir)) }])).toContain("bot-one");
    expect(channelProblem(ch(dir), [{ name: "bot-one", channel: null }])).toBeNull();
  });
  test("a live process polls the same token from the folder beside it; the token is not in the answer", () => {
    const parent = mkdtempSync(join(top, "side-")), dir = folder("same-value", {}, parent); folder("same-value", { "bot.pid": process.pid }, parent);
    const why = channelProblem(ch(dir), [])!;
    expect(why).toContain("same token"); expect(why).not.toContain("same-value");
    const other = mkdtempSync(join(top, "side-")); folder("value-b", { "bot.pid": process.pid }, other);
    expect(channelProblem(ch(folder("value-a", {}, other)), [])).toBeNull();
  });
});
