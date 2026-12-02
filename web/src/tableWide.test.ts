import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// Layout cannot run in bun: the real width check is the browser measure (the job report). This pins the rule that makes it.
const css = readFileSync(new URL("./components/chat/chatText.css", import.meta.url), "utf8");
const feed = readFileSync(new URL("./next/chat/Feed.vue", import.meta.url), "utf8");

test("the feed list is the container a table measures its room against", () => {
  expect(feed).toMatch(/\.list\{[^}]*container-type:inline-size/);
});
test("a chat table is as wide as its content, between the body and the pane, centred", () => {
  const rule = css.slice(css.indexOf("@container"));
  expect(rule).toMatch(/width:max-content/);
  expect(rule).toMatch(/min-width:100%/);
  expect(rule).toMatch(/max-width:calc\(100cqw/);
  expect(rule).toMatch(/left:50%;translate:-50% 0/);
});
