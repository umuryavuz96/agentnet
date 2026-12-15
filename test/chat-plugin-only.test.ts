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
  expect(read("OwnerBubble.vue")).toMatch(/v-(?:else-)?if="held && waiting" class="sub"[^>]*>\{\{ working \? \(why \?\? "Queued"\) : `\$\{agent\} has no agentnet connection: its plugin or hooks are not loaded` \}\}<\/p>/);
});

test("no Send now text button on the composer: Send now and Cancel are icon buttons on each queued row", () => {
  expect(all.match(/>Send now<\/button>/g)).toBeNull();
  expect(read("QueuePin.vue")).toMatch(/title="Send now"[\s\S]*title="Cancel"/);
});

test("no wording says the message is typed into a terminal", () => {
  expect(all).not.toMatch(/Delivered to the terminal|Type it into the terminal/);
});
