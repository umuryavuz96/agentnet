// hooks/agentnet-statusline.py: Claude Code's status line command. It records the documented `rate_limits` for the server
// and prints a line, or runs the status line command the user already had. Every run here uses a temp agentnet home.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SCRIPT = join(resolve(import.meta.dir, ".."), "hooks", "agentnet-statusline.py");
const tmp = () => mkdtempSync(join(tmpdir(), "an-sl-"));
const now = () => Math.floor(Date.now() / 1000);
const payload = (o: { five?: number | null; week?: number | null; session?: string; api?: number } = {}) => {
  const rate_limits: Record<string, unknown> = {};
  if (o.five !== null) rate_limits.five_hour = { used_percentage: o.five ?? 41.5, resets_at: now() + 3600 };
  if (o.week !== null) rate_limits.seven_day = { used_percentage: o.week ?? 12, resets_at: now() + 86400 };
  return { session_id: o.session ?? "s1", cost: { total_api_duration_ms: o.api ?? 1000 }, model: { display_name: "Sonnet" }, rate_limits };
};
function run(home: string, stdin: unknown, args: string[] = [], env: Record<string, string> = {}) {
  const p = Bun.spawnSync(["python3", SCRIPT, ...args], {
    stdin: new TextEncoder().encode(typeof stdin === "string" ? stdin : JSON.stringify(stdin)),
    env: { PATH: process.env.PATH!, HOME: tmp(), AGENTNET_HOME: home, ...env },
  });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}
const fileOf = (home: string) => join(home, "data", "claude-usage.json");
const read = (home: string) => JSON.parse(readFileSync(fileOf(home), "utf8"));
/** Make the stored reading look old, so a re-stamp is visible. */
const age = (home: string, s: number) => { const j = read(home); j.last.fetchedAt -= s; writeFileSync(fileOf(home), JSON.stringify(j)); return j.last.fetchedAt as number; };

describe("agentnet-statusline.py", () => {
  test("writes both windows with the percent, the reset time and the time of reading, and prints them", () => {
    const h = tmp(), t = now(), r = run(h, payload());
    expect(r.code).toBe(0);
    expect(r.out.trim()).toBe("Sonnet · 5h 42% · 7d 12%");
    const j = read(h);
    expect(j.last.fetchedAt).toBeGreaterThanOrEqual(t);
    expect(j.last.windows.map((w: any) => [w.key, w.pct, w.hours, w.resetsAt > t])).toEqual([["five_hour", 41.5, 5, true], ["seven_day", 12, 168, true]]);
  });
  test("a window Claude Code did not send is not kept from the reading before", () => {
    const h = tmp(); run(h, payload());
    run(h, payload({ five: null, week: 13, api: 2000 }));
    expect(read(h).last.windows.map((w: any) => [w.key, w.pct])).toEqual([["seven_day", 13]]);
  });
  test("a re-render with no new API reply does not make old numbers look new; a new reply does", () => {
    const h = tmp(); run(h, payload()); const old = age(h, 7200);
    run(h, payload()); // permission mode change, vim toggle, refreshInterval: same session, same API time
    expect(read(h).last.fetchedAt).toBe(old);
    run(h, payload({ session: "s2", api: 5, five: 50 })); // another session replied
    expect(read(h).last.windows[0].pct).toBe(50);
    age(h, 7200);
    run(h, payload()); // the first session again, still no new reply
    expect(read(h).last.windows[0].pct).toBe(50);
    run(h, payload({ api: 1500, five: 55 }));
    expect([read(h).last.windows[0].pct, read(h).last.fetchedAt >= now() - 5]).toEqual([55, true]);
  });
  test("no rate_limits (API key, or before the first reply): nothing is written, the line still prints", () => {
    const h = tmp(), r = run(h, { session_id: "s", model: { display_name: "Sonnet" } });
    expect([r.code, r.out.trim(), existsSync(fileOf(h))]).toEqual([0, "Sonnet", false]);
    expect(run(h, "{ nope").code).toBe(0);
  });
  test("with the user's own status line command: it gets the same input and its output is the status line", () => {
    const h = tmp(), seen = join(h, "seen.json"), input = JSON.stringify(payload());
    const r = run(h, input, [`cat > '${seen}'; printf 'mine\\nsecond'; exit 0`]);
    expect([r.code, r.out]).toEqual([0, "mine\nsecond"]);
    expect(readFileSync(seen, "utf8")).toBe(input);
    expect(read(h).last.windows).toHaveLength(2);
  });
  test("the usage guard and the model picker read what it wrote", () => {
    const h = tmp(); run(h, payload({ five: 99, week: 10 }));
    const REPO = resolve(import.meta.dir, ".."), env = { PATH: process.env.PATH!, HOME: tmp(), AGENTNET_HOME: h, AGENTNET_USAGE_FILE: fileOf(h) };
    const guard = Bun.spawnSync(["python3", join(REPO, "hooks", "usage-guard.py")], { stdin: new TextEncoder().encode(JSON.stringify({ tool_name: "Agent", tool_input: {} })), env });
    expect([guard.exitCode, guard.stderr.toString().includes("99%")]).toEqual([2, true]);
    const pick = Bun.spawnSync([join(REPO, "scripts", "pick-model.sh"), "--role", "backend-1", "--scope", "3", "--novelty", "2", "--risk", "1", "--no-log"], { env });
    expect(pick.stdout.toString() + pick.stderr.toString()).toContain("reserve");
  });
  test("a usage file that is a symlink belongs to another app and is left alone", () => {
    const h = tmp(), other = join(h, "other.json"); mkdirSync(join(h, "data")); writeFileSync(other, "{}"); symlinkSync(other, fileOf(h));
    expect(run(h, payload()).code).toBe(0);
    expect(readFileSync(other, "utf8")).toBe("{}");
  });
  test("AGENTNET_USAGE_FILE names the file; a broken old file is replaced", () => {
    const h = tmp(), f = join(h, "u.json"); writeFileSync(f, "{ nope");
    run(h, payload(), [], { AGENTNET_USAGE_FILE: f });
    expect(JSON.parse(readFileSync(f, "utf8")).last.windows).toHaveLength(2);
  });
});
