import { expect, test } from "bun:test";
import { parseHash, toHash } from "./router";
import { directorState } from "./director";

test("parseHash defaults to agents", () => {
  for (const h of ["", "#", "#/", "#/nope", "#nope", "#/Agents", "#/agents/x"]) expect(parseHash(h)).toEqual({ page: "agents", query: {} });
});
test("parseHash reads page and query", () => {
  expect(parseHash("#/scores?x=1")).toEqual({ page: "scores", query: { x: "1" } });
  expect(parseHash("#/agents?agent=a%20b")).toEqual({ page: "agents", query: { agent: "a b" } });
});
test("teams alias opens the agents page", () => {
  expect(parseHash("#/teams?team=a")).toEqual({ page: "agents", query: { team: "a" } });
});
test("toHash round trip", () => {
  for (const r of [{ page: "agents" as const, query: { agent: "a b" } }, { page: "hooks" as const, query: {} }, { page: "trails" as const, query: { q: "x&y", n: "2" } }])
    expect(parseHash(toHash(r))).toEqual(r);
  expect(toHash({ page: "agents", query: { agent: "a" } })).toBe("#/agents?agent=a");
});

test("personas alias opens the brains page", () => {
  expect(parseHash("#/personas")).toEqual({ page: "brains", query: {} });
});


test("asks retired: #/asks and #/waiting open the director's chat with the Sidekick home over all agents", () => {
  const was = { ...directorState };
  directorState.hello = "";
  directorState.agents = { d1: { name: "boss-agent", director: true, life: "live" } } as never;
  for (const h of ["#/asks", "#/waiting", "#/waiting?x=1", "#/asks?check=3"]) expect(parseHash(h)).toEqual({ page: "agents", query: { chat: "boss-agent", work: "home", scope: "all" } });
  directorState.agents = {};
  expect(parseHash("#/asks")).toEqual({ page: "agents", query: { work: "home", scope: "all" } });
  directorState.hello = was.hello; directorState.agents = was.agents;
});
test("asks retired: #/pair?code keeps the page and adds pair", () => {
  parseHash("#/agents");
  expect(parseHash("#/pair?code=AB12")).toEqual({ page: "agents", query: { pair: "AB12" } });
  parseHash("#/hooks");
  expect(parseHash("#/pair?code=AB12")).toEqual({ page: "hooks", query: { pair: "AB12" } });
  expect(parseHash("#/hooks?pair=AB12")).toEqual({ page: "hooks", query: { pair: "AB12" } });
  parseHash("#/agents");
});
