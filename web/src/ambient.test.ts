// REQUIREMENTS.md "idle draws no frames": endless motion runs only while the window shows and has focus.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ambientOf } from "./ambient";
import { globeEngine, type GlobeMsg } from "./next/pagekit/globe";

describe("ambient motion", () => {
  test("motion runs only for a shown and focused window", () => {
    expect(ambientOf(false, true)).toBe(true);
    expect(ambientOf(true, true)).toBe(false);
    expect(ambientOf(false, false)).toBe(false);
  });
  test("one CSS rule pauses every animation, pseudo-elements too, whatever its scoped name", () => {
    const css = readFileSync(join(import.meta.dir, "ui/ambient.css"), "utf8");
    for (const sel of ['html[data-ambient="off"] *,', 'html[data-ambient="off"] *::before,', 'html[data-ambient="off"] *::after']) expect(css).toContain(sel);
    expect(css).toContain("animation-play-state: paused !important");
  });
  test("a paused globe engine asks for no frames until it is told to go on", () => {
    let asked = 0; const queue: ((ms: number) => void)[] = [];
    const ctx = new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
    const canvas = { width: 64, height: 64, getContext: () => ctx } as unknown as OffscreenCanvas;
    const make = () => ({ width: 0, height: 0, getContext: () => ctx }) as unknown as OffscreenCanvas;
    const handle = globeEngine(make, (fn) => { asked++; queue.push(fn); });
    const look = { hue: 200, state: "running", light: false, seed: 0 } as const;
    const msg = (m: GlobeMsg) => handle(m);
    msg({ t: "pause", on: true });
    msg({ t: "add", id: 1, canvas, look });
    expect(asked).toBe(0);
    msg({ t: "pause", on: false });
    expect(asked).toBe(1); // going on wakes the loop at once
    queue.shift()!(1000); // a tick while running asks for the next frame
    expect(asked).toBe(2);
    msg({ t: "pause", on: true });
    queue.shift()!(2000); // the tick already due draws nothing and does not ask again
    expect(asked).toBe(2);
  });
  test("the working line rests while it is hidden, and its net mark moves by transform and opacity only", () => {
    const line = readFileSync(join(import.meta.dir, "next/chat/WorkingLine.vue"), "utf8");
    expect(line).toContain(".wk.rest .words,.wk.rest :deep(.net *){animation-play-state:paused}");
    // an SVG child that animates `translate`, `rotate` or `scale` as its own property stays on the main thread
    const frames = readFileSync(join(import.meta.dir, "next/chat/NetMark.vue"), "utf8").split("\n").filter((l) => l.startsWith("@keyframes"));
    expect(frames.length).toBe(5);
    for (const f of frames) expect(f.replace(/@keyframes \w+/, "").match(/[{;]\s*([a-z-]+):/g)!.every((d) => /transform|opacity/.test(d))).toBe(true);
  });
});
