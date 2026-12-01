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

describe("chat feed", () => {
  test("no row in the feed has a live backdrop filter", () => {
    expect(read("./next/chat/Feed.vue")).toContain(".list :deep(.an-glass){-webkit-backdrop-filter:none;backdrop-filter:none}");
  });
});
