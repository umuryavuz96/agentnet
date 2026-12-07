// G619: E focuses the edit field. The textarea sits inside v-for, so a string ref
// ("editEl") becomes an array and editEl.focus() throws "T.focus is not a function".
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(join(import.meta.dir, "DetailPane.vue"), "utf8");

describe("DetailPane edit field (G619)", () => {
  test("the edit textarea is set by a function ref, not a string ref inside v-for", () => {
    expect(src).not.toContain('ref="editEl"');
    expect(src).toContain(":ref=\"setEditEl\"");
    expect(src).toContain("function setEditEl(el: unknown)");
  });
});
