import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { decideOn, pairCode, pairView } from "./pairSheet";

const req = { user_code: "AB12", name: "Mac app", created: 0, expires: 120_000 };

describe("pair sheet", () => {
  test("opens for pair=<code> on any page, closed otherwise", () => {
    for (const q of [{ pair: "ab12" }, { pair: " AB12 ", x: "1" }]) expect(pairCode(q)).toBe("AB12");
    expect(pairCode({})).toBe(""); expect(pairCode({ pair: "" })).toBe("");
  });
  test("shows the request for the code, or says it is gone", () => {
    expect(pairView("AB12", [req], 0)).toEqual({ found: true, name: "Mac app", code: "AB12", left: "2 min" });
    expect(pairView("ZZ99", [req], 0).found).toBe(false);
    expect(pairView("AB12", [{ ...req, expires: 30_000 }], 0).left).toBe("under a minute");
  });
  test("Approve and Deny call decidePair with the code", async () => {
    const calls: string[] = [];
    const decide = async (c: string, op: "approve" | "deny") => { calls.push(`${op}:${c}`); return ""; };
    expect(await decideOn("AB12", "approve", req.name, decide)).toEqual({ ok: true, text: "Mac app is signed in" });
    expect(await decideOn("AB12", "deny", req.name, decide)).toEqual({ ok: true, text: "Request denied" });
    expect(calls).toEqual(["approve:AB12", "deny:AB12"]);
    expect(await decideOn("AB12", "approve", req.name, async () => "nope")).toEqual({ ok: false, text: "nope" });
  });
  test("the default decider is decidePair and the shell mounts the sheet", () => {
    expect(readFileSync(new URL("./pairSheet.ts", import.meta.url), "utf8")).toContain("decidePair");
    expect(readFileSync(new URL("./PairSheet.vue", import.meta.url), "utf8")).toContain("decideOn");
    expect(readFileSync(new URL("../../App.vue", import.meta.url), "utf8")).toContain("<PairSheet");
  });
});
