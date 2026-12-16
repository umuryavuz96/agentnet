import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-mount-"));
const { PROVIDER_ACTIONS, V1_PATHS, toLegacy } = await import("../src/net/mount");
const { agentPath } = await import("../src/net/routes");

const sample = (p: string) => p.replace("{ref}", "3").replace("/schedules/{id}/{op}", "/schedules/{id}/pause").replace("{id}", /^\/v1\/panel\/works|^\/v1\/panel\/refs\/|^\/v1\/agent\/refs\//.test(p) ? (p.includes("/refs/") ? "abcdefABC123" : "3") : p.startsWith("/v1/agent/tasks") || p.includes("/checks/") || p.includes("/schedules/") || p.includes("/flows/") || p.includes("/goals/") || p.includes("/items/") || p.includes("/library/") || p.includes("/reviews/") ? "3" : "t-1").replace("{name}", "a-1").replace("{tid}", "3").replace("{n}", "3").replace("{msg}", "3").replace("{op}", p.includes("/suggestions/") ? "yes" : p.includes("/reviews/") ? "post" : p.startsWith("/v1/panel/works") ? "merge" : "start").replace("{pid}", "4").replace("{key}", "4:12").replace("{line}", "a-1").replace("{side}", "after").replace("{service}", "shop.example").replace("{tab}", "T1").replace("{agent}", "a-1").replace("{type}", "reader").replace("{kind}", "services").replace("{host}", "shop.example");
describe("toLegacy", () => {
  test("every v1 path maps to an agent or panel route", () => {
    for (const p of V1_PATHS.filter((x) => x !== "/v1/health" && !x.startsWith("/v1/pair/") && !x.startsWith("/v1/events/"))) {
      const l = toLegacy(sample(p));
      expect(l, p).not.toBeNull();
      const bare = l!.replace(/^\/api\/v1/, "");
      const panel = /^\/(setup-move\/(preview|offer|dismiss|apply|undo)|agentnet\/(snapshot|stream|watch|usage|scores(\/grades)?|discipline|metrics|link|link-sites|avatar|hooks-live|terminal|summary|windows\/close-all|commits\/[^/]+|work-commits\/[^/]+|agents\/[a-z0-9-]+\/(score|tasks|message|open|close|schedules|stop|resume|despawn|run-schedule|prompt|send-now|cancel|feed|image|file|ref|history|mcp|loaded|permission|answer|reload|restart|desired|live-settings))|agentnet-panel\/(works.*|events(\/(sources|test))?|agents\/[a-z0-9-]+\/proof|schedules(\/(preview|[a-z0-9-]+(\/[a-z0-9-]+)?))?|packs(\/[a-z0-9-]+)?|flows(\/\d+(\/stop)?)?|reviews.*|refs.*|projects(\/.*)?|teams.*|standing(\/[a-z0-9-]+(\/(start|adopt))?)?|identities\/[a-z0-9-]+\/setup|base\/setup|map(\/(boss|spawn))?|runtimes|checks(\/\d+\/(resolve|close))?|goals(\/usage|\/\d+\/(missing|heart))?|items\/\d+\/mark|lines(\/.*)?)|trails\/(search|stats)|bgjobs(\/[A-Za-z0-9._-]+(\/file)?)?|arsenal(\/(agent|roles))?|brains(\/(import|scan|accept|location(\/remove)?))?|post-update(\/(dismiss|move-director))?|library(\/prompts(\/\d+(\/use)?)?|\/sources)?|agent-routing|usage\/stop-lines|usage\/providers|agent-compact|agent-thinking|evals\/summary|agent-hooks(\/.*)?|agent-update(\/.*)?|agent-repos|agent-director(\/(start|move|restart|pick-folder|reset|answer))?|agent-setup(\/install)?|agent-adopt(\/(scan|cancel|plan|apply|rollback|clean))?|agent-import(\/(proposal|scan|cancel|decide|preview|apply|rollback|stream))?|accounts(\/[a-z0-9-]+)?|connections(\/[a-z0-9-]+(\/(sign-in|key))?|\/return\/probe|\/providers\/[a-z0-9-]+\/(start|finish|disconnect|cancel|code|choice|accounts(\/[a-z0-9-]+)?))?|programs|catalog\/(site-icons\/[a-z0-9.-]+|[a-z]+(\/(refresh|logos\/[a-z0-9-]+\.svg|icons\/[a-z0-9-]+\.(svg|png)|[a-z0-9-]+\/(text|add)))?)|browsers(\/[a-z0-9-]+(\/(wake|sleep|resignin|sign-in(\/(done|cancel|picture|input))?|tabs(\/[A-Za-z0-9]+\/(picture|take|hand-back|input))?|agents\/[a-z0-9-]+\/(stop|allow)|services\/[a-z0-9.-]+))?)?|browsers\/[a-z0-9-]+\/services\/[A-Za-z0-9._-]+\/hosts\/(allow|no)|browser-asks(\/[A-Za-z0-9-]+\/(allow|no))?|who(\/[a-z0-9_-]+|\/agent\/[a-z0-9-]+)?|pair\/(requests|approve|deny|devices(\/[A-Za-z0-9_-]+)?))$/.test(bare);
      expect(agentPath(l!) || panel, `${p} -> ${l}`).toBe(true);
    }
  });
  test("every provider sign-in action is mounted on the panel, from the one list (the Submit of a pasted code got 404)", () => {
    for (const a of PROVIDER_ACTIONS) {
      expect(toLegacy(`/v1/panel/connections/providers/claude/${a}`), a).toBe(`/api/v1/connections/providers/claude/${a}`);
      expect(V1_PATHS, a).toContain(`/v1/panel/connections/providers/{kind}/${a}`);
    }
    expect(PROVIDER_ACTIONS).toContain("code");
    expect(toLegacy("/v1/panel/connections/providers/claude/code")).toBe("/api/v1/connections/providers/claude/code");
    expect(toLegacy("/v1/panel/connections/providers/claude/nope")).toBeNull();
  });
  test("sidekick routes map to the panel and agent prefixes", async () => {
    const { isPanelWrite } = await import("../src/net/mount");
    expect(toLegacy("/v1/panel/works")).toBe("/api/v1/agentnet-panel/works");
    expect(toLegacy("/v1/panel/works/12/pictures/offers")).toBe("/api/v1/agentnet-panel/works/12/pictures/offers");
    expect(toLegacy("/v1/panel/works/12/pictures/3/boxes/3:4/match")).toBe("/api/v1/agentnet-panel/works/12/pictures/3/boxes/3:4/match");
    expect(toLegacy("/v1/panel/works/suggestions/5/undo")).toBe("/api/v1/agentnet-panel/works/suggestions/5/undo");
    expect(toLegacy("/v1/panel/works/12/../x")).toBeNull();
    expect(toLegacy("/v1/agent/works/capture")).toBe("/api/v1/agentnet/works/capture");
    expect(toLegacy("/v1/agent/source-read")).toBe("/api/v1/agentnet/source-read");
    expect(isPanelWrite("PATCH", "/api/v1/agentnet-panel/works/3")).toBe(true);
    expect(isPanelWrite("GET", "/api/v1/agentnet-panel/works/3")).toBe(false);
  });
  test("spawn lives only under admin", () => { expect(toLegacy("/v1/agent/spawn")).toBeNull(); });
  test("health is served directly", () => { expect(toLegacy("/v1/health")).toBeNull(); });
  test("pairing start and poll are served directly (open routes)", () => { expect(toLegacy("/v1/pair/start")).toBeNull(); expect(toLegacy("/v1/pair/poll")).toBeNull(); });
});

describe("toLegacy: phase 5b panel paths", () => {
  const cases: [string, string | null][] = [
    ["/v1/panel/summary", "/api/v1/agentnet/summary"], ["/v1/panel/bgjobs", "/api/v1/bgjobs"], ["/v1/panel/bgjobs/j-1.a", "/api/v1/bgjobs/j-1.a"],
    ["/v1/panel/bgjobs/j1/file", "/api/v1/bgjobs/j1/file"], ["/v1/panel/arsenal", "/api/v1/arsenal"], ["/v1/panel/arsenal/agent", "/api/v1/arsenal/agent"],
    ["/v1/panel/arsenal/roles", "/api/v1/arsenal/roles"], ["/v1/panel/brains", "/api/v1/brains"], ["/v1/panel/library", "/api/v1/library"], ["/v1/panel/library/prompts/7/use", "/api/v1/library/prompts/7/use"], ["/v1/panel/library/prompts/x", null], ["/v1/panel/routing", "/api/v1/agent-routing"], ["/v1/panel/compact", "/api/v1/agent-compact"], ["/v1/panel/thinking", "/api/v1/agent-thinking"], ["/v1/panel/stop-lines", "/api/v1/usage/stop-lines"], ["/v1/panel/hooks", "/api/v1/agent-hooks"],
    ["/v1/panel/hooks/nodes", "/api/v1/agent-hooks/nodes"], ["/v1/panel/hooks/stream", "/api/v1/agent-hooks/stream"], ["/v1/panel/hooks/fires", "/api/v1/agent-hooks/fires"],
    ["/v1/panel/hooks/ab12cd/enabled", "/api/v1/agent-hooks/ab12cd/enabled"], ["/v1/panel/hooks/rollback", "/api/v1/agent-hooks/rollback"],
    ["/v1/panel/bgjobs/../x", null], ["/v1/panel/arsenal/other", null],
  ];
  for (const [from, to] of cases) test(from, () => { expect(toLegacy(from)).toBe(to); });
  test("isPanelWrite covers PUT and the moved write paths", async () => {
    const { isPanelWrite } = await import("../src/net/mount");
    expect(isPanelWrite("PUT", "/api/v1/arsenal/roles")).toBe(true); expect(isPanelWrite("PUT", "/api/v1/agent-routing")).toBe(true); expect(isPanelWrite("PUT", "/api/v1/usage/stop-lines")).toBe(true);
    expect(isPanelWrite("POST", "/api/v1/agent-hooks/rollback")).toBe(true); expect(isPanelWrite("GET", "/api/v1/agent-routing")).toBe(false);
  });
});

test("project and epic routes have v1 paths", async () => {
  const { toLegacy } = await import("../src/net/mount");
  expect(toLegacy("/v1/panel/projects")).toBe("/api/v1/agentnet-panel/projects");
  expect(toLegacy("/v1/panel/projects/12/folders/remove")).toBe("/api/v1/agentnet-panel/projects/12/folders/remove");
  expect(toLegacy("/v1/panel/projects/epics/7/move")).toBe("/api/v1/agentnet-panel/projects/epics/7/move");
  expect(toLegacy("/v1/panel/projects/sources")).toBe("/api/v1/agentnet-panel/projects/sources");
  expect(toLegacy("/v1/admin/goals/7/assign")).toBe("/api/v1/agentnet/goals/7/assign");
  expect(toLegacy("/v1/admin/projects/3/epics")).toBe("/api/v1/agentnet/projects/3/epics");
});
