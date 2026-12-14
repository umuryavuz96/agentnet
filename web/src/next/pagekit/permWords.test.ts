// The Permissions tab in plain words (G956 finding 5): what the settings file holds, written so a new user reads it.
import { expect, test } from "bun:test";
import { askWord, foldOf, picksFor, ruleWord, summaryOf } from "./permWords";

test("a rule reads as what the agent may do", () => {
  expect(ruleWord("Read")).toBe("read files");
  expect(ruleWord("Bash(git status:*)")).toBe("run git status");
  expect(ruleWord("Bash(npm test)")).toBe("run npm test");
  expect(ruleWord("Read(~/projects/**)")).toBe("read ~/projects/**");
  expect(ruleWord("Edit(./src/**)")).toBe("change ./src/**");
  expect(ruleWord("WebFetch(domain:example.com)")).toBe("open pages on example.com");
  expect(ruleWord("mcp__cronitor__list_cronjobs")).toBe("use cronitor: list_cronjobs");
  expect(ruleWord("mcp__playwright")).toBe("use every tool of playwright");
  expect(ruleWord("TaskStop")).toBe("use TaskStop");
});

test("a long list reads as a few phrases with counts, never cut", () => {
  const s = summaryOf(["Read", "Edit", "Glob", "Grep", "Bash(git:*)", "Bash(npm:*)", "Bash(ls:*)", "Bash(cat:*)", "Bash(rm:*)", "mcp__cronitor__a", "mcp__cronitor__b", "mcp__playwright", "TaskStop", "Skill"]);
  expect(s).toEqual([
    "read files", "change files", "search files", "use skills",
    "run 5 commands: git, npm, ls, cat and 1 more",
    "use the tools of cronitor and playwright",
    "1 more tool: TaskStop",
  ]);
  expect(summaryOf([])).toEqual([]);
});

test("path rules group by what they let it do, with a count, so a long list of folders stays short", () => {
  const paths = ["~/.env", "~/scripts/**", "~/notes/**", "/opt/etc/**", "/srv/a/**", "/srv/b/**"];
  const s = summaryOf([...paths.flatMap((x) => [`Read(/${x})`, `Edit(/${x})`]), "Read(~/one/**)"]);
  expect(s).toEqual(["read 7 paths: /~/.env, /~/scripts/**, /~/notes/** and 4 more", "change 6 paths: /~/.env, /~/scripts/**, /~/notes/** and 3 more"]);
  expect(summaryOf(["Edit(~/a/**)"])).toEqual(["change ~/a/**"]);
});

test("what it asks for follows the mode, in the words the mode picker uses", () => {
  expect(askWord("default")).toBe("Anything else: a tool or command not in the list above.");
  expect(askWord(null)).toBe("Anything else: a tool or command not in the list above.");
  expect(askWord("acceptEdits")).toBe("Other tools and commands. It changes files without asking.");
  expect(askWord("bypassPermissions")).toBe("Nothing. Every command runs at once.");
  expect(askWord("plan")).toBe("Nothing: it reads and plans only, and changes nothing.");
});

test("rules a lower level gives fold under one count; the level's own stay open", () => {
  const rows = [{ name: "Read", from: "base" as const }, { name: "Bash(git:*)", from: "base" as const }, { name: "Bash(make:*)", from: "agent" as const }];
  const f = foldOf(rows, "agent");
  expect(f.open.map((r) => r.name)).toEqual(["Bash(make:*)"]);
  expect(f.given.map((r) => r.name)).toEqual(["Read", "Bash(git:*)"]);
  expect(f.label).toBe("2 rules from every agent");
  expect(foldOf([{ name: "Read", from: "base" as const }, { name: "Grep", from: "identity" as const }], "agent").label).toBe("2 rules from every agent and its identity");
});

test("the examples to pick write plain patterns; one already there is not offered again", () => {
  const p = picksFor("allow", []);
  expect(p.map((x) => x.label)).toEqual(["Read git", "Run tests", "Read a folder"]);
  expect(p[0]!.rules).toEqual(["Bash(git status:*)", "Bash(git log:*)", "Bash(git diff:*)"]);
  expect(p[2]!.fill).toBeTruthy();
  expect(picksFor("allow", ["Bash(git status:*)", "Bash(git log:*)", "Bash(git diff:*)"]).map((x) => x.label)).toEqual(["Run tests", "Read a folder"]);
  expect(picksFor("deny", []).every((x) => x.rules.every((r) => /^\w+\(.+\)$/.test(r)))).toBe(true);
});
