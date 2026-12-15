import { describe, expect, test } from "bun:test";
import { hasOf, plusHas, textsOf, memoryWord, connOrder, effectiveOf, addRule, adoptOf, canAdopt, canEdit, lockWord, showChanged, startWay, libraryOf, addTo, changeCount, changes, connRowsOf, countsFor, draftOf, dropGrant, fromWord, nameProblem, removeFrom, removeRule, ruleRowsOf, rowsOf, setField, setGrant, setOn, stateWord, tabOfField, tabsOf, tokensWord, viewOf, AGENTS_SUB, agentOfWord, countWords, CHANGED_WORD, picksOf, skillsSub } from "./standing";

const view = () => viewOf({
  version: "v7",
  own: { identity: "writer", description: "Writes the weekly notes", skills: ["proofread"], connections: { calendar: "read" }, model: "sonnet" },
  text: { identity: "You write.", own: null, rules: "" },
  effective: {
    skills: [{ name: "search", about: "Find text", from: "base" }, { name: "outline", from: "identity" }, { name: "proofread", from: "agent" }],
    servers: [], browser: ["mail.example"],
    connections: [{ name: "drive", grant: "all", from: "identity" }, { name: "calendar", grant: "read", from: "agent" }],
    permissions: { defaultMode: "default", allow: [{ rule: "Bash(ls:*)", from: "identity" }], ask: [], deny: [{ rule: "Bash(rm:*)", from: "base" }, { rule: "WebFetch", from: "identity" }] },
    keys: [{ name: "NOTES_TOKEN", from: "identity", set: false }], hooks: [{ event: "Stop", run: "notify", from: "base" }], settings: [{ key: "theme", from: "base" }], memory: "own",
  },
  agents: ["notes-1"],
});

describe("reading an answer", () => {
  test("a short answer still has every list", () => {
    const v = viewOf({ version: 3 });
    expect(v.version).toBe("3");
    expect(v.effective.skills).toEqual([]);
    expect(v.effective.permissions).toEqual({ mode: null, allow: [], ask: [], deny: [] });
    expect(v.text).toEqual({ identity: "", own: null, rules: "" });
    expect(v.effective.memory).toBe("own");
  });
  test("a name alone is an item of the identity", () => {
    expect(view().effective.browser).toEqual([{ name: "mail.example", from: "identity" }]);
  });
  test("the server's item, rule, run and key fields", () => {
    const v = view();
    expect(v.effective.permissions.mode).toBe("default");
    expect(v.effective.permissions.deny[0]).toEqual({ name: "Bash(rm:*)", from: "base" });
    expect(v.effective.hooks).toEqual([{ event: "Stop", command: "notify", from: "base" }]);
    expect(v.effective.keys).toEqual([{ name: "NOTES_TOKEN", from: "identity", set: false }]);
    expect(viewOf({ effective: { browser: [{ item: "shop/mail", from: "agent" }] } }).effective.browser[0]!.name).toBe("shop/mail");
  });
  test("the library's setup lists", () => {
    const l = libraryOf({ skills: [{ name: "account-skill" }], prompts: [], setup: { skills: [{ name: "tdd", about: "Test first" }], browser: [{ item: "mail", about: "Mail" }], permissions: [{ rule: "deny Bash(sudo rm:*)", about: "the base: every agent" }] } });
    expect(l.skills).toEqual([{ name: "tdd", about: "Test first" }]);
    expect(l.browser).toEqual([{ name: "mail", about: "Mail" }]);
    expect(l.permissions[0]!.name).toBe("deny Bash(sudo rm:*)");
    expect(l.servers).toEqual([]);
  });
});

