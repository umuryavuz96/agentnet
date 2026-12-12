// AGENT-1107: what the Connections page says for each state of a connection.
import { expect, test } from "bun:test";
import type { Connection } from "../../../../src/net/connections/types";
import { freeName, isWeb, rightsText, sentence, statusOf, toolsText, usedText } from "./connections";

const tools = (read: number, all: number) => Array.from({ length: all }, (_, i) => ({ name: `t${i}`, readOnly: i < read }));
const at = (p: Partial<Connection>) => statusOf({ state: "ready", reason: null, rights: "read", tools: tools(7, 30), ...p });

test("each state has its tone, its word and a sign-in where the owner can repair it", () => {
  expect(at({ state: "new", tools: [] })).toMatchObject({ tone: "", word: "Not signed in", signIn: true });
  expect(at({})).toEqual({ tone: "ok", word: "Signed in", note: "7 of 30 tools can read", signIn: false });
  expect(at({ state: "needs-sign-in", reason: "the service ended the sign-in. Sign in again" })).toEqual({ tone: "warn", word: "Needs you", note: "The service ended the sign-in. Sign in again.", signIn: true });
  expect(at({ state: "error", reason: "the service gave a wrong answer" })).toEqual({ tone: "bad", word: "Error", note: "The service gave a wrong answer.", signIn: true });
});

test("signed in with a reason is a warning, not healthy", () => {
  expect(at({ reason: "this sign-in ends after 60 minutes" })).toEqual({ tone: "warn", word: "Ends soon", note: "This sign-in ends after 60 minutes.", signIn: true });
});

test("a state without a reason still says what to do", () => {
  for (const state of ["needs-sign-in", "error"] as const) expect(at({ state }).note).not.toBe("");
});

test("tools, rights and users in words", () => {
  expect(toolsText({ rights: "all", tools: tools(7, 30) })).toBe("30 tools");
  expect(toolsText({ rights: "all", tools: tools(0, 1) })).toBe("1 tool");
  expect(toolsText({ rights: "read", tools: [] })).toBe("No tool list yet");
  expect([rightsText("read"), rightsText("all")]).toEqual(["Read only", "Everything"]);
  expect([usedText({ type: "backend", agents: 3 }), usedText({ type: "root", agents: 1 }), usedText({ type: "ops", agents: 0 })]).toEqual(["backend (3 agents)", "root", "ops"]);
  expect([sentence("no answer"), sentence("Done."), sentence("")]).toEqual(["No answer.", "Done.", ""]);
});

test("the proposed name is free and one the server takes", () => {
  expect(freeName({ id: "mail" }, [])).toBe("mail");
  expect(freeName({ id: "mail" }, ["mail", "mail-2"])).toBe("mail-3");
  for (const id of ["My Service_1", "__", "x".repeat(60)]) expect(freeName({ id }, [])).toMatch(/^[a-z0-9][a-z0-9-]{0,31}$/);
});

test("only a web address opens as the sign-in page", () => {
  expect(["https://a.example/x", "http://127.0.0.1:1/x", "javascript:alert(1)", "data:text/html,x", "nope"].map(isWeb)).toEqual([true, true, false, false, false]);
});
