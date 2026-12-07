import { describe, expect, test } from "bun:test";
import { fileChip } from "./chatMarkers";

const label = (html: string) => /<b>(.*)<\/b>/.exec(html)![1]!.replace(/<\/?i>/g, "");
describe("a path chip", () => {
  test("a file shows its base name and line; the full path stays in the data and the hover", () => {
    const h = fileChip("web/src/a.ts:47", "/r/web/src/a.ts");
    expect(label(h)).toBe("a.ts:47");
    expect(h).toContain('data-path="web/src/a.ts:47"');
    expect(h).toContain('title="/r/web/src/a.ts"');
  });
  test("a folder shows its base name, with or without the closing slash, and says it is a folder", () => {
    for (const p of ["/x/y/shots/", "/x/y/shots"]) {
      const h = fileChip(p, "/x/y/shots/");
      expect(label(h)).toBe("shots/");
      expect(h).toContain("data-dir");
    }
    expect(label(fileChip("~/", "/Users/u/"))).toBe("~/");
  });
});