describe("words", () => {
  test("where a part comes from, seen from the level", () => {
    expect(fromWord("identity", "agent")).toBe("from its identity");
    expect(fromWord("base", "agent")).toBe("from every agent");
    expect(fromWord("base", "identity")).toBe("from every agent");
    expect(fromWord("agent", "agent")).toBe("only this agent");
    expect(fromWord("identity", "identity")).toBe("its own");
    expect(fromWord("base", "base")).toBe("for every agent");
    expect(fromWord("work", "agent")).toBe("from its work folder");
    expect(fromWord("agentnet", "agent")).toBe("from agentnet");
  });
  test("whom a change counts for", () => {
    expect(countsFor("identity", ["a", "b"])).toContain("the 2 agents of this identity");
    expect(countsFor("base", [])).toContain("every agent");
  });
  test("state, tokens", () => {
    expect(stateWord({ state: "idle", live: false })).toEqual({ text: "Stopped", tone: "off" });
    expect(stateWord({ state: "asleep", live: false })).toEqual({ text: "Asleep", tone: "off" });
    expect(stateWord({ state: "idle", live: false, error: "no identity" }).tone).toBe("bad");
    expect(tokensWord(300_000)).toBe("300K");
    expect(tokensWord(1_000_000)).toBe("1M");
  });
  test("a new name", () => {
    expect(nameProblem("Bad Name", [])).toContain("lowercase");
    expect(nameProblem("notes-1", ["notes-1"])).toContain("exists");
    expect(nameProblem("notes-2", ["notes-1"])).toBe("");
  });
});

describe("the draft", () => {
  test("no change, no body", () => {
    const v = view();
    expect(changes(v, draftOf(v))).toBeNull();
  });
  test("only what changed goes to the server; a removed field is null", () => {
    const v = view(), d = draftOf(v);
    setField(d, "model", undefined);
    d.text.rules = "Answer in short lines.";
    expect(changes(v, d)).toEqual({ set: { model: null }, text: { rules: "Answer in short lines." } });
    expect(changeCount(v, d)).toBe(2);
  });
  test("the draft is a copy: the view stays as it was", () => {
    const v = view(), d = draftOf(v);
    addTo(d, "skills", "summarize");
    expect(v.own.skills).toEqual(["proofread"]);
  });
});

describe("list rows", () => {
  test("lower levels first, then this level's own; a switched-off one stays, marked off", () => {
    const v = view(), d = draftOf(v);
    setOn(d, "skills", "outline", false);
    expect(rowsOf("agent", v.effective.skills, d, "skills").map((r) => [r.name, r.from, r.on, r.mine])).toEqual([
      ["search", "base", true, false], ["outline", "identity", false, false], ["proofread", "agent", true, true],
    ]);
    expect(d.own.off).toEqual({ skills: ["outline"] });
    setOn(d, "skills", "outline", true);
    expect(d.own.off).toBeUndefined();
  });
  test("added and removed in the draft", () => {
    const v = view(), d = draftOf(v);
    addTo(d, "skills", "summarize");
    removeFrom(d, "skills", "proofread");
    const rows = rowsOf("agent", v.effective.skills, d, "skills", [{ name: "summarize", about: "Shorter text" }]);
    expect(rows.map((r) => r.name)).toEqual(["search", "outline", "summarize"]);
    expect(rows.at(-1)).toMatchObject({ added: true, about: "Shorter text" });
    expect(d.own.skills).toEqual(["summarize"]);
  });
  test("a program and a service show their label as the title and their line under it; a name with no label shows itself", () => {
    const v = viewOf({ version: "1", own: {}, text: {}, agents: [], effective: {
      servers: [{ name: "house", label: "House know-how", about: "House rules, corrections and project notes", from: "identity" }, { name: "plain", about: "plain-cmd", from: "identity" }],
      connections: [{ name: "draw-1", label: "Draw", about: "Draws pictures", grant: "read", from: "identity" }],
    } });
    const d = draftOf(v);
    addTo(d, "servers", "shop"); setGrant(d, "mail-1", "read");
    const lib = libraryOf({ setup: { servers: [{ name: "shop", label: "Shop", about: "Buys things" }], connections: [{ name: "mail-1", label: "Mail", about: "Reads mail" }] } });
    expect(rowsOf("agent", v.effective.servers, d, "servers", lib.servers).map((r) => [r.name, r.label, r.about])).toEqual([
      ["house", "House know-how", "House rules, corrections and project notes"], ["plain", "plain", "plain-cmd"], ["shop", "Shop", "Buys things"]]);
    expect(connRowsOf("agent", v.effective.connections, d, lib.connections).map((r) => [r.name, r.label, r.about])).toEqual([["draw-1", "Draw", "Draws pictures"], ["mail-1", "Mail", "Reads mail"]]);
  });
  test("an identity edits its own and sees the base's", () => {
    const v = view();
    const iv = { ...v, own: { skills: ["outline"] } }, d = draftOf(iv);
    expect(rowsOf("identity", v.effective.skills, d, "skills").map((r) => [r.name, r.mine])).toEqual([["search", false], ["proofread", false], ["outline", true]]);
  });
});

