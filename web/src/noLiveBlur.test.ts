// No live blur in the web app. A backdrop filter makes Chromium blur the surface again on each frame of anything that
// moves beneath it (Map, top card working: GPU 727-966 mW with blur on, 62-92 mW with blur off). Card surfaces (card,
// panel, popover, menu, toast, composer) take a solid hex fill, so nothing behind them shows. This audit fails on any
// new backdrop filter, on a surface fill that is not solid, and on a fill that lets text drop under 4.5:1.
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

const FILL = /--(glass|an-panel-glass|an-pop-fill):([^;}]+)/g;
// the definitions of the surface fills in one token file; the .rail rule is an override, not a definition
const fills = (css: string) => [...css.split("\n").filter((l) => !l.startsWith(".rail ")).join("\n").matchAll(FILL)].map((m) => [m[1]!, m[2]!.trim()] as const);

test("solid surfaces: no --glass-a, and every surface fill is a 6-digit hex", () => {
  expect(files.filter((f) => read(f).includes("--glass-a"))).toEqual([]);
  const next = read("next/tokens.css");
  expect(next).toContain("--an-glass-fill:var(--glass)");
  expect(next).not.toMatch(/--an-glass-blur/);
  const all = [...fills(read("ui/tokens.css")), ...fills(next)];
  expect(all.length).toBe(6);
  for (const [name, v] of all) expect(`${name}:${v}`).toMatch(/:#[0-9a-f]{6}$/);
});

test("solid surfaces: the commit pane, the panel header and the map labels have no see-through base fill", () => {
  for (const [file, selector] of [["next/chat/ChatBody.vue", ".commit"], ["components/AgentnetPanel.vue", ".hd"], ["components/Office3D.vue", ".o3 .lbl"], ["components/Office3D.vue", ".o3 .lbl.fig::after"]] as const) {
    const rule = read(file).split("\n").find((l) => l.startsWith(`${selector}{`))!;
    const fill = /[{;]background:([^;}]+)/.exec(rule)![1]!;
    expect(`${selector} ${fill}`).not.toContain("transparent");
  }
});

// WCAG contrast of text on each solid surface fill.
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const ratio = (a: number[], b: number[]) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi! + 0.05) / (lo! + 0.05); };

test("surface-contrast: muted, ink and status text keep 4.5:1 on the solid fills, in both themes", () => {
  const [uiDark, uiLight] = read("ui/tokens.css").split(':root[data-theme="light"]{') as [string, string];
  const [nextDark, nextLight] = read("next/tokens.css").split(':root[data-theme="light"]{') as [string, string];
  const tok = (css: string, name: string) => hex(new RegExp(`--${name}:(#[0-9a-f]{6})`).exec(css)![1]!);
  for (const [theme, ui, next] of [["dark", uiDark, nextDark], ["light", uiLight, nextLight]] as const) {
    for (const [name, fill] of [...fills(ui), ...fills(next)]) {
      for (const text of ["muted", "ink", "on"]) {
        const r = ratio(tok(ui, text), hex(fill));
        console.log(`surface-contrast ${theme} --${name} ${text} ${r.toFixed(2)}:1`);
        expect(r).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});

test("solid surfaces: the map card box is never see-through; a card at rest dims its content and mixes its fill", () => {
  const rules = read("components/AgentCard.vue").split("\n").filter((l) => /^\.fcard[^ {]*\{/.test(l) && !l.split("{")[0]!.includes("::")); // the ::before/::after rings are not the box
  expect(rules.length).toBeGreaterThan(0);
  for (const r of rules) expect(r).not.toMatch(/[{;]opacity:/);
  const fill = read("components/AgentCard.vue").split("\n").find((l) => l.startsWith(".fsh{"))!;
  expect(fill).toContain("background:color-mix(in srgb,var(--bg) var(--dim,100%),var(--cv,var(--an-bg)))");
});
