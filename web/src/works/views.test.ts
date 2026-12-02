import { expect, test } from "bun:test";
import { registerView, resetViews, tabsFor, viewOf } from "../components/works/views/registry";

const C = {} as never;
const TABS = [{ id: "status", label: "Status", views: ["list"] }, { id: "design", label: "Design", views: ["picture"] }, { id: "code", label: "Code", views: ["graph", "sequence"] }];

test("a tab shows only when the server offers it and one of its views is registered, in the server's order", () => {
  resetViews();
  registerView({ id: "list", label: "Status", icon: "list", component: C });
  registerView({ id: "sequence", label: "Sequence", icon: "list", component: C });
  expect(tabsFor(TABS).map((t) => [t.id, t.views.map((v) => v.id)])).toEqual([["status", ["list"]], ["code", ["sequence"]]]); // no picture view yet: no Design tab
  expect(tabsFor(TABS.slice(0, 1)).map((t) => t.id)).toEqual(["status"]);
  expect(viewOf("graph")).toBeUndefined();
});

test("a view registered twice keeps the later one, so a hot reload does not stack tabs", () => {
  resetViews();
  registerView({ id: "list", label: "A", icon: "list", component: C });
  registerView({ id: "list", label: "B", icon: "list", component: C });
  expect(tabsFor(TABS).map((t) => t.views.map((v) => v.label))).toEqual([["B"]]);
});
