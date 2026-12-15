// REQUIREMENTS.md "idle draws no frames": endless motion runs only while the window shows and has focus.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ambientOf } from "./ambient";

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
  test("the working line rests while it is hidden, and its net mark moves by transform and opacity only", () => {
    const line = readFileSync(join(import.meta.dir, "next/chat/WorkingLine.vue"), "utf8");
    expect(line).toContain(".wk.rest .words,.wk.rest :deep(.net *){animation-play-state:paused}");
    // an SVG child that animates `translate`, `rotate` or `scale` as its own property stays on the main thread
    const frames = readFileSync(join(import.meta.dir, "next/chat/NetMark.vue"), "utf8").split("\n").filter((l) => l.startsWith("@keyframes"));
    expect(frames.length).toBe(5);
    for (const f of frames) expect(f.replace(/@keyframes \w+/, "").match(/[{;]\s*([a-z-]+):/g)!.every((d) => /transform|opacity/.test(d))).toBe(true);
  });
});
