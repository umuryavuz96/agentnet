import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blockKind } from "./blockKind";
import { FeedParser } from "./feed";
import { buildRows } from "../../web/src/chatFeed";

const fx = join(import.meta.dir, "fixtures", "narration-row.jsonl");
const row = JSON.parse(readFileSync(fx, "utf8"));
const block = row.message.content[0];
const dir = mkdtempSync(join(tmpdir(), "narr-"));
const parse = (file: string) => { const p = new FeedParser(file, "a", () => null, 0); p.update(); return p; };
const feed = (name: string, content: unknown[]) => {
  const f = join(dir, name);
  writeFileSync(f, JSON.stringify({ ...row, message: { role: "assistant", content } }) + "\n");
  return parse(f);
};

describe("blockKind", () => {
  test("reads the kind from a real signature", () => expect(blockKind(block.signature)).toBe("narration"));
  test("a bad or short signature gives undefined and does not throw", () => {
    for (const s of ["", "zz", "!!!not base64!!!", "CAQ=", block.signature.slice(0, 12), "EgD/////", "Ev////////////8B"]) expect(blockKind(s)).toBeUndefined();
    expect(blockKind(undefined as unknown as string)).toBeUndefined();
  });
});

describe("narration in the feed", () => {
  test("the real row is reply text with the summarized mark, down to the chat row", () => {
    const f = join(dir, "real.jsonl"); copyFileSync(fx, f);
    const item = parse(f).get("n1:0")!;
    expect(item).toMatchObject({ kind: "assistant", summarized: true, text: block.thinking.trim() });
    expect(buildRows([], [item], "all")).toMatchObject([{ type: "assistant", summarized: true }]);
  });
  test("narration text is redacted like a text block", () => {
    const p = feed("secret.jsonl", [{ ...block, thinking: "use API_KEY=sk-abcdef1234567890abcd here" }]);
    expect(p.get("n1:0")!.kind).toBe("assistant");
    expect(p.get("n1:0")!.text).not.toContain("sk-abcdef");
  });
  test("empty narration and other thinking blocks stay thinking", () => {
    const p = feed("other.jsonl", [{ ...block, thinking: "" }, { type: "thinking", thinking: "plain thought", signature: "zz" }]);
    expect(p.get("n1:0")).toMatchObject({ kind: "thinking" });
    expect(p.get("n1:1")).toMatchObject({ kind: "thinking", text: "plain thought" });
    expect(p.get("n1:1")!.summarized).toBeUndefined();
  });
});
