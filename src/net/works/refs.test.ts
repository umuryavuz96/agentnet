import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-works-refs-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../core/db");
const { refsBlock, REFS_OPEN, REFS_CLOSE } = await import("./refs");
const { createWork, makeRef, mayReadRef, refById } = await import("./store");

beforeEach(() => { useDatabase(new Database(":memory:")); });

describe("refs on a prompt", () => {
  test("the block lists each known reference with what the agent needs, and grants it to the agent", () => {
    const w = createWork("ABC-123", null);
    const t = makeRef({ kind: "text", source: "chat", target: { agent: "a", item: "m5" }, selector: { type: "quote", exact: "drop the password field" }, label: "drop the password field", workId: w.id }, "owner");
    const p = makeRef({ kind: "crop", source: "design", target: { file: "f1", node: "1:2" }, selector: { type: "rect", x: 1, y: 2, w: 3, h: 4, of: { w: 10, h: 10 } }, version: { id: "v9", at: 5 }, label: "Button", cropPath: "/tmp/c.png" }, "owner");
    const b = refsBlock([t.id, "missingABCDE", p.id], "id-x")!;
    expect(b.startsWith(REFS_OPEN)).toBe(true); expect(b.endsWith(REFS_CLOSE)).toBe(true);
    const list = JSON.parse(b.slice(REFS_OPEN.length, -REFS_CLOSE.length)) as Record<string, unknown>[];
    expect(list).toEqual([
      { id: t.id, kind: "text", work: w.id, source: "chat", target: { agent: "a", item: "m5" }, quote: "drop the password field", label: "drop the password field" },
      { id: p.id, kind: "crop", work: null, source: "design", target: { file: "f1", node: "1:2" }, rect: { x: 1, y: 2, w: 3, h: 4, of: { w: 10, h: 10 } }, version: "v9", crop: "/tmp/c.png", label: "Button" },
    ]);
    expect(mayReadRef(refById(t.id)!, "id-x")).toBe(true);
    expect(mayReadRef(refById(p.id)!, "id-y")).toBe(false);
  });
  test("no known reference gives no block", () => { expect(refsBlock(["nopeABCDEFGH"], "id-x")).toBeNull(); expect(refsBlock([], "id-x")).toBeNull(); });
});
