import { describe, expect, test } from "bun:test";
import { mdParse } from "./md";
import { mentionAt, mentionStart, setMentionNames } from "./agentMention";

const NAMES = ["root", "designer-macmeng", "builder-2", "builder-agentchip", "verifier-x9"];
const ag = (n: string) => `<span class="cx-agm" data-ag="${n}">${n}</span>`;
const md = (s: string) => mdParse(s, NAMES);
const count = (h: string) => (h.match(/class="cx-agm"/g) ?? []).length;

describe("agent mentions", () => {
  test("@name of a known agent becomes a placeholder, the rest stays text", () => {
    const h = md("@designer-macmeng (Fable) is studying the app; @root said go.");
    expect(h).toContain(ag("designer-macmeng") + " (Fable)");
    expect(h).toContain(ag("root") + " said");
    expect(count(h)).toBe(2);
  });
  test("a name without @ is a plain word, never a chip (owner report: root, ios and designer lit up on their own)", () => {
    for (const s of ["root said go", "the `ios` lead and designer-macmeng", "Ask root.", "**root** will go", "- builder-2 done", "## root"]) expect(count(md(s))).toBe(0);
  });
  test("names with dashes and digits match exactly, the longest name wins", () => {
    expect(md("ask @builder-2 and @verifier-x9")).toContain(ag("builder-2") + " and " + ag("verifier-x9"));
    expect(md("@builder-agentchip is here")).toContain(ag("builder-agentchip"));
    expect(count(md("@builder-3 and @builder-22 and @builder and @nobody"))).toBe(0);
  });
  test("only whole tokens: no match inside words, paths, packages, files or addresses", () => {
    for (const s of ["@rooted", "is_@root", "x@root", "mail me@root.com", "me@root", "@root/node", "@root.ts", "@root@host", "src/@root", "@@root", "see @root-cause"]) expect(count(md(s))).toBe(0);
  });
  test("punctuation after a mention and opening punctuation before it", () => {
    const h = md("Ask @root. Then (@designer-macmeng), \"@root\", @root's plan, @root: yes, @root!");
    expect(count(h)).toBe(6);
    expect(h).toContain("(" + ag("designer-macmeng") + "),");
    expect(h).toContain(ag("root") + "&#39;s plan");
  });
  test("case must match", () => {
    expect(count(md("@Root and @ROOT"))).toBe(0);
  });
  test("code spans and fenced code stay code", () => {
    const h = md("run `@root` and `@designer-macmeng --x`\n\n```\n@root here\n```");
    expect(count(h)).toBe(0);
    expect(h).toContain("<code>@root</code>");
  });
  test("link text and URLs stay as they are", () => {
    const h = md("[@root chat](https://example.com/@root) and https://example.com/@designer-macmeng");
    expect(count(h)).toBe(0);
    expect(h).toContain(">@root chat</b></a>"); // the link is one chip with these words
  });
  test("mentions inside emphasis, lists, headings and after a bold lead", () => {
    expect(count(md("**@root** and *@designer-macmeng*"))).toBe(2);
    expect(count(md("- @root\n- @builder-2 done"))).toBe(2);
    expect(count(md("**Note:** @root will go"))).toBe(1);
    expect(count(md("## @root"))).toBe(1);
  });
  test("no names given: no mentions (other callers of renderMd)", () => {
    expect(count(mdParse("@root said hi"))).toBe(0);
  });
  test("start skips index 0 (unseen left neighbour); the tokenizer takes a lead character", () => {
    setMentionNames(NAMES);
    expect(mentionStart("@root x")).toBeUndefined();
    expect(mentionStart("a @root")).toBe(2);
    expect(mentionStart("_@root and @root")).toBe(11);
    expect(mentionAt(" @root x")).toEqual({ raw: " @root", lead: " ", name: "root" });
    expect(mentionAt("_@root")).toBeNull();
    expect(mentionAt("`@root`")).toBeNull();
  });
  test("names that are not plain tokens are ignored", () => {
    expect(count(mdParse("@a.b x", ["a.b", "<x>", ""]))).toBe(0);
  });
});
