import { expect, test } from "bun:test";
import { effect } from "vue";
import { shell } from "../shell/state";
import { tab } from "../inspectors/tab";
import { jumpTo, openOn, panelOf, questionsOpen, toggleQuestions } from "./questions";

test("the header toggle opens the side panel on the agent's Questions section, and closes it", () => {
  const state = panelOf("web-1"); state.rowId = "id-1";
  let seen = false;
  effect(() => { seen = questionsOpen("web-1"); });
  expect(seen).toBe(false);
  toggleQuestions("web-1");
  expect([seen, shell.inspector, tab.value]).toEqual([true, { kind: "agent", id: "id-1" }, "questions"]);
  toggleQuestions("web-1");
  expect([seen, shell.inspector]).toEqual([false, null]);
});
test("a marker in the feed opens the section on its question, from another tab or another agent", () => {
  panelOf("web-1").rowId = "id-1"; panelOf("web-2").rowId = "id-2";
  tab.value = "trail"; shell.inspector = { kind: "agent", id: "id-2" };
  openOn("web-1", "a/0");
  expect([questionsOpen("web-1"), questionsOpen("web-2"), panelOf("web-1").cur]).toEqual([true, false, "a/0"]);
});
test("the section's jump button tells the chat to show that reply, again for the same one", () => {
  jumpTo("web-1", "x"); const n = panelOf("web-1").jump!.n; jumpTo("web-1", "x");
  expect(panelOf("web-1").jump).toEqual({ item: "x", n: n + 1 });
});
