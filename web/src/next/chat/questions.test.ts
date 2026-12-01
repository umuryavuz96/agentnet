import { expect, test } from "bun:test";
import { effect } from "vue";
import { openOn, panelOf } from "./questions";

test("what the chat writes into a new panel state is seen by the header", () => {
  const state = panelOf("web-1");
  let seen = false;
  effect(() => { seen = state.open; });
  openOn("web-1", "a/0");
  expect([seen, state.cur]).toEqual([true, "a/0"]);
});
