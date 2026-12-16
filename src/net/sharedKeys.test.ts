import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSharedKeys, varsWithShared } from "./sharedKeys";
import { readChatFile } from "./chatFiles";

test("shared keys are lowest priority and the chat cannot read them", () => {
  const root = mkdtempSync(join(tmpdir(), "shared-keys-"));
  mkdirSync(join(root, "config"));
  const shared = join(root, "config", "agent-keys.env");
  writeFileSync(shared, "KEY='shared'\nONLY='one'\n");
  const own = join(root, "own.env"); writeFileSync(own, "KEY='own'\n");
  expect(readSharedKeys(root)).toMatchObject({ KEY: "shared", ONLY: "one" });
  expect(varsWithShared(own, root)).toMatchObject({ KEY: "own", ONLY: "one" });
  expect(readChatFile(root, shared)).toBeNull();
  const listing = readChatFile(root, join(root, "config"));
  expect(listing?.kind === "dir" && listing.entries.some((e) => e.name === "agent-keys.env")).toBe(false);
});
