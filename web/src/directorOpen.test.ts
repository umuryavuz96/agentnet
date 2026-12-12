import { describe, expect, test } from "bun:test";
import { mapShows, rootOpenAction } from "./director";

describe("Open on the director card", () => {
  test("a stopped director is offered Resume and Start fresh, never resumed by Open", () => {
    expect(rootOpenAction("NOT_RUNNING")).toBe("offer");
  });
  test("a director outside tmux is offered a move, not a resume", () => {
    expect(rootOpenAction("NOT_IN_TMUX")).toBe("move");
  });
  test("a live director (no code) only attaches: no offer, no move", () => {
    expect(rootOpenAction(undefined)).toBe("none");
  });
});

describe("the 2D map shows what Cards shows", () => {
  test("the director row is shown in any life, as Cards shows it", () => {
    expect(mapShows({ name: "root", life: "stopping" }, "root")).toBe(true);
    expect(mapShows({ name: "root", life: "live" }, "root")).toBe(true);
  });
  test("other agents show only while live", () => {
    expect(mapShows({ name: "web-dev-1", life: "live" }, "root")).toBe(true);
    expect(mapShows({ name: "web-dev-1", life: "starting" }, "root")).toBe(true);
    expect(mapShows({ name: "web-dev-1", life: "stopping" }, "root")).toBe(false);
    expect(mapShows({ name: "web-dev-1", life: "gone" }, "root")).toBe(false);
  });
  test("an agent whose start was refused for a sign-in stays, until the need is gone (AGENT-1084)", () => {
    expect(mapShows({ name: "web-dev-1", life: "failed", needs: [{}] }, "root")).toBe(true);
    expect(mapShows({ name: "web-dev-1", life: "failed", needs: [] }, "root")).toBe(false);
    expect(mapShows({ name: "web-dev-1", life: "gone", needs: [{}] }, "root")).toBe(false);
  });
});

describe("Open never resumes silently (source guard)", () => {
  const src = require("node:fs").readFileSync(new URL("./pages/Agents.vue", import.meta.url), "utf8") as string;
  const body = (head: string) => { const i = src.indexOf(head); return src.slice(i, src.indexOf("\n", i)); };
  test("the Open path (win) and the card click (pick) never call startRoot", () => {
    const win = src.slice(src.indexOf("async function win("), src.indexOf("const moveAsk"));
    expect(win).not.toContain("startRoot(");
    expect(body("const pick = ")).not.toContain("startRoot(");
  });
});
