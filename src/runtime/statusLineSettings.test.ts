import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { statusLineSetting, withStatusLine, launchSettings } = await import("./statusLineSettings");
const { spawnSettings } = await import("./channelPlugins");
const { directorCommand, sq } = await import("../net/director");

const cfg = (settings?: object) => { const d = mkdtempSync(join(tmpdir(), "an-sl-")); if (settings) writeFileSync(join(d, "settings.json"), JSON.stringify(settings)); return d; };
const cmdOf = (s: string) => (JSON.parse(s).statusLine as { type: string; command: string });
const OURS = "agentnet-statusline.py";

describe("every session agentnet starts runs agentnet's status line", () => {
  test("no user status line: ours alone", () => {
    const s = statusLineSetting(cfg());
    expect(s.type).toBe("command");
    expect(String(s.command)).toContain(OURS);
    expect(String(s.command)).not.toContain(`${OURS}' '`); // nothing wrapped
  });
  test("a user status line stays: ours wraps it", () => {
    const s = statusLineSetting(cfg({ statusLine: { type: "command", command: "~/my-line.sh" } }));
    expect(String(s.command)).toContain(OURS);
    expect(String(s.command)).toContain("'~/my-line.sh'");
  });
  test("a user status line that is already agentnet's is not wrapped twice", () => {
    const own = { type: "command", command: `python3 /x/hooks/${OURS}` };
    expect(statusLineSetting(cfg({ statusLine: own }))).toEqual(own);
  });
  test("agent launch (spawn-settings): the status line is always there, with thinking and channel plugins as set", () => {
    const d = cfg({ statusLine: { type: "command", command: "mine" } });
    const j = JSON.parse(spawnSettings(d, true));
    expect(j.showThinkingSummaries).toBe(true);
    expect(j.statusLine.command).toContain(OURS);
    expect(j.statusLine.command).toContain("'mine'");
  });
  test("director launch: --settings carries the status line, whatever config dir", () => {
    const c = directorCommand("/w", { repo: "/r", port: 3096, host: "127.0.0.1", rootToken: "/t" });
    expect(c).toContain(`--settings ${sq(launchSettings())}`);
    expect(cmdOf(launchSettings()).command).toContain(OURS);
  });
  test("restart of an old session without it gets it, next to its other settings; one that has it is unchanged", () => {
    const d = cfg();
    const old = ["claude", "go", "--settings", '{"showThinkingSummaries":true}', "--model", "x"];
    const out = withStatusLine(old, d), j = JSON.parse(out[3]!);
    expect(j.showThinkingSummaries).toBe(true);
    expect(j.statusLine.command).toContain(OURS);
    expect(out.filter((a) => a === "--settings").length).toBe(1);
    expect(withStatusLine(out, d)).toEqual(out);
    const none = withStatusLine(["claude", "go"], d);
    expect(none.slice(0, 3)).toEqual(["claude", "go", "--settings"]);
    expect(JSON.parse(none[3]!).statusLine.command).toContain(OURS);
    const file = ["claude", "--settings", "/some/file.json"];
    expect(withStatusLine(file, d).slice(0, 3)).toEqual(file);
  });
});
