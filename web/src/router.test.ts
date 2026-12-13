import { expect, test } from "bun:test";
import { parseHash, toHash } from "./router";
import { directorState } from "./director";

test("parseHash defaults to home", () => {
  for (const h of ["", "#", "#/", "#/nope", "#nope", "#/Agents", "#/agents/x", "#/home/x"]) expect(parseHash(h)).toEqual({ page: "home", query: {} });
});
test("parseHash reads page and query", () => {
  expect(parseHash("#/scores?x=1")).toEqual({ page: "scores", query: { x: "1" } });
  expect(parseHash("#/home?agent=a%20b")).toEqual({ page: "home", query: { agent: "a b" } });
  expect(parseHash("#/agents")).toEqual({ page: "agents", query: {} });
  expect(parseHash("#/agents?list=identities&identity=web")).toEqual({ page: "agents", query: { list: "identities", identity: "web" } });
});
test("teams alias opens home", () => {
  expect(parseHash("#/teams?team=a")).toEqual({ page: "home", query: { team: "a" } });
});
test("an old link to the agents page with a query of Home opens Home", () => {
  for (const q of ["agent=a%20b", "chat=root&mode=panel", "view=3d", "team=t1", "setup=1", "chat=root&work=4"])
    expect(parseHash(`#/agents?${q}`).page).toBe("home");
  expect(parseHash("#/agents?chat=root&mode=panel")).toEqual({ page: "home", query: { chat: "root", mode: "panel" } });
  // the Sidekick pane's own keys alone, or any key of the Agents page, keep the Agents page
  expect(parseHash("#/agents?work=4&wtab=design")).toEqual({ page: "agents", query: { work: "4", wtab: "design" } });
  expect(parseHash("#/agents?open=fixer&work=4")).toEqual({ page: "agents", query: { open: "fixer", work: "4" } });
  expect(parseHash("#/agents?list=identities&base=1")).toEqual({ page: "agents", query: { list: "identities", base: "1" } });
});
test("toHash round trip", () => {
  for (const r of [{ page: "home" as const, query: { agent: "a b" } }, { page: "agents" as const, query: { list: "identities" } }, { page: "hooks" as const, query: {} }, { page: "trails" as const, query: { q: "x&y", n: "2" } }])
    expect(parseHash(toHash(r))).toEqual(r);
  expect(toHash({ page: "home", query: { agent: "a" } })).toBe("#/home?agent=a");
});

test("brains and personas open the identities of the Agents page", () => {
  expect(parseHash("#/personas")).toEqual({ page: "agents", query: { list: "identities" } });
  expect(parseHash("#/brains")).toEqual({ page: "agents", query: { list: "identities" } });
  expect(parseHash("#/brains?brain=web")).toEqual({ page: "agents", query: { list: "identities", identity: "web" } });
  expect(parseHash("#/brains?add=identities")).toEqual({ page: "agents", query: { list: "identities", add: "identities" } });
});


test("asks retired: #/asks and #/waiting open the director's chat with the Sidekick home over all agents", () => {
  const was = { ...directorState };
  directorState.hello = "";
  directorState.agents = { d1: { name: "boss-agent", director: true, life: "live" } } as never;
  for (const h of ["#/asks", "#/waiting", "#/waiting?x=1", "#/asks?check=3"]) expect(parseHash(h)).toEqual({ page: "home", query: { chat: "boss-agent", work: "home", scope: "all" } });
  directorState.agents = {};
  expect(parseHash("#/asks")).toEqual({ page: "home", query: { work: "home", scope: "all" } });
  directorState.hello = was.hello; directorState.agents = was.agents;
});
test("asks retired: #/pair?code keeps the page and adds pair", () => {
  parseHash("#/home");
  expect(parseHash("#/pair?code=AB12")).toEqual({ page: "home", query: { pair: "AB12" } });
  parseHash("#/hooks");
  expect(parseHash("#/pair?code=AB12")).toEqual({ page: "hooks", query: { pair: "AB12" } });
  expect(parseHash("#/hooks?pair=AB12")).toEqual({ page: "hooks", query: { pair: "AB12" } });
  parseHash("#/home");
});
