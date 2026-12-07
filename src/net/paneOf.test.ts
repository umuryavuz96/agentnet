import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "pane-"));
delete process.env.AGENTNET_ROOT_SESSION;
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
const st = await import("./store");
const rt = await import("./routes");
const po = await import("./paneOf");
type Tmux = import("./windows").Tmux;

/** A tmux with these sessions and panes ("session %id panePid"); every call is kept. */
function fakeTmux(sessions: string[], panes: string[] = []) {
  const calls: string[][] = [];
  const t: Tmux = { run: (a) => {
    calls.push(a);
    if (a[0] === "has-session") return { code: sessions.includes(a[2]!.replace(/^=/, "")) ? 0 : 1, out: "" };
    if (a[0] === "display-message" && a.includes("#{pane_dead} #{pane_dead_status}")) return { code: 0, out: "0 \n" };
    if (a[0] === "display-message" && a.at(-1) === "#{session_name}") { const p = panes.find((l) => l.split(" ")[1] === a[3]); return p ? { code: 0, out: p.split(" ")[0] + "\n" } : { code: 1, out: "" }; }
    if (a[0] === "list-panes") return { code: 0, out: panes.join("\n") };
    return { code: 0, out: "" };
  } };
  return { t, calls };
}
const ppid = (tree: Record<number, number>) => (p: number) => tree[p] ?? null;
const who = (o: Partial<import("./paneOf").Who> & { name: string }) => ({ pid: null, session: null, project: null, ...o });

beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); });

describe("origin", () => {
  test("a terminal row named foo is a terminal; a terminal-* name alone is not", () => {
    expect(po.isTerminal({ origin: "terminal" })).toBe(true);
    expect(po.isTerminal(who({ name: "terminal-ab12cd" }))).toBe(false);
    expect(po.originOf({ director: true })).toBe("director");
    expect(po.originOf({})).toBe("spawned");
  });
  test("the row says its origin from spawn: the join's origin, the director's role, else spawned", () => {
    rt.createAgent({ name: "foo", by: "test", kind: "member", origin: "terminal" });
    rt.createAgent({ name: "root", by: "test" });
    rt.createAgent({ name: "builder", by: "test" });
    const o = (n: string) => st.live().find((s) => s.name === n)!;
    expect([o("foo").origin, o("root").origin, o("builder").origin]).toEqual(["terminal", "director", "spawned"]);
    expect([o("foo").pane ?? null, o("root").pane, o("builder").pane]).toEqual([null, "=agentnet-root:", "=agentnet-builder:"]);
    expect(rt.byName("foo")!.origin).toBe("terminal");
  });
});

describe("homeSession", () => {
  test("director: the root session; agent: agentnet-<name>; terminal: none", () => {
    expect(po.homeSession({ name: "root", director: true })).toBe("agentnet-root");
    expect(po.homeSession({ name: "boss", director: true })).toBe("agentnet-root"); // a director by any name
    expect(po.homeSession({ name: "builder" })).toBe("agentnet-builder");
    expect(po.homeSession({ name: "foo", origin: "terminal" })).toBeNull();
  });
});

describe("paneOf: one path for every row", () => {
  test("an agent in its own session, and the director in the root session: same answer shape", () => {
    const { t } = fakeTmux(["agentnet-builder", "agentnet-root"]);
    expect(po.paneOf(who({ name: "builder" }), t)).toEqual({ target: "=agentnet-builder:", session: "agentnet-builder", own: true });
    expect(po.paneOf(who({ name: "root", director: true }), t)).toEqual({ target: "=agentnet-root:", session: "agentnet-root", own: true });
  });
  test("the director in the owner's own tmux: its pane by pid, not own (never detached)", () => {
    const { t } = fakeTmux(["work"], ["work %3 100", "work %4 200"]);
    expect(po.paneOf(who({ name: "root", director: true, pid: 202 }), t, ppid({ 202: 201, 201: 200 }))).toEqual({ target: "%4", session: "work", own: false });
  });
  test("a recorded pane wins while it is there; a gone one falls back", () => {
    const { t } = fakeTmux(["work", "agentnet-root"], ["work %9 100"]);
    expect(po.paneOf(who({ name: "root", director: true, pane: "%9" }), t)?.target).toBe("%9");
    expect(po.paneOf(who({ name: "root", director: true, pane: "%7" }), t)?.target).toBe("=agentnet-root:");
  });
  test("a terminal row in the owner's tmux has no pane agentnet may use, whatever its name", () => {
    const { t } = fakeTmux(["work", "agentnet-foo"], ["work %2 300"]);
    expect(po.paneOf(who({ name: "foo", origin: "terminal", pid: 300 }), t)).toBeNull();
    expect(po.paneOf(who({ name: "foo", origin: "terminal", pid: 300, pane: "%2" }), t)).toBeNull();
  });
  test("an agent whose pid sits in another agent's session is not reachable there", () => {
    const { t } = fakeTmux(["agentnet-other"], ["agentnet-other %1 50"]);
    expect(po.paneOf(who({ name: "builder", pid: 50 }), t)).toBeNull();
  });
  test("no tmux at all: null for every row", () => {
    const t: Tmux = { run: () => ({ code: 127, out: "" }) };
    for (const w of [who({ name: "builder", pid: 5 }), who({ name: "root", director: true, pid: 5 }), who({ name: "foo", origin: "terminal", pid: 5 })]) expect(po.paneOf(w, t)).toBeNull();
  });
});

describe("paneAtHello", () => {
  test("keeps the spawn pane while it is there, else records the pane that holds the pid", async () => {
    const { t } = fakeTmux(["agentnet-builder", "work"], ["work %5 77"]);
    expect(await po.paneAtHello(who({ name: "builder", pane: "=agentnet-builder:" }), 10, t)).toBe("=agentnet-builder:");
    expect(await po.paneAtHello(who({ name: "root", director: true, pane: "=agentnet-root:" }), 78, t, ppid({ 78: 77 }))).toBe("%5");
    expect(await po.paneAtHello(who({ name: "foo", origin: "terminal" }), 99, t)).toBeNull();
  });
});

describe("whoIs", () => {
  test("a live row; the director with no row by the director's name; anyone else unknown", () => {
    rt.createAgent({ name: "builder", by: "test" });
    expect(po.whoIs("builder")?.row?.name).toBe("builder");
    const d = po.whoIs("root");
    expect(d?.row).toBeNull();
    expect(d?.who).toMatchObject({ name: "root", director: true, origin: "director" });
    expect(po.whoIs("nobody")).toBeNull();
  });
});