describe("connections", () => {
  test("rights of a lower level can be changed here, and given back", () => {
    const v = view(), d = draftOf(v);
    setGrant(d, "drive", "read");
    let rows = connRowsOf("agent", v.effective.connections, d);
    expect(rows.find((r) => r.name === "drive")).toMatchObject({ grant: "read", set: true, mine: false });
    dropGrant(d, "drive");
    rows = connRowsOf("agent", v.effective.connections, d);
    expect(rows.find((r) => r.name === "drive")).toMatchObject({ grant: "all", set: false });
    expect(changes(v, d)).toBeNull();
  });
  test("chosen tools", () => {
    const v = view(), d = draftOf(v);
    setGrant(d, "calendar", ["list_events"]);
    expect(changes(v, d)).toEqual({ set: { connections: { calendar: ["list_events"] } } });
  });
});

describe("permissions", () => {
  test("deny lists add up: a deny of the base and one of the identity are both locked for an agent", () => {
    const v = view(), d = draftOf(v);
    const rows = ruleRowsOf("agent", v.effective.permissions.deny, d, "deny");
    expect(rows.map((r) => [r.name, r.locked])).toEqual([["Bash(rm:*)", true], ["WebFetch", true]]);
  });
  test("add and remove a rule of this level", () => {
    const v = view(), d = draftOf(v);
    addRule(d, "allow", "Read");
    expect(d.own.permissions).toEqual({ allow: ["Read"] });
    removeRule(d, "allow", "Read");
    expect(d.own.permissions).toBeUndefined();
  });
  // the agent's list wins key by key: the first own rule starts from the rules it is given, so none goes away unseen
  test("the first own allow rule keeps the rules it is given; an own deny list only adds, the given blocks stay", () => {
    const v = viewOf({ own: { identity: "writer" }, effective: { permissions: { allow: [{ rule: "Bash(ls:*)", from: "identity" }], deny: [{ rule: "Bash(rm:*)", from: "base" }, { rule: "WebFetch", from: "identity" }] } } });
    const d = draftOf(v);
    addRule(d, "allow", "Read", v.effective.permissions.allow);
    addRule(d, "deny", "Write", v.effective.permissions.deny);
    expect(d.own.permissions).toEqual({ allow: ["Bash(ls:*)", "Read"], deny: ["Write"] });
    expect(ruleRowsOf("agent", v.effective.permissions.allow, d, "allow")).toEqual([
      { name: "Bash(ls:*)", from: "identity", mine: true, locked: false }, { name: "Read", from: "agent", mine: true, locked: false },
    ]);
    expect(ruleRowsOf("agent", v.effective.permissions.deny, d, "deny").map((r) => [r.name, r.mine, r.locked])).toEqual([["Bash(rm:*)", false, true], ["WebFetch", false, true], ["Write", true, false]]);
  });
  test("a list of its own shows only its own rules: a given one it took out does not count", () => {
    const v = viewOf({ own: { identity: "writer", permissions: { allow: ["Read"] } }, effective: { permissions: { allow: [{ rule: "Read", from: "agent" }] } } });
    const d = draftOf(v);
    expect(ruleRowsOf("agent", v.effective.permissions.allow, d, "allow").map((r) => r.name)).toEqual(["Read"]);
  });
});

