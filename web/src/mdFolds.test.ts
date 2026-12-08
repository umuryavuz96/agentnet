import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Glob } from "bun";
import { toggleFold, wireFolds } from "./mdFolds";
import { mdParse } from "./md";

const long = "```ts\n" + Array.from({ length: 11 }, (_, i) => "a" + i).join("\n") + "\n```";
const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// the few DOM parts the two functions touch (no DOM in the test run)
function block() {
  const attrs: Record<string, string> = {}, label = { textContent: "Show all 11 lines" }, classes = new Set<string>();
  const pre = { id: "" };
  const box = { classList: { toggle: (c: string) => (classes.has(c) ? (classes.delete(c), false) : (classes.add(c), true)) }, querySelectorAll: () => ({ length: 11 }) };
  const more = { previousElementSibling: pre, setAttribute: (k: string, v: string) => { attrs[k] = v; }, closest: () => box, querySelector: () => label };
  return { attrs, label, pre, more: more as unknown as Element };
}

describe("code block fold", () => {
  test("the button starts collapsed", () => {
    expect(mdParse(long)).toContain('<button type="button" class="md-more" aria-expanded="false">');
  });
  test("two equal blocks get two ids, each named by its own button", () => {
    const a = block(), b = block();
    wireFolds({ querySelectorAll: () => [a.more, b.more] } as unknown as ParentNode);
    expect(a.pre.id).toMatch(/^md-fold-\d+$/);
    expect(b.pre.id).not.toBe(a.pre.id);
    expect(a.attrs["aria-controls"]).toBe(a.pre.id);
    expect(b.attrs["aria-controls"]).toBe(b.pre.id);
  });
  test("a click sets aria-expanded and the label, both ways", () => {
    const a = block();
    toggleFold(a.more);
    expect([a.attrs["aria-expanded"], a.label.textContent]).toEqual(["true", "Show less"]);
    toggleFold(a.more);
    expect([a.attrs["aria-expanded"], a.label.textContent]).toEqual(["false", "Show all 11 lines"]);
  });
  test("every element that draws renderMd with v-html wires its folds", () => {
    const bare: string[] = [];
    for (const f of new Glob("**/*.vue").scanSync(new URL(".", import.meta.url).pathname)) {
      for (const tag of src("./" + f).match(/<\w[^<]*v-html="(?:renderMd\(|mdHtml"|html")[^<]*\/>/g) ?? []) if (!tag.includes("v-md-folds")) bare.push(`${f}: ${tag}`);
    }
    expect(bare).toEqual([]);
  });
});

describe("message folds", () => {
  test.each([["./next/chat/OwnerBubble.vue", "clip"], ["./components/AgentnetChatBody.vue", "cb-clip"]])("%s: the button names the folded box", (file, cls) => {
    const s = src(file);
    expect(s).toContain("const clipId = useId()");
    expect(s).toMatch(new RegExp(`class="${cls}" :id="clipId"`));
    expect(s).toMatch(/<button v-if="long"[^>]*:aria-expanded="open" :aria-controls="clipId"/);
  });
});
