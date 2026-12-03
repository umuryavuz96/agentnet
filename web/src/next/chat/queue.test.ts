import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
const src = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");

describe("the queue above the composer", () => {
  test("the composer has no Send now text button and the feed has no dashed queued bubble", () => {
    expect(src("./Composer.vue")).not.toMatch(/Send now<|sendNow|c\.queued/);
    expect(src("./OwnerBubble.vue")).not.toMatch(/dashed|\.bub\.queued/);
  });
  test("each queued row has two icon-only buttons, Send now and Cancel, with tooltip and aria-label", () => {
    const q = src("./QueuePin.vue"), btns = q.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(btns).toHaveLength(2);
    expect(btns[0]).toMatch(/aria-label="Send now[^"]*"[^>]*title="Send now"[\s\S]*<Icon name="arrow-up"/);
    expect(btns[1]).toMatch(/aria-label="Cancel[^"]*"[^>]*title="Cancel"[\s\S]*<Icon name="x"/);
    for (const b of btns) expect(b.replace(/<[^>]+>/g, "").trim()).toBe("");
  });
  test("the shelf draws the queue as its last sheet, from the chat's queue", () => {
    expect(src("./Shelf.vue")).toMatch(/<QueuePin[^>]*c\.queue\.value/);
  });
});

describe("Send now on a message the service lost (BRIEF-queue-lost-message-2026-12-03)", () => {
  test("the page sends it again with the same nonce instead of dropping the row", () => {
    const u = src("./useChat.ts");
    expect(u).toMatch(/queuedOutcome\(/);
    expect(u).toMatch(/"resend"[\s\S]{0,200}post\(nonce,/);
  });
});

describe("a delivered send never comes back as queued after a restart (BRIEF-queue-ghost-row-2026-12-03)", () => {
  test("the page's mid-turn mark ends as soon as the server lists the send", () => {
    expect(src("./useChat.ts")).toMatch(/watch\(\[serverPending, seen\][\s\S]{0,120}settleQueued\(optimistic\.value, serverPending\.value, seen\.value\)/);
  });
});
