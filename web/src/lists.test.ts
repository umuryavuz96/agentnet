import { expect, test } from "bun:test";
import { lists, takeLists } from "./lists";

test("a payload sets the lists it carries and leaves the others", () => {
  takeLists({ models: ["a", "b"], efforts: ["x"] });
  takeLists({ events: ["E"], matcherEvents: ["E"] });
  expect([lists.models, lists.efforts, lists.events, lists.matcherEvents]).toEqual([["a", "b"], ["x"], ["E"], ["E"]]);
  takeLists({ models: ["c"] });
  expect([lists.models, lists.efforts]).toEqual([["c"], ["x"]]);
});
test("a payload without lists changes nothing", () => {
  takeLists({ models: ["c"] }); takeLists({}); takeLists(null);
  expect(lists.models).toEqual(["c"]);
});
