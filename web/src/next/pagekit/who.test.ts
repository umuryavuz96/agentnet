import { expect, test } from "bun:test";
import { changesOf, changeText, isChosen, saveChanges, ticked, usedChips, whoPath, whoQuery, type Choice } from "./who";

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
