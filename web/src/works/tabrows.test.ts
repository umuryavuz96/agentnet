import { expect, test } from "bun:test";
import { registerView, resetViews, tabsFor } from "../components/works/views/registry";

const C = {} as never;
test("a tab the server counts at 0 rows is left out; one with rows or no figure shows", () => {
  resetViews();
  registerView({ id: "list", label: "Status", icon: "list", component: C });
  registerView({ id: "picture", label: "Design", icon: "list", component: C });
  registerView({ id: "graph", label: "Code", icon: "list", component: C });
  const T = [{ id: "status", label: "Status", views: ["list"] }, { id: "design", label: "Design", views: ["picture"], rows: 0 }, { id: "code", label: "Code", views: ["graph"], rows: 2 }];
  expect(tabsFor(T).map((t) => t.id)).toEqual(["status", "code"]);
  expect(tabsFor([{ ...T[1]!, rows: 1 }]).map((t) => t.id)).toEqual(["design"]); // a row came: the tab shows
});
