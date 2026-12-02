import { expect, test } from "bun:test";
import { briefFacts } from "./briefFacts";

test("steps and files set the scope, the larger wins", () => {
  expect(briefFacts("## Steps\n1. a\n").scope).toBe(1);
  expect(briefFacts("## Steps\n1. a\n2. b\n3. c\n4. d\n5. e\n6. f\n").scope).toBe(4);
  expect(briefFacts("touch a.ts, b.ts, c/d.vue, e.py, f.sh, g.md, h.json").scope).toBe(4);
  expect(briefFacts("touch a.ts and a.ts").facts).toContain("files 1");
});

test("words set novelty and risk", () => {
  const d = briefFacts("Design a new logo for the brand");
  expect(d.novelty).toBe(3); expect(d.risk).toBe(0);
  expect(briefFacts("fix the typo").novelty).toBe(1);
  expect(briefFacts("plain work").novelty).toBe(2);
  expect(briefFacts("deploy the live page").risk).toBe(1);
  expect(briefFacts("move the money").risk).toBe(2);
  expect(briefFacts("an irreversible migration").risk).toBe(3);
});

test("the owner quote becomes the ask", () => {
  expect(briefFacts(`Owner (Telegram 10733, 2026-12-02): "make sure it routes properly." Rule: x`).ask).toBe("make sure it routes properly.");
  expect(briefFacts(`The owner said “polish it”`).ask).toBe("polish it");
  expect(briefFacts("no quote here").ask).toBeUndefined();
});

test("only the title and steps carry the words: the brief's facts and rules do not", () => {
  const md = `# Brief: route tasks properly\n\n## Facts\nDesign work runs on Fable; never delete the money table.\n\n## Steps\n1. Role floor with tests.\n2. Warning on the Routing page.\n`;
  const f = briefFacts(md);
  expect(f.novelty).toBe(2); expect(f.risk).toBe(1); expect(f.facts).toBe("brief: steps 2, files 0, words page");
});
