import { expect, test } from "bun:test";
import { briefFacts } from "./briefFacts";

test("the brief gives the risk and the owner's words, not the size of the job", () => {
  const f = briefFacts("## Steps\n1. a\n2. b\n3. c\n4. d\n5. e\n6. f\n");
  expect(Object.keys(f).sort()).toEqual(["facts", "risk"]); // no scope, no novelty: the reader's hours are the one size
  expect(f.facts).toBe("brief: steps 6");
});

test("words set the risk", () => {
  expect(briefFacts("Design a new logo for the brand").risk).toBe(0);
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
  expect(f.risk).toBe(1); expect(f.facts).toBe("brief: steps 2, words page");
});