describe("tabs", () => {
  test("the base shows its lists only", () => {
    expect(tabsOf("base").map(([t]) => t)).toEqual(["instructions", "skills", "connections", "permissions", "proof"]);
    expect(tabsOf("agent").length).toBe(8);
    expect(tabsOf("identity").map(([t]) => t)).toEqual(expect.arrayContaining(["events", "proof"]));
    expect(tabsOf("base").map(([t]) => t)).not.toContain("events");
    expect(tabsOf("identity").map(([t]) => t)).toContain("run"); expect(tabOfField("provider")).toBe("run");
  });
  test("a refused field names its tab", () => {
    expect(tabOfField("connections.drive")).toBe("connections");
    expect(tabOfField("copies.max")).toBe("run");
    expect(tabOfField("permissions.deny[0]")).toBe("permissions");
    expect(tabOfField("events[0].where.foo")).toBe("events");
    expect(tabOfField("proof.kinds")).toBe("proof");
    expect(tabOfField(undefined)).toBeNull();
  });
});

describe("the base", () => {
  const base = viewOf({ version: "b1", own: { skills: ["search"], permissions: { deny: ["Bash(rm:*)"] } }, effective: { skills: [{ name: "search", from: "base" }], permissions: { deny: [{ rule: "Bash(rm:*)", from: "base" }] } } });
  test("its own block stays, a new one can go again", () => {
    const d = draftOf(base);
    addRule(d, "deny", "WebFetch");
    expect(ruleRowsOf("base", base.effective.permissions.deny, d, "deny")).toEqual([
      { name: "Bash(rm:*)", from: "base", mine: true, locked: true }, { name: "WebFetch", from: "base", mine: true, locked: false },
    ]);
  });
  test("its own skills are its draft", () => {
    expect(rowsOf("base", base.effective.skills, draftOf(base), "skills")).toEqual([{ name: "search", label: "search", about: "", from: "base", on: true, mine: true, added: false }]);
  });
});

describe("switched off after a save", () => {
  test("a name the agent switched off stays in the list, off, though the merged answer leaves it out", () => {
    const v = viewOf({ own: { identity: "writer", off: { skills: ["outline"], connections: ["calendar"] } }, effective: { skills: [{ name: "search", from: "base" }] } });
    const d = draftOf(v);
    expect(rowsOf("agent", v.effective.skills, d, "skills", [{ name: "outline", about: "Plan the text" }]).map((r) => [r.name, r.on, r.about])).toEqual([["search", true, ""], ["outline", false, "Plan the text"]]);
    setOn(d, "skills", "outline", true);
    expect(d.own.off).toEqual({ connections: ["calendar"] });
    expect(connRowsOf("agent", [], d).map((r) => [r.name, r.on])).toEqual([["calendar", false]]);
  });
});

describe("a standing agent without a file", () => {
  test("Setup changed shows only for an agent that runs", () => {
    expect(showChanged({ changed: true, live: true })).toBe(true);
    expect(showChanged({ changed: true, live: false })).toBe(false);
    expect(showChanged({ changed: false, live: true })).toBe(false);
  });
  test("Start wakes an agent whose row exists (stopped or asleep), starts one that never ran, and never starts a running one", () => {
    expect(startWay(undefined)).toBe("start");
    expect(startWay({ life: "gone" })).toBe("start");
    expect(startWay({ life: "failed", asleepAt: null })).toBe("start");
    expect(startWay({ life: "live", asleepAt: 5 })).toBe("wake");
    expect(startWay({ life: "stopping" })).toBe("wake");
    expect(startWay({ life: "live", asleepAt: null })).toBe("runs");
    expect(startWay({ life: "starting" })).toBe("runs");
  });
  test("a locked row says why in plain words, never a command; only a row on a type's setup can be made changeable", () => {
    const type = { setup: "type" as const, editable: false, note: "runs on the setup /x/types/a/setup.json: run agentnet agents adopt a to change it here" };
    expect(lockWord(type)).toBe("Runs on the setup of its type, so it cannot be changed here yet.");
    expect(lockWord(type)).not.toContain("agentnet");
    expect(canAdopt(type)).toBe(true);
    expect(canAdopt({ setup: "shared", editable: false })).toBe(false);
    expect(canAdopt({ setup: "file", editable: true })).toBe(false);
  });
  test("the dry run of adopt reads a short or odd answer", () => {
    expect(adoptOf({ name: "a", identity: "a", makes: ["one", 2], differs: [{ what: "rules", before: "x", after: "y" }, { before: "no what" }], ok: true }))
      .toEqual({ name: "a", identity: "a", makes: ["one"], differs: [{ what: "rules", before: "x", after: "y" }], ok: true, reason: "" });
    expect(adoptOf(null)).toMatchObject({ ok: false, makes: [], differs: [] });
  });
  test("only an agent with a file opens its setup; an older server without the field counts as one", () => {
    expect(canEdit({ editable: true })).toBe(true);
    expect(canEdit({ editable: false, note: "runs on the shared setup" })).toBe(false);
    expect(canEdit({})).toBe(true);
  });
});

