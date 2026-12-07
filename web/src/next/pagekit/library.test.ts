import { describe, expect, test } from "bun:test";
import { chatText, cleanValue, counts, sourceChips, useValues, fill, filterItems, itemsOf, marks, openFields, parts, preview, tokens, type LibraryData } from "./library";

const prompt = (id: number, name: string, text: string, category = "", used_at: number | null = null) => ({ id, name, handle: name.toLowerCase().replace(/ /g, "-"), category, text, created: 1, edited: 1, uses: 0, used_at, fields: [], last_uses: [] });
const skill = (name: string, description: string, source: "mine" | "plugin" | "project" = "mine") => ({ name, description, source, plugin: source === "plugin" ? "p" : source === "project" ? "agentnet-web" : null, path: "~/x/" + name, files: ["SKILL.md"] });
const d: LibraryData = {
  prompts: [prompt(1, "Review a pull request", "Review {pr} with a focus on {focus=security}.", "Review"), prompt(2, "Write release notes", "Notes for {version}")],
  skills: [skill("requesting-code-review", "Use when completing tasks, to review work"), skill("tdd", "Test-driven development"), skill("code-review", "Review the current diff", "plugin")],
};
const all = itemsOf(d);
const names = (f: Parameters<typeof filterItems>[1]) => filterItems(all, f).map((i) => i.name);

describe("library list", () => {
  test("no query: prompts first, then skills, by name", () => {
    expect(names({ q: "", kind: "all", source: "all" })).toEqual(["Review a pull request", "Write release notes", "code-review", "requesting-code-review", "tdd"]);
  });
  test("search reads names, descriptions and prompt text; name hits first", () => {
    expect(names({ q: "review", kind: "all", source: "all" })).toEqual(["Review a pull request", "code-review", "requesting-code-review"]);
    expect(names({ q: "diff", kind: "all", source: "all" })).toEqual(["code-review"]);
    expect(names({ q: "security", kind: "all", source: "all" })).toEqual(["Review a pull request"]);
    expect(names({ q: "nothing", kind: "all", source: "all" })).toEqual([]);
  });
  test("kind and source narrow the list; the counts equal the rows", () => {
    const f = { q: "review", kind: "all", source: "all" } as const;
    expect(counts(all, f)).toEqual({ kind: { all: 3, prompt: 1, skill: 2 }, source: { all: 3, mine: 2, plugin: 1 } });
    expect(names({ ...f, kind: "skill", source: "plugin" })).toEqual(["code-review"]);
    const c = counts(all, { q: "", kind: "skill", source: "all" });
    expect(c.source).toEqual({ all: 3, mine: 2, plugin: 1 });
    expect(filterItems(all, { q: "", kind: "skill", source: "all" })).toHaveLength(c.source.all);
  });
  test("a recent prompt wins a tie", () => {
    const l = itemsOf({ skills: [], prompts: [prompt(1, "Alpha x", "t", "", 5), prompt(2, "Alpha y", "t", "", 9)] });
    expect(filterItems(l, { q: "alpha", kind: "all", source: "all" }).map((i) => i.name)).toEqual(["Alpha y", "Alpha x"]);
  });
  test("marks cut the text at each match, ignoring case", () => {
    expect(marks("Review the review", "REVIEW")).toEqual([{ t: "Review", hit: true }, { t: " the ", hit: false }, { t: "review", hit: true }]);
    expect(marks("abc", "")).toEqual([{ t: "abc", hit: false }]);
  });
});

describe("blanks", () => {
  const t = "Review {pr} on {focus=security}. Again {pr}.";
  test("parts", () => { expect(parts(t).filter((p) => "field" in p).map((p) => (p as { field: string }).field)).toEqual(["pr", "focus", "pr"]); });
  test("fill: value, else default, else the open blank", () => {
    expect(fill(t, { pr: "412" })).toBe("Review 412 on security. Again 412.");
    expect(fill(t, {})).toBe("Review {pr} on security. Again {pr}.");
    expect(openFields(t, {}).map((f) => f.field)).toEqual(["pr", "pr"]);
    expect(openFields(t, { pr: "1" })).toEqual([]);
  });
  test("preview marks values and open blanks", () => {
    expect(preview("A {x} {y=2}", { x: "1" }).map((p) => p.kind)).toEqual(["text", "val", "text", "val"]);
    expect(preview("A {x}", {}).at(-1)).toEqual({ t: "{x}", kind: "open", field: "x" });
  });
  test("a filled value carries its field name, for the chip with the small name", () => {
    expect(preview("Review {pr} on {focus=security}", { pr: "412" }).filter((p) => p.kind === "val").map((p) => [p.t, p.field])).toEqual([["412", "pr"], ["security", "focus"]]);
    expect(preview("A {x}", {}).at(-1)!.field).toBe("x");
  });
  test("what a chat gets", () => {
    expect(chatText(all.find((i) => i.name === "tdd")!)).toBe("$tdd");
    expect(chatText(all[0]!)).toBe("Review {pr} with a focus on security.");
    expect(tokens("12345678")).toBe(2);
  });
});

describe("sources and uses", () => {
  const withProj = itemsOf({ ...d, skills: [...d.skills, skill("design-board", "Check a board", "project")] });
  test("a project folder is its own source chip and filter; the counts equal the rows", () => {
    expect(sourceChips(withProj).map((c) => c.key)).toEqual(["all", "mine", "project:agentnet-web", "plugin"]);
    expect(sourceChips(withProj).find((c) => c.key === "project:agentnet-web")!.label).toBe("agentnet-web");
    const f = { q: "", kind: "all", source: "project:agentnet-web" } as const;
    expect(filterItems(withProj, f).map((i) => i.name)).toEqual(["design-board"]);
    expect(counts(withProj, { ...f, source: "all" }).source["project:agentnet-web"]).toBe(1);
  });
  test("no project source: no project chip", () => { expect(sourceChips(all).map((c) => c.key)).toEqual(["all", "mine", "plugin"]); });
  test("a use fills the fields with its values; a field it lacks stays empty", () => {
    const fields = [{ name: "pr", def: null, kind: "text", options: [], help: "" }, { name: "focus", def: null, kind: "choice", options: ["tests"], help: "" }] as const;
    expect(useValues({ who: "root", at: 1, values: { pr: "409", gone: "x" } }, fields)).toEqual({ pr: "409" });
  });
  test("a number field takes digits only; a choice keeps what was typed", () => {
    expect(cleanValue("number", "2a0b")).toBe("20");
    expect(cleanValue("number", "-1.5")).toBe("-1.5");
    expect(cleanValue("choice", "my own")).toBe("my own");
  });
});
