import { expect, test } from "bun:test";
import { isNextHash, nextHash, pageHash, parseNext } from "./router";

test("isNextHash only takes the next prefix", () => {
  for (const h of ["#/next", "#/next/", "#/next/usage", "#/next/chat/a", "#/next?x=1"]) expect(isNextHash(h)).toBe(true);
  for (const h of ["", "#/", "#/agents", "#/nextx", "#/nexts/usage"]) expect(isNextHash(h)).toBe(false);
});
test("pages and their query", () => {
  expect(parseNext("#/next/usage")).toEqual({ kind: "page", page: "usage", query: {} });
  expect(parseNext("#/next/agents?agent=a%20b")).toEqual({ kind: "page", page: "agents", query: { agent: "a b" } });
});
test("unknown or malformed falls back to agents", () => {
  for (const h of ["#/next", "#/next/", "#/next/nope", "#/next/usage/x", "#/next/chat", "#/next/chat/", "#/next/chat/%E0%A4%A"])
    expect(parseNext(h)).toEqual({ kind: "page", page: "agents", query: {} });
});
test("chat window route", () => {
  expect(parseNext("#/next/chat/root")).toEqual({ kind: "chat", agent: "root", query: {} });
  expect(parseNext("#/next/chat/a%20b?tab=terminal")).toEqual({ kind: "chat", agent: "a b", query: { tab: "terminal" } });
});
test("round trip", () => {
  for (const r of [
    { kind: "page" as const, page: "trails" as const, query: { q: "x&y" } },
    { kind: "chat" as const, agent: "desk/arch", query: {} },
  ]) expect(parseNext(nextHash(r))).toEqual(r);
  expect(pageHash("usage")).toBe("#/next/usage");
});
