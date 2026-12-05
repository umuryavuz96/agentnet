// No live blur in the web app. A backdrop filter makes Chromium blur the glass again on each frame of anything that
// moves beneath it (Map, top card working: GPU 727-966 mW with the glass, 62-92 mW with blur off). The glass pieces
// take a flat fill at one opacity, --glass-a (ui/tokens.css). This audit fails on any new backdrop filter, and on a
// glass opacity that lets text on glass drop under 4.5:1 over the worst thing that can lie beneath.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("./", import.meta.url).pathname;
const read = (f: string) => readFileSync(join(root, f), "utf8");
const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.(css|vue|ts|html)$/.test(f) && !f.endsWith(".test.ts"));

test("no backdrop filter in web/src", () => {
  const hits: string[] = [];
  for (const f of files) read(f).split("\n").forEach((l, i) => { if (/backdrop-?filter/i.test(l)) hits.push(`${f}:${i + 1}`); });
  expect(hits).toEqual([]);
});

test("one glass opacity: every glass fill reads --glass-a, and it is set once", () => {
  const all = files.map(read).join("\n");
  expect(all.match(/--glass-a:/g)?.length).toBe(1);
  const next = read("next/tokens.css");
  expect(next).toContain("--an-glass-fill:var(--glass)");
  expect(next).not.toMatch(/--an-glass-blur/);
  for (const [, v] of [...read("ui/tokens.css").matchAll(/--glass:([^;]+);/g), ...next.matchAll(/^ +--an-panel-glass:([^;]+);/gm)]) expect(v).toMatch(/^color-mix\(in srgb,#[0-9a-f]{6} var\(--glass-a\),transparent\)$/);
});

// WCAG contrast of text on glass that lies on the worst backdrop: white under dark glass (a glowing card, bright text),
// black under light glass.
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const ratio = (a: number[], b: number[]) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi! + 0.05) / (lo! + 0.05); };

test("glass-contrast: muted, ink and status text keep 4.5:1 on glass over the worst backdrop, in both themes", () => {
  const [uiDark, uiLight] = read("ui/tokens.css").split(':root[data-theme="light"]{') as [string, string];
  const [nextDark, nextLight] = read("next/tokens.css").split(':root[data-theme="light"]{') as [string, string];
  const a = Number(/--glass-a:(\d+)%/.exec(uiDark)![1]) / 100;
  const tok = (css: string, name: string) => hex(new RegExp(`--${name}:(?:color-mix\\(in srgb,)?(#[0-9a-f]{6})`).exec(css)![1]!);
  for (const [theme, ui, next, worst] of [["dark", uiDark, nextDark, [255, 255, 255]], ["light", uiLight, nextLight, [0, 0, 0]]] as const) {
    for (const [name, fill] of [["--glass", tok(ui, "glass")], ["--an-panel-glass", tok(next, "an-panel-glass")]] as const) {
      const shown = fill.map((v, i) => a * v + (1 - a) * worst[i]!);
      for (const text of ["muted", "ink", "on"]) {
        const r = ratio(tok(ui, text), shown);
        console.log(`glass-contrast ${theme} ${name} ${text} ${r.toFixed(2)}:1`);
        expect(r).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});
