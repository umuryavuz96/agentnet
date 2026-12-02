import { describe, expect, test } from "bun:test";
import { ticketsSource } from "./tickets";
import { copySource } from "./copy";
import { fits } from "../works/extract";
import type { AnchorAgent, AnchorItem } from "./types";

const agent: AnchorAgent = { id: "id-a", name: "a", project: null, branch: null };
const find = (text: string, kind: AnchorItem["kind"] = "owner") => ticketsSource.anchors.flatMap((r) => r.find({ id: "m1", kind, text, ts: 1 }, agent));

describe("issue-tracker source", () => {
  test("a bare key and a tracker link give the key once; the link keeps its host for resolve", () => {
    expect(find("work on ABC-123 today").map((h) => h.key)).toEqual(["ABC-123"]);
    const h = find("see https://example.atlassian.net/browse/ABC-124 and ABC-124 again");
    expect(h.map((x) => [x.key, x.target])).toEqual([["ABC-124", { host: "example.atlassian.net" }]]);
  });
  test("a branch checkout step names the key too", () => { expect(find("git checkout -b feat/ABC-9-login", "step").map((h) => h.key)).toEqual(["ABC-9"]); });
  test("encodings, standards and versions are not tickets", () => { expect(find("UTF-8, ISO-8601, SHA-256, RFC-7231, GPT-4, HTTP-2, ES-2020")).toEqual([]); });
  test("resolve reads the tracker through a live session only when the ref has a host", async () => {
    const io = { read: async (tool: string, args: Record<string, unknown>) => ({ tool, args, fields: { summary: "Sign-in rework", status: { name: "In Progress" } } }), fetch: async () => new Uint8Array(), run: async () => ({ status: 0, out: "", err: "" }) };
    expect(await ticketsSource.resolve!({ kind: "ticket", source: "tickets", target: { key: "ABC-1", host: "example.atlassian.net" }, label: "ABC-1" }, io))
      .toEqual({ available: true, title: "Sign-in rework", status: "In Progress", url: "https://example.atlassian.net/browse/ABC-1" });
    expect((await ticketsSource.resolve!({ kind: "ticket", source: "tickets", target: { key: "ABC-1" }, label: "ABC-1" }, io)).available).toBe(false);
  });
});

describe("copy-key source", () => {
  test("its kind reads old text to new text for the extractor and checks the data", () => {
    const k = copySource.kinds[0]!;
    expect(k.meaning).toContain("old");
    expect(fits({ key: "login.title", from: "Sign in", to: "Log in" }, k.schema)).toBe(true);
    expect(fits({ from: "Sign in" }, k.schema)).toBe(false);
  });
});