test("a list row says what its numbers count and leaves a zero out (G956 finding 3)", () => {
  expect(countWords({ skills: 3, connections: 0, programs: 2 })).toEqual([{ key: "programs", text: "2 programs" }]);
  expect(countWords({ skills: 0, connections: 1, programs: 1 })).toEqual([{ key: "services", text: "1 service" }, { key: "programs", text: "1 program" }]);
  expect(countWords({ skills: 0, connections: 0 })).toEqual([]);
});

test("a changed setup says what it means and what to do; the page says these are the agents you set up (G956 finding 4)", () => {
  expect(CHANGED_WORD).toBe("Changed: counts after a restart");
  expect(AGENTS_SUB).toContain("agents you set up");
  expect(AGENTS_SUB).toContain("director starts one when a task fits");
});

test("the setup window shows an agent's name once when its identity has the same name (G956 finding 8)", () => {
  expect(agentOfWord("helper", "helper")).toBe("agent");
  expect(agentOfWord("shop", "web-dev")).toBe("agent of web-dev");
  expect(agentOfWord("shop", "")).toBe("agent with no identity");
});

test("Skills offers the library before any search, and speaks of switching off only when there is one to switch (G956 finding 6)", () => {
  const lib = [{ name: "a", about: "A one" }, { name: "b", about: "B one" }];
  expect(picksOf(lib, ["a"])).toEqual([{ name: "b", about: "B one" }]);
  expect(skillsSub([])).toBe("What it can do. Pick a skill from the library below.");
  expect(skillsSub([{ mine: true }])).toBe("What it can do. Pick a skill from the library below.");
  expect(skillsSub([{ mine: false }])).toContain("Switch off a skill its identity gives");
});

test("the Identities row says what its number counts, and leaves a zero out", () => {
  expect(countWords({ skills: 0, connections: 0, agents: 3 })).toEqual([{ key: "agents", text: "3 agents" }]);
  expect(countWords({ skills: 0, connections: 0, agents: 1 })).toEqual([{ key: "agents", text: "1 agent" }]);
  expect(countWords({ skills: 0, connections: 0, agents: 0 })).toEqual([]);
});

