// One shell for every entry of the feed and the run box: only RowShell.vue may carry data-flip or data-grow, and each
// entry component renders through it, so a new row type moves like the others without opting in by hand.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";

const dir = import.meta.dir;
const ENTRIES = ["FeedRow", "ToolRun", "ToolRow", "HookGroup", "HookRow", "HookRunRow", "WaitBox", "OwnerBubble", "QuestionReply", "WorkingLine"];
const src = (n: string) => readFileSync(`${dir}/${n}.vue`, "utf8");

describe("row shell", () => {
  test("no component sets data-flip or data-grow itself", () => {
    const own = readdirSync(dir).filter((f) => f.endsWith(".vue") && f !== "RowShell.vue").filter((f) => /data-(flip|grow)\b/.test(readFileSync(`${dir}/${f}`, "utf8").replace(/<!--[\s\S]*?-->/g, "")));
    expect(own).toEqual([]);
  });
  test("every entry component renders through RowShell", () => {
    const bare = ENTRIES.filter((n) => !/<RowShell\b/.test(src(n)));
    expect(bare).toEqual([]);
  });
  test("the shell carries the flip mark", () => {
    expect(src("RowShell")).toMatch(/data-flip/);
  });
});
