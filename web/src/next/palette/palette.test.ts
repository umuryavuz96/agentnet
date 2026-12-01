import { expect, test } from "bun:test";
import { move, paletteItems, rank } from "./palette";

const agent = (name: string, sub = "", life = "live", job: string | null = null) => ({ id: name, name, life, job, sub });
const items = paletteItems(
  [agent("zed", "Reading usage notes"), agent("builder", "Running tests", "live", "web screens"), agent("old", "", "gone")],
  [{ id: "t1", name: "Web crew", state: "active", members: ["builder"] }, { id: "t2", name: "Done crew", state: "archived", members: [] }],
);
const titles = (q: string) => rank(items, q).map((i) => i.title);

test("empty query: agents by name, active teams, then pages in sidebar order with Settings last", () => {
  expect(titles("").slice(0, 5)).toEqual(["builder", "zed", "Web crew", "Asks", "Agents"]);
  expect(titles("  ")).toEqual(titles(""));
  expect(titles("").at(-1)).toBe("Settings");
  expect(titles("")).not.toContain("old");
  expect(titles("")).not.toContain("Done crew");
  expect(items.find((i) => i.kind === "team")!.sub).toBe("Team · 1 member");
});

test("ranking: a name match comes before a match in the line under it", () => {
  expect(titles("usage")).toEqual(["Usage", "zed"]);
  expect(titles("WEB")).toEqual(["Web crew", "builder"]);
  expect(titles("build")).toEqual(["builder"]);
  expect(titles("nothing here")).toEqual([]);
});

test("up and down move one row and stop at the ends", () => {
  expect(move(0, 1, 3)).toBe(1); expect(move(2, 1, 3)).toBe(2);
  expect(move(1, -1, 3)).toBe(0); expect(move(0, -1, 3)).toBe(0);
  expect(move(0, 1, 0)).toBe(0);
});
