// Page 10 and the Works board, last differences after 0.8.8.
// Each test failed on main 45424289 before the fix.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { kindById } = await import("../../../../src/net/works/kinds");
const { CORE_REF_KINDS } = await import("../../../../src/net/works/refs");
const R = await import("../../works/refer");

const src = (p: string) => readFileSync(join(import.meta.dir, p), "utf8");
const content = (n: number, meta: Record<string, unknown> = {}) => ({ items: Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `T${i}` })), meta, body: "x" });
const labels = (kind: string, c: ReturnType<typeof content>) => kindById(kind)!.actions?.(c).map((a) => a.label);

describe("page 10 last differences", () => {
  test("row 1: the refer menu has Refer in chat, Copy link and Open source; a chip names its kind as the design does", async () => {
    const menu = src("ReferPopover.vue");
    for (const l of ["LINK_LABEL", "SOURCE_LABEL", "REFER_LABEL"]) expect(menu).toContain(`{{ ${l} }}`);
    const M = await import("../../works/referMenu");
    expect([M.REFER_LABEL, M.LINK_LABEL, M.SOURCE_LABEL]).toEqual(["Refer in chat", "Copy link", "Open source"]);
    expect(Object.fromEntries(CORE_REF_KINDS.filter((k) => k.tag).map((k) => [k.id, k.tag]))).toEqual({ text: "Text", item: "Row" });
    expect(src("../../next/chat/Composer.vue")).toContain("{{ h.tag }}");
  });
  test("row 2: a draft row is a refer mark like every other row, and a right press does not start edit mode", () => {
    // Review draws the Reviews page's pane (owner 11947): its finding rows are the marks, made by the renderer's makeForRow
    expect(src("kinds/Review.vue")).toContain("makeForRow(props.head.id,");
    expect(src("../../reviews/DetailPane.vue")).toContain('v-refer="referMark(f)" data-row');
    for (const k of ["Tickets", "Checklist", "Table", "Text"]) {
      const v = src(`kinds/${k}.vue`);
      expect(v, k).toContain('v-refer="(q: string | null) => makeForRow(head.id,');
      expect(v, k).not.toContain(":data-refer=");
    }
    expect(R.makeForRow(9, "t1", "Add the sign-in page", null)).toEqual({ kind: "item", source: "draft", workId: 9, target: { draft: "9", row: "t1" }, label: "Add the sign-in page" });
    expect(R.makeForRow(9, "t1", "Add the sign-in page", "sign-in").kind).toBe("text");
    expect(src("ReferPopover.vue")).toMatch(/e\.button === 2 && markAt\(e\.target as Element\)\) e\.preventDefault\(\)/);
  });
  test("row 3: × keeps its room while it shows, so the type tag is never covered", () => {
    expect(src("kinds/kinds.css")).toContain('.sk-t[data-kind="tickets"] .kr-row:is(:hover,:focus-within) .kr-line{padding-right:28px}');
  });
  test("row 4: a draft with no actions gets its kind's buttons, never Looks good (S12, S13)", () => {
    expect(labels("tickets", content(4))).toEqual(["Create 4 tickets", "Change…"]);
    expect(labels("tickets", content(1))).toEqual(["Create 1 ticket", "Change…"]);
    expect(labels("text", content(0, { reply: "Does the director use the whole toolset?" }))).toEqual(["Post reply", "Edit", "Ask for another"]);
    for (const k of ["tickets", "checklist", "table", "text", "review"]) {
      const a = kindById(k)!.actions?.(content(2));
      expect(a?.[0], k).toMatchObject({ id: "done", primary: true });
      expect(a?.map((x) => x.label), k).not.toContain("Looks good");
    }
    expect(readFileSync(join(import.meta.dir, "../../../../src/net/works/drafts.ts"), "utf8")).not.toContain("Looks good");
  });
  test("row 5: under All, a search with no match says None match.", () => {
    expect(src("../../pages/Works.vue")).toContain('<p v-if="!sections.length" class="wk-empty">None match.</p>'); // AGENT-1161: groups became sections (by project or flat)
  });
  test("row 6: the chip line holds its 21 px chip, so a paused row is 62 high", () => {
    expect(src("./rows.css")).toMatch(/\.wk-ln\{[^}]*min-height:21px/); // AGENT-1161: the row rules moved to rows.css, shared by Row.vue
  });
});
