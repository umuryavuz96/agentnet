// Two chat look rules that only a stylesheet holds: tables use the chat column, and rows in the feed blur nothing.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("chat tables", () => {
  const body = read("./components/AgentnetChatBody.vue"), chips = read("./components/chat/chatText.css");
  test("a table fills the chat column and no cell is capped", () => {
    expect(body).toContain(".ac-md table{width:100%;");
    expect(body).not.toMatch(/\.ac-md t[hd][^{]*\{[^}]*max-width/);
    expect(body).not.toMatch(/\.md-table\{width:fit-content/);
  });
  test("a link chip in a cell keeps its name on one line and wraps the words beside it", () => {
    expect(chips).toContain(".ac-md td .cx-ref > b:not(.cx-title){flex:none;white-space:nowrap}");
    expect(chips).toMatch(/\.ac-md td \.cx-ref > \.cx-lt\{[^}]*text-overflow:ellipsis;white-space:nowrap/);
    expect(chips).toContain(".ac-md td .cx-ref{flex-wrap:nowrap;max-width:100%;vertical-align:middle}");
  });
});

describe("chips", () => {
  const css = read("./components/chat/chatText.css");
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1]!.trim(), m[2]!] as const);
  const chip = rules.filter(([sel]) => /\.cx-(chip|ref|lt|st|own)(?![\w-])/.test(sel));
  test("no chip rule lets a chip break or take a second line inside itself", () => {
    expect(chip.filter(([, body]) => /overflow-wrap:(anywhere|break-word)|flex-wrap:wrap|white-space:normal/.test(body)).map(([sel]) => sel)).toEqual([]);
    expect(rules.find(([sel]) => sel === ".cx-chip[class]")![1]).toContain("white-space:nowrap");
  });
  test("a chip wider than its place ends its words in an ellipsis", () => {
    for (const sel of [".cx-chip > b", ".cx-st", ".cx-own"]) expect(`${sel} ${rules.find(([x]) => x === sel)![1]}`).toContain("overflow:hidden;text-overflow:ellipsis");
    expect(rules.find(([sel]) => sel === ".ac-md td .cx-ref > b.cx-title")![1]).toContain("max-width:32ch");
  });
});

describe("chat feed", () => {
  test("no row in the feed has a live backdrop filter", () => {
    expect(read("./next/chat/Feed.vue")).not.toMatch(/backdrop-?filter/i); // no glass has one any more: noLiveBlur.test.ts
  });
});

describe("plan pin", () => {
  const pin = read("./next/chat/ProgressPin.vue");
  test("the title shows whole, and the old and new title share one grid cell", () => {
    const rules = [...pin.matchAll(/^\.title[^{\n]*\{[^}]*\}/gm)].map((m) => m[0]).join("\n");
    expect(rules).not.toMatch(/ellipsis|nowrap|[{;]height:|position:absolute/);
    expect(rules).toContain(".title span{grid-area:1/1;");
  });
});
