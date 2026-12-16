import { expect, test } from "bun:test";
import { mapShows } from "./director";
import { buildHomeTree, type TreeRow } from "./homeTree";
import { oldFailedStarts, startFailedOld, startFailedWords } from "./startFailed";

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