describe("all that it really has (GET has, AGENT-1177)", () => {
  const has = hasOf({
    work: "/w", texts: [{ part: "base-rules", from: "base", path: "/b/rules.md", text: "r", size: 1 }, { part: "work", from: "work", path: "/w/CLAUDE.md", text: "w", size: 1, when: "x" }, { part: "nope" }],
    skills: [{ name: "pasta", from: "work", about: "Cooks", path: "/w/.claude/skills/pasta" }, { name: "tdd", from: "work" }], servers: [{ name: "notes", from: "work", state: "switched off in its work folder" }],
    plugins: [{ name: "agentnet", from: "agentnet" }], permissions: { deny: [{ name: "Read(//x)", from: "agentnet" }] }, hooks: [{ event: "Stop", run: "done.py", from: "work" }],
    memory: { kind: "folder", path: "/m", from: "identity", file: true }, lost: [{ kind: "skills", name: "tdd", from: "work", used: "identity" }],
  });
  test("an answer that may be short reads with every list present; a text without a path is left out", () => {
    expect(has.texts.map((t) => t.part)).toEqual(["base-rules", "work"]);
    expect(has.permissions.allow).toEqual([]); expect(has.permissions.deny).toEqual([{ name: "Read(//x)", from: "agentnet" }]);
    expect(has.hooks).toEqual([{ event: "Stop", command: "done.py", from: "work" }]);
    expect(hasOf(undefined)).toMatchObject({ work: null, texts: [], skills: [], lost: [], memory: null });
  });
  test("the rows of a list get the work folder's, fixed; one that loses says which one counts", () => {
    const d = { own: { identity: "builder" }, text: { identity: "", own: null, rules: "" } };
    const rows = plusHas("agent", rowsOf("agent", [{ name: "tdd", from: "identity" }], d, "skills"), has.skills, has.lost, "skills");
    expect(rows.map((r) => [r.name, r.from, !!r.fixed, r.lost ?? ""])).toEqual([["tdd", "identity", false, ""], ["pasta", "work", true, ""], ["tdd", "work", true, "Not used: the one from its identity has the same name."]]);
    const off = plusHas("agent", [], has.servers, [], "servers");
    expect(off[0]!.lost).toBe("Not used: switched off in its work folder.");
  });
  test("a work-folder program that a service of its setup replaces says so (AGENT-1176)", () => {
    const h = hasOf({ servers: [{ name: "notes", from: "work" }], lost: [{ kind: "servers", name: "notes", from: "work", used: "agent", by: "connection" }] });
    expect(h.lost[0]!.by).toBe("connection");
    const rows = plusHas("agent", [], h.servers, h.lost, "servers");
    expect(rows[0]!.lost).toBe("Not used: the service notes of its setup is used in its place.");
  });
  test("the texts of the Instructions tab, in order; an editable part of this level keeps its draft", () => {
    const v = { ...hasOf({ texts: [{ part: "base-rules", from: "base", path: "/b", text: "every", size: 5 }, { part: "identity", from: "identity", path: "/i", text: "who", size: 3 }, { part: "rules", from: "agent", path: "/r", text: "", size: 0 }] }) };
    const d = { own: {}, text: { identity: "who", own: null, rules: "mine" } };
    expect(textsOf("agent", v.texts, d).map((t) => [t.part, t.edit])).toEqual([["base-rules", null], ["identity", null], ["rules", "rules"]]);
    expect(textsOf("agent", v.texts, { ...d, text: { ...d.text, own: "my version" } }).map((t) => [t.part, t.edit])).toEqual([["base-rules", null], ["own", "own"], ["rules", "rules"]]);
    expect(textsOf("identity", [{ part: "base-rules", from: "base", path: "/b", text: "x", size: 1 }, { part: "identity", from: "identity", path: "/i", text: "", size: 0 }, { part: "identity-rules", from: "identity", path: "/ir", text: "", size: 0 }], d).map((t) => t.edit)).toEqual([null, "identity", "rules"]);
    expect(textsOf("base", [{ part: "base-rules", from: "base", path: "/b", text: "x", size: 1 }], d).map((t) => t.edit)).toEqual(["rules"]);
  });
  test("Connections: what it has first, then the ideas; with nothing at all the ideas come first", () => {
    expect(connOrder({ effective: effectiveOf({}), has: hasOf({}) })).toEqual(["ideas", "services", "browser", "programs"]);
    expect(connOrder({ effective: effectiveOf({}), has: hasOf({ servers: [{ name: "notes", from: "work" }] }) })).toEqual(["programs", "ideas", "services", "browser"]);
    expect(connOrder({ effective: effectiveOf({ connections: [{ name: "mobbin", grant: "read" }] }), has: hasOf({}) }, true)).toEqual(["services", "browser", "programs"]);
  });
  test("memory in plain words", () => {
    expect(memoryWord({ kind: "project", path: "/p", from: "base", file: false }, "agent")).toBe("The project's memory, from every agent.");
    expect(memoryWord({ kind: "folder", path: "/m", from: "identity", file: true }, "agent")).toBe("A folder its identity names.");
    expect(memoryWord({ kind: "own", path: "/o", from: "agent", file: false }, "agent")).toBe("Its own memory folder.");
  });
});
