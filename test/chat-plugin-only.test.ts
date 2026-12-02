// Owner chat reaches an agent only through its agentnet plugin: no Move director, no "cannot type into" lock, and a send the
// plugin cannot take yet says so under the bubble.
import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dir, "..", "web", "src", "next", "chat");
const read = (f: string) => readFileSync(join(dir, f), "utf8");
const all = readdirSync(dir).filter((f) => /\.(vue|ts)$/.test(f) && !f.endsWith(".test.ts")).map(read).join("\n");

test("the chat offers no Move director and never locks the box over a terminal", () => {
  expect(all).not.toMatch(/Move director|director\/move|NO_TERMINAL|noTerm|cannot type into/);
});

test("a waiting answer shows one muted line under the message", () => {
  expect(read("useChat.ts")).toMatch(/if \(j\?\.waiting\) waits\.value/);
  expect(read("OwnerBubble.vue")).toMatch(/v-(?:else-)?if="\(held \|\| queued\) && waiting" class="sub"[^>]*>\{\{ working \? \(why \?\? "Queued"\) : `Waiting for \$\{agent\} to connect` \}\}<\/p>/);
});

test("one Send now stands for every message that waits for the turn", () => {
  expect(all.match(/>Send now<\/button>/g)).toHaveLength(1);
  expect(read("Composer.vue")).toMatch(/v-if="c\.queued\.value\.length && !c\.gone\.value" class="now"/);
});

test("no wording says the message is typed into a terminal", () => {
  expect(all).not.toMatch(/Delivered to the terminal|Type it into the terminal/);
});
