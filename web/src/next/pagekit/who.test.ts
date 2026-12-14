import { expect, test } from "bun:test";
import { changesOf, changeText, isChosen, moveBody, saveChanges, tickFor, ticked, usedChips, whoPath, whoQuery, type Choice } from "./who";

const acc = (o: Partial<Parameters<typeof whoQuery>[0]>) => ({ tools: null, browser: "main", service: "kettle", inBrowser: false, ...o }) as Parameters<typeof whoQuery>[0];

test("the query names the connection and the browser service the account has; the first account's browser is the service alone", () => {
  expect(whoQuery(acc({ inBrowser: true }))).toEqual({ browser: "kettle" });
  expect(whoQuery(acc({ browser: "kettle-work", inBrowser: true }))).toEqual({ browser: "kettle-work/kettle" });
  expect(whoQuery(acc({ tools: { name: "kettle" } as never, inBrowser: true }))).toEqual({ connection: "kettle", browser: "kettle" });
  expect(whoQuery(acc({}))).toBeNull();
  expect(whoPath({ connection: "kettle", browser: "kettle-work/kettle" })).toBe("v1/panel/who?connection=kettle&browser=kettle-work%2Fkettle");
});

test("nobody is chosen at first; a tick gives the least of each, no tick takes all off", () => {
  expect(isChosen({ tools: "off", browser: "off" })).toBe(false);
  expect(isChosen({ tools: "some" })).toBe(true);
  expect(ticked({ connection: "c", browser: "b" }, true)).toEqual({ tools: "read", browser: "on" });
  expect(ticked({ browser: "b" }, true)).toEqual({ browser: "on" });
  expect(ticked({ connection: "c", browser: "b" }, false)).toEqual({ tools: "off", browser: "off" });
});

test("only what the owner changed is saved, a field apart; a list of tools stays", () => {
  const before: Choice[] = [{ type: "a", tools: "off", browser: "off", version: "1" }, { type: "b", tools: "some", browser: "on", version: "2" }, { type: "c", tools: "read", browser: "off", version: "3" }];
  expect(changesOf(before, { a: { tools: "read", browser: "on" }, b: { tools: "some", browser: "on" }, c: { tools: "read", browser: "on" } }))
    .toEqual([{ type: "a", tools: "read", browser: "on" }, { type: "c", browser: "on" }]);
  expect(changeText({ type: "a", tools: "read", browser: "on" }, before[0])).toBe("a added");
  expect(changeText({ type: "c", browser: "on" }, before[2])).toBe("c gets the browser");
  expect(changeText({ type: "c", tools: "off" }, before[2])).toBe("c taken off");
  expect(usedChips(before)).toEqual([{ type: "b", tools: true, browser: true }, { type: "c", tools: true, browser: false }]);
});

test("each change is one PUT; a type's second PUT takes the version of its first answer", async () => {
  const sent: [string, Record<string, unknown>][] = [];
  await saveChanges({ connection: "c", browser: "main/b" }, [{ type: "a", tools: "off", browser: "off", version: "v1" }], [{ type: "a", tools: "read", browser: "on" }],
    async (type, body) => { sent.push([type, body]); return { type, version: `v${sent.length + 1}` }; });
  expect(sent).toEqual([["a", { version: "v1", connection: "c", tools: "read" }], ["a", { version: "v2", browser: "main/b", on: true }]]);
});

test("a program: the query names it, a tick puts it on, and its change is one PUT with server and on", async () => {
  const q = { server: "tool" };
  expect(whoPath(q)).toBe("v1/panel/who?server=tool");
  expect(ticked(q, true)).toEqual({ server: "on" });
  expect(ticked(q, false)).toEqual({ server: "off" });
  expect(isChosen({ server: "on" })).toBe(true);
  const before: Choice[] = [{ type: "a", server: "off", version: "v1" }, { type: "b", server: "on", version: "v2" }];
  const ch = changesOf(before, { a: { server: "on" }, b: { server: "off" } });
  expect(ch).toEqual([{ type: "a", server: "on" }, { type: "b", server: "off" }]);
  expect(changeText(ch[0]!, before[0])).toBe("a added");
  expect(usedChips([{ type: "a", server: "on", version: "v" }])).toEqual([{ type: "a", tools: false, browser: false }]);
  const sent: [string, Record<string, unknown>][] = [];
  await saveChanges(q, before, ch, async (type, body) => { sent.push([type, body]); return { type, version: "n" }; });
  expect(sent).toEqual([["a", { version: "v1", server: "tool", on: true }], ["b", { version: "v2", server: "tool", on: false }]]);
});

test("a type that names the service directly: the move sends the connection with move, and the tools that it gets", () => {
  expect(moveBody({ type: "a", tools: "off", direct: true, version: "v1" }, "mail")).toEqual({ version: "v1", connection: "mail", tools: "read", move: true });
  expect(moveBody({ type: "a", tools: "all", direct: true, version: "v1" }, "mail")).toEqual({ version: "v1", connection: "mail", tools: "all", move: true });
});

test("one tick: browser and tools together; untick all off; a row with tools only shows ticked and unchanged sends nothing", () => {
  const q = { connection: "c", browser: "b" };
  const tools: Choice = { type: "t", tools: "read", browser: "off", version: "1" };
  expect(isChosen(tools)).toBe(true);
  expect(changesOf([tools], { t: { tools: "read", browser: "off" } })).toEqual([]);
  expect(changesOf([tools], { t: tickFor(q, false, tools) })).toEqual([{ type: "t", tools: "off" }]);
  expect(tickFor(q, true, tools)).toEqual({ tools: "read", browser: "off", server: undefined });
  const none: Choice = { type: "n", tools: "off", browser: "off", version: "2" };
  expect(changesOf([none], { n: tickFor(q, true, none) })).toEqual([{ type: "n", tools: "read", browser: "on" }]);
  const all: Choice = { type: "a", tools: "all", browser: "on", version: "3" };
  expect(changesOf([all], { a: tickFor(q, true, all) })).toEqual([]);
  expect(changesOf([all], { a: tickFor(q, false, all) })).toEqual([{ type: "a", tools: "off", browser: "off" }]);
  const prog: Choice = { type: "p", server: "off", version: "4" };
  expect(changesOf([prog], { p: tickFor({ server: "s" }, true, prog) })).toEqual([{ type: "p", server: "on" }]);
  expect(changesOf([prog], { p: tickFor({ server: "s" }, false, prog) })).toEqual([]);
});
