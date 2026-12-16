import { expect, test } from "bun:test";
import "../../testPage";
import { effect } from "vue";
import { route } from "../../router";
import { jumpTo, openOn, panelOf, questionsOpen, toggleQuestions } from "./questions";

test("the header toggle opens Sidekick at the chat's Questions (work=questions in the address), and dismisses it", () => {
  route.value = { page: "home", query: { chat: "web-1" } };
  let seen = false;
  effect(() => { seen = questionsOpen("web-1"); });
  expect(seen).toBe(false);
  toggleQuestions("web-1");
  expect([seen, route.value.query.work]).toEqual([true, "questions"]);
  toggleQuestions("web-1");
  expect([seen, route.value.query.work]).toEqual([false, undefined]);
});
test("a marker in the feed opens the Questions on its question; another chat's toggle is not lit", () => {
  route.value = { page: "home", query: { chat: "web-1" } };
  openOn("web-1", "a/0");
  expect([questionsOpen("web-1"), questionsOpen("web-2"), panelOf("web-1").cur, route.value.query.work]).toEqual([true, false, "a/0", "questions"]);
});
test("the jump button tells the chat to show that reply, again for the same one", () => {
  jumpTo("web-1", "x"); const n = panelOf("web-1").jump!.n; jumpTo("web-1", "x");
  expect(panelOf("web-1").jump).toEqual({ item: "x", n: n + 1 });
});
