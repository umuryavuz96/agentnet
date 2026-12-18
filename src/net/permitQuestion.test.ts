// AGENT-1325: a connector's own question (MCP elicitation) as a card the owner fills. Pure store, no server.
import { beforeEach, expect, test } from "bun:test";
import { addQuestion, answerPermit, fieldsOf, formProblem, permitsOf, permitsReset, pollPermit } from "./permits";

beforeEach(() => permitsReset());
const SCHEMA = { type: "object", required: ["allow"], properties: {
  allow: { type: "string", title: "Allow this app to use get_spreadsheet for this file", enum: ["once", "always"], enumNames: ["Only this time", "Always"] },
  note: { type: "string", description: "Why you allow it" }, rows: { type: "integer" }, keep: { type: "boolean", default: false } } };

test("the fields of a flat schema; one the form cannot show gives null", () => {
  expect(fieldsOf(SCHEMA)).toEqual([
    { key: "allow", label: "Allow this app to use get_spreadsheet for this file", required: true, type: "choice", choices: [{ value: "once", label: "Only this time" }, { value: "always", label: "Always" }] },
    { key: "note", label: "note", required: false, hint: "Why you allow it", type: "text" },
    { key: "rows", label: "rows", required: false, type: "number" },
    { key: "keep", label: "keep", required: false, initial: false, type: "boolean" }]);
  expect(fieldsOf({ properties: { tags: { type: "array" } } })).toBeNull();
  expect(fieldsOf({ properties: { plan: { oneOf: [{ const: "a", title: "Plan A" }, { const: "b" }] } } })![0]!.choices).toEqual([{ value: "a", label: "Plan A" }, { value: "b", label: "b" }]);
});

test("the card names the connector and holds the whole question; Accept needs every needed field", async () => {
  const q = addQuestion("bot", { server: "google-sheets", message: 'This agent wants to read "Example Spreadsheet" from an external user. Allow this?', mode: "form", schema: SCHEMA })!;
  expect(q).toMatchObject({ title: "google-sheets asks", tool: "mcp__google-sheets__question", options: [{ id: "yes", label: "Accept" }, { id: "no", label: "Decline" }] });
  expect(q.ask).toContain("Example Spreadsheet"); expect(q.form!.server).toBe("google-sheets"); expect(permitsOf("bot").map((p) => p.id)).toEqual([q.id]);
  expect(formProblem("bot", q.id, {})).toBe("Allow this app to use get_spreadsheet for this file is not set.");
  expect(answerPermit("bot", q.id, "yes", {})).toBeNull(); // a needed field is not set: nothing is answered
  expect(formProblem("bot", q.id, { allow: "never" })).toBe("Allow this app to use get_spreadsheet for this file is one of its choices.");
  expect(formProblem("bot", q.id, { allow: "once", rows: "x" })).toBe("rows is a number.");
  expect(answerPermit("other", q.id, "yes", { allow: "once" })).toBeNull(); // only for the agent it was asked of
  expect(answerPermit("bot", q.id, "yes", { allow: "once", rows: "3", keep: true, extra: "dropped" })?.id).toBe(q.id);
  expect(await pollPermit("bot", q.id, 0)).toEqual({ state: "answered", decision: { behavior: "allow", content: { allow: "once", rows: 3, keep: true } } });
  expect(await pollPermit("bot", q.id, 0)).toEqual({ state: "gone" }); // used once
});

test("Decline sends no values; a page to open is a card with Done; a form that cannot be shown is none", async () => {
  const q = addQuestion("bot", { server: "s", message: "m", mode: "form", schema: SCHEMA })!;
  answerPermit("bot", q.id, "no");
  expect((await pollPermit("bot", q.id, 0) as { decision: { behavior: string } }).decision.behavior).toBe("deny");
  const u = addQuestion("bot", { server: "s", message: "Sign in", mode: "url", url: "https://auth.example.com/login" })!;
  expect(u.form).toEqual({ server: "s", fields: [], url: "https://auth.example.com/login" }); expect(u.options[0]).toEqual({ id: "yes", label: "Done" });
  expect(addQuestion("bot", { server: "s", message: "m", mode: "url", url: "javascript:alert(1)" })).toBeNull();
  expect(addQuestion("bot", { server: "s", message: "m", mode: "form", schema: { properties: { x: { type: "object" } } } })).toBeNull();
});
