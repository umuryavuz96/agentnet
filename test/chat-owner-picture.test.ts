// Regression (owner 8336, "I attached image in message but nothing here"): a long text beside a pasted picture squeezed
// the picture to 0 px. The bubble stacks the picture row above the text, so the two never share a width.
// No DOM test harness here, so this checks the source; the live check pastes a picture with a long text and reads the
// picture's rendered width.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (f: string) => readFileSync(join(import.meta.dir, "..", "web", "src", "next", "chat", f), "utf8");
const bubble = read("OwnerBubble.vue"), composer = read("Composer.vue");

test("the owner bubble stacks its picture row above the text, so a long text cannot squeeze it", () => {
  expect(bubble).toMatch(/<p v-if="parts\.images\.length" class="pics">[\s\S]*<div v-if="parts\.text" class="clip"/);
  expect(bubble).toMatch(/\.bub\{display:flex;flex-direction:column;/);
});

test("a picture picked with the attach button goes the same way as a paste", () => {
  expect(composer).toMatch(/function picked\(e: Event\)[^\n]*c\.addPics\(/);
  expect(composer).toMatch(/function paste\(e: ClipboardEvent\)[\s\S]{0,300}c\.addPics\(files\)/);
  expect(composer).toMatch(/type="file" accept="image\/png,image\/jpeg,image\/gif,image\/webp"/);
});
