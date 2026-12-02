// REQUIREMENTS.md "agent marks change state by size": the sizes and the table of beats between the globe's states.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { AgentRow } from "../../net";
import type { GlobeState } from "./globe";
import { FADE_MS, SCALE, TOKEN, settle, transition } from "./globeMotion";
import { globeBorn } from "./globeState";

const beats = (from: GlobeState | null, to: GlobeState) => transition(from, to).map((p) => [p.beat, p.scale, p.look]);

describe("agent globe: state changes by size", () => {
  test("working is bigger than idle, idle bigger than dead", () => {
    expect(SCALE.running).toBe(1); // the working globe fills its slot
    expect(SCALE.running).toBeGreaterThan(SCALE.idle);
    expect(SCALE.idle).toBeGreaterThan(SCALE.stopped);
    expect(SCALE.stopped).toBeGreaterThan(0.5); // a dead mark is still readable at 15 px
  });
  test("working to idle, idle to dead and working to dead only shrink", () => {
    expect(beats("running", "idle")).toEqual([["shrink", SCALE.idle, "idle"]]);
    expect(beats("idle", "stopped")).toEqual([["shrink", SCALE.stopped, "stopped"]]);
    expect(beats("running", "stopped")).toEqual([["shrink", SCALE.stopped, "stopped"]]);
  });
  test("idle to working collapses the idle globe into its centre, then expands the working one", () => {
    expect(beats("idle", "running")).toEqual([["collapse", 0, "idle"], ["expand", SCALE.running, "running"]]);
  });
  test("a restart (dead to working or idle) goes through the centre too, and comes out as the working globe", () => {
    expect(beats("stopped", "running")).toEqual([["collapse", 0, "stopped"], ["expand", SCALE.running, "running"]]);
    expect(beats("stopped", "idle")).toEqual([["collapse", 0, "stopped"], ["expand", SCALE.running, "running"], ["shrink", SCALE.idle, "idle"]]);
  });
  test("a globe that is born always expands from its centre to the working globe; a dead one is not born", () => {
    expect(beats(null, "running")).toEqual([["expand", SCALE.running, "running"]]);
    expect(beats(null, "idle")).toEqual([["expand", SCALE.running, "running"], ["shrink", SCALE.idle, "idle"]]); // never an idle globe that then pumps up
    expect(beats(null, "stopped")).toEqual([]);
  });
  test("every pair of states: smaller only shrinks, bigger goes through the centre, same does not move", () => {
    const all: GlobeState[] = ["running", "idle", "stopped"];
    for (const from of all) for (const to of all) {
      const p = transition(from, to);
      if (from === to) expect(p).toEqual([]);
      else if (SCALE[to] < SCALE[from]) expect(p.map((x) => x.beat)).toEqual(["shrink"]);
      else expect(p.map((x) => x.beat)).toEqual(to === "running" ? ["collapse", "expand"] : ["collapse", "expand", "shrink"]);
      for (const x of p) if (x.beat === "expand") expect(x).toMatchObject({ scale: SCALE.running, look: "running" });
      if (p.length) expect(p.at(-1)).toMatchObject({ scale: SCALE[to], look: to }); // it always ends as the new state, at its size
    }
  });
  test("a change of mind half way settles at the drawn state's size", () => {
    expect(settle("idle")).toEqual({ beat: "shrink", scale: SCALE.idle, look: "idle" });
  });
  test("each beat's timing is a house token that exists, and the shrink's curve does not overshoot", () => {
    const css = readFileSync(new URL("../tokens.css", import.meta.url), "utf8");
    for (const name of Object.values(TOKEN)) {
      expect(css).toContain(`--an-dur-${name}:`);
      expect(css).toContain(`--an-ease-${name}:`);
    }
    for (const name of [TOKEN.shrink, TOKEN.collapse]) {
      const [, y1, , y2] = css.match(new RegExp(`--an-ease-${name}:cubic-bezier\\(([^)]+)\\)`))![1]!.split(",").map(Number);
      expect(Math.max(y1!, y2!)).toBeLessThanOrEqual(1); // both control points inside 0..1: the curve never passes its end
    }
    expect(FADE_MS).toBe(150);
  });
  test("the globe component runs the table on transform and opacity only", () => {
    const src = readFileSync(new URL("./Globe.vue", import.meta.url), "utf8");
    expect(src).toContain('from "./globeMotion"');
    const animated = [...src.matchAll(/\{ (\w+): [^{}]*\}, \{ \1: /g)].map((m) => m[1]);
    expect(animated.length).toBeGreaterThan(0);
    expect(new Set(animated)).toEqual(new Set(["transform", "opacity"]));
  });
  test("a card that comes in on the map tells its globes to be born, with the card's own delay", () => {
    const map = readFileSync(new URL("../../components/AgentnetFiberMap.vue", import.meta.url), "utf8");
    // on the draw's own clock (mapDraw.ts playTogether), so the globe starts when the card starts to show
    expect(map).toContain("if (born) words.push(() => bearGlobes(el, delay));");
    expect(readFileSync(new URL("./Globe.vue", import.meta.url), "utf8")).toContain("onBirth(el.value!, born)");
  });
  test("an agent is born while its session starts", () => {
    const rows = (life: string) => ({ a: { name: "x", life, state: "idle" } as unknown as AgentRow });
    expect(globeBorn(rows("starting"), "x")).toBe(true);
    expect(globeBorn(rows("live"), "x")).toBe(false);
    expect(globeBorn(rows("gone"), "x")).toBe(false);
    expect(globeBorn({}, "x")).toBe(false);
  });
});
