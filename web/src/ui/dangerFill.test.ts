import { expect, test } from "bun:test";
const tokens = await Bun.file(new URL("./tokens.css", import.meta.url)).text(), system = await Bun.file(new URL("./system.css", import.meta.url)).text();
type Rgb = [number, number, number];
const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
const mix = (a: Rgb, b: Rgb, part: number) => a.map((v, i) => v * part + b[i]! * (1 - part)) as Rgb;
const lum = (c: Rgb) => { const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const ratio = (a: Rgb, b: Rgb) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi! + 0.05) / (lo! + 0.05); };
/** Every value of a colour token: one per theme. */
const of = (t: string) => [...tokens.matchAll(new RegExp(`--${t}:\\s*(#[0-9a-f]{6})`, "gi"))].map((m) => hex(m[1]!));
const rule = (sel: string) => system.split("\n").find((l) => l.includes(`.tt-in) ${sel}{`)) ?? "";

test("white on the danger fill is 4.5 or more, at rest and under the pointer, in both themes", () => {
  expect(rule(".btn.solid-danger")).toContain("background:var(--bad-fill);color:#fff");
  const part = Number(/var\(--bad-fill\) (\d+)%,#000/.exec(rule(".btn.solid-danger:hover:not(:disabled)"))![1]) / 100, fills = of("bad-fill");
  expect(fills.length).toBe(2);
  for (const f of fills) { expect(ratio([255, 255, 255], f)).toBeGreaterThanOrEqual(4.5); expect(ratio([255, 255, 255], mix(f, [0, 0, 0], part))).toBeGreaterThanOrEqual(4.5); }
});
test("the text of a primary button stays readable under the pointer", () => {
  const part = Number(/var\(--ink\) (\d+)%,var\(--bg\)/.exec(rule(".btn:is(.pri,.primary):hover:not(:disabled)"))![1]) / 100, ink = of("ink"), bg = of("bg");
  for (let i = 0; i < 2; i++) expect(ratio(bg[i]!, mix(ink[i]!, bg[i]!, part))).toBeGreaterThanOrEqual(4.5);
});
