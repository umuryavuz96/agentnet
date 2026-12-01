// The token rule of docs/desktop-next/README.md, checked in source: components take colour and type from tokens.css.
// No hex, rgb, hsl or named black / white, and no px font size, unless that line or the one above names the Swift line
// the measure comes from.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const RAW = [
  /(?<!href=")#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b(?![-\w])/, // a hex colour
  /\brgba?\(|\bhsla?\((?![^;`'"]*var\(--an-)|\boklch\(/, // a colour function that takes no token
  /(?:color|background|fill|stroke|border|shadow)[a-z-]*\s*:[^;}"]*(?<![-\w])(?:white|black)(?![-\w])/,
  /font-size\s*:\s*[\d.]+px|font\s*:[^;}"]*(?<![-\w.])[\d.]+px/, // a px font size
];

export const rawLines = (text: string): number[] => {
  const lines = text.split("\n");
  return lines.flatMap((l, i) => (RAW.some((r) => r.test(l)) && !/\.swift/.test(l + (lines[i - 1] ?? "")) ? [i + 1] : []));
};

test("the check finds raw colours and sizes, and lets a Swift measure pass", () => {
  expect(rawLines("a{color:#fff}")).toEqual([1]);
  expect(rawLines("a{box-shadow:0 1px 2px rgba(0,0,0,.2)}")).toEqual([1]);
  expect(rawLines("a{background:color-mix(in srgb,var(--an-sel) 60%,black)}")).toEqual([1]);
  expect(rawLines("a{font:600 14px/1.3 var(--an-sans)}")).toEqual([1]);
  expect(rawLines("a{font:600 14px/1.3 var(--an-sans)} /* Sidebar.swift:132 */")).toEqual([]);
  expect(rawLines("a{color:hsl(var(--h) var(--an-hue-s) var(--an-hue-l));font:var(--an-font-small);white-space:nowrap}")).toEqual([]);
  expect(rawLines('<a href="#add">x</a>')).toEqual([]);
});

test("no component of the new screens has a raw colour or font size", () => {
  const root = import.meta.dir;
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => /\.(vue|css)$/.test(f) && f !== "tokens.css");
  expect(files.length).toBeGreaterThan(50);
  expect(files.flatMap((f) => rawLines(readFileSync(join(root, f), "utf8")).map((n) => `${relative(root, join(root, f))}:${n}`))).toEqual([]);
});
