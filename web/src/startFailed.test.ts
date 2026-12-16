import { expect, test } from "bun:test";
import { mapShows } from "./director";
import { buildHomeTree, type TreeRow } from "./homeTree";
import { failedFor, oldFailedStarts, startFailedOld, startFailedWords } from "./startFailed";

const base = { id: "a#1", name: "test-agent-3", life: "failed", boss: "root", state: "idle" } as unknown as TreeRow;
test("AGENT-1273: the map keeps an agent whose start failed, and drops one closed on purpose", () => {
  expect(mapShows({ name: "test-agent-3", life: "failed", startFailed: "could not start the session" } as never, "root")).toBe(true);
  expect(mapShows({ name: "x", life: "gone" } as never, "root")).toBe(false);
  expect(mapShows({ name: "x", life: "failed" } as never, "root")).toBe(false);
});
test("AGENT-1273: the Home list keeps it out of Closed", () => {
  const rows = { r: { ...base, id: "r#1", name: "root", director: true, life: "live" }, a: { ...base, startFailed: "no hello" } } as Record<string, TreeRow>;
  const closed = buildHomeTree(rows, "root").flatMap((n) => ("kind" in n && n.kind === "closed" ? n.kids : []));
  expect(closed.length).toBe(0);
});
test("AGENT-1273: the reason is said in plain words", () => {
  expect(startFailedWords("restart_failed")).toBe("The session did not start.");
  expect(startFailedWords("no hello")).toBe("The agent did not connect after it started.");
  expect(startFailedWords("tmux could not start the session.")).toBe("tmux could not start the session.");
  expect(startFailedWords("")).toBe("The start failed.");
});
test("AGENT-1273: the card offers Retry and Remove through the existing restart and despawn calls", async () => {
  const card = await Bun.file(new URL("./components/AgentCard.vue", import.meta.url)).text();
  expect(card).toContain('restartAgent(props.name)'); expect(card).toContain('stopAgent(props.name)');
  expect(card).toContain("Retry"); expect(card).toContain("Remove"); expect(card).toContain('"Start failed"');
  expect(card).not.toMatch(/gemini|codex|openai/i); // no provider name in web code
});

// AGENT-1273 round 2: an old failed start leaves the map and the Home list; one chip holds them.
const H = 3600_000, NOW = 100 * H;
const fr = (o: object) => ({ name: "a", life: "failed", startFailed: "no hello", spawnedAt: NOW - H, lifeSince: NOW - 60_000, ...o }) as never;
test("AGENT-1273r2: a failure is old when a newer same-name agent that did not fail started", () => {
  const old = fr({ id: "a#1", spawnedAt: NOW - 3 * H }), fresh = { id: "a#2", name: "a", life: "live", spawnedAt: NOW - H } as never;
  expect(startFailedOld(old, [old, fresh], NOW)).toBe(true);
  expect(startFailedOld(old, [old, fr({ id: "a#2", spawnedAt: NOW - H })], NOW)).toBe(false); // the newer one failed too
  expect(startFailedOld(old, [old, { ...(fresh as object), name: "b" } as never], NOW)).toBe(false); // other name
});
test("AGENT-1273r2: a failure is old after 15 min: 14 min stays a card, 16 min goes to the chip", () => {
  const f = fr({ id: "a#1", lifeSince: NOW - 16 * 60_000 }), g = fr({ id: "a#1", lifeSince: NOW - 14 * 60_000 });
  expect(startFailedOld(f, [f], NOW)).toBe(true);
  expect(startFailedOld(g, [g], NOW)).toBe(false);
});
test("AGENT-1273r2: the map and the Home list drop an old failure, and keep a fresh one", () => {
  const old = fr({ id: "a#1", lifeSince: NOW - 16 * 60_000 }), fresh = fr({ id: "b#1", name: "b" });
  const rows = [old, fresh];
  expect(mapShows(old, "root", rows, NOW)).toBe(false);
  expect(mapShows(fresh, "root", rows, NOW)).toBe(true);
  const tree = buildHomeTree({ o: { ...(old as object), boss: "root" } as never, f: { ...(fresh as object), boss: "root" } as never }, "root", undefined, NOW);
  const names = JSON.stringify(tree);
  expect(names).not.toContain('"a#1"'); expect(names).toContain('"b#1"');
  expect(oldFailedStarts(rows, NOW).map((r: { id: string }) => r.id)).toEqual(["a#1"]);
});

// AGENT-1273 round 3
test("AGENT-1273r3: the tree key changes when a failed start turns old, so the Home tree regroups and drops it", async () => {
  const src = await Bun.file(new URL("./components/HomeTree.vue", import.meta.url)).text();
  expect(src).toContain("oldFailedStarts"); expect(src).toMatch(/const key = computed\([^\n]*oldFailedStarts/);
  expect(src).toMatch(/buildHomeTree\([^\n]*net\.now/);
});
test("AGENT-1273r3: a failed card and row show the time since the failure, not the run time before it", () => {
  const f = fr({ id: "a#1", spawnedAt: NOW - 16 * 60_000, lifeSince: NOW - 16 * 60_000 + 500 });
  expect(failedFor(f, NOW)).toBe(16 * 60_000 - 500);
  expect(failedFor({ name: "a", life: "live", spawnedAt: 1 } as never, NOW)).toBeNull();
});
test("AGENT-1273r3: the card and the row read the same age field as the 15 min rule", async () => {
  for (const f of ["AgentCard.vue", "HomeRow.vue"]) expect(await Bun.file(new URL("./components/" + f, import.meta.url)).text()).toContain("failedFor(");
});
test("AGENT-1273r3: the chip list wraps the full reason", async () => {
  const src = await Bun.file(new URL("./components/FailedStarts.vue", import.meta.url)).text();
  const ffw = /\.ffw\{[^}]*\}/.exec(src)![0];
  expect(ffw).not.toContain("text-overflow:ellipsis"); expect(ffw).not.toContain("white-space:nowrap");
});
