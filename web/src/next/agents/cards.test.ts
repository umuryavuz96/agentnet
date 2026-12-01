import { expect, test } from "bun:test";
import type { AgentRow, Team } from "../../net";
import { cardsLayout, directorSummary, readMode, recentLine, teamLine, teamLive, tileOrder } from "./cards";

const row = (name: string, boss: string | null = "root", life = "live") => ({ name, boss, life }) as AgentRow;

test("the view is remembered, the map by default", () => {
  expect([readMode(null), readMode("map"), readMode("cards"), readMode("list"), readMode("3d")]).toEqual(["map", "map", "cards", "list", "map"]);
});

test("dock from 1000, three columns when they fit, compact under 1000", () => {
  expect(cardsLayout(999)).toEqual({ dock: false, cols: 2, compact: true });
  expect(cardsLayout(1000)).toEqual({ dock: true, cols: 2, compact: false });
  expect(cardsLayout(1527)).toEqual({ dock: true, cols: 2, compact: false });
  expect(cardsLayout(1528)).toEqual({ dock: true, cols: 3, compact: false });
});

test("tiles: the director's reports first, then by boss and name, no director, no gone agent", () => {
  const order = tileOrder([row("root", null), row("z", "b"), row("y", "a"), row("b"), row("a"), row("old", "root", "gone")]);
  expect(order.map((a) => a.name)).toEqual(["a", "b", "y", "z"]);
});

test("the director's line", () => {
  const done = { steps: [{ status: "done" }, { status: "active" }] } as never;
  expect(directorSummary({ jobs: [done], stateSince: 0 }, 1000)).toBe("Plan 1 of 2.");
  expect(directorSummary({ stateSince: 990 }, 1000)).toBe("No plan yet. Last turn just now.");
  expect(directorSummary({ stateSince: 1000 }, 1000 + 3 * 60_000)).toBe("No plan yet. Last turn 3 m ago.");
});

test("team tiles and the recent line", () => {
  const t = { members: ["a", "b", "old"] } as Team;
  expect(teamLive(t, [row("a"), row("old", "root", "gone")])).toBe(1);
  expect(teamLine(t, 2)).toBe("2 live");
  expect(teamLine(t, 0)).toBe("3 members, no one live");
  expect(teamLine({ members: ["a"] } as Team, 0)).toBe("1 member, no one live");
  const at = new Date(2026, 10, 29, 9, 5).getTime();
  expect(recentLine([{ id: 1, from: "a", to: "b", kind: "info", body: "old", at: 0 }, { id: 2, from: "b", to: "root", kind: "report", body: "long\nbody", at, subject: "done" }])).toEqual({ time: "09:05", text: "b to root: done" });
  expect(recentLine([])).toBeNull();
});
