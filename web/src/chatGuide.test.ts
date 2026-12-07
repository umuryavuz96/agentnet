// The agent_chat_guide text against the chat's own parser and renderer, so the guide cannot drift from what the page draws.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chatGuide, CHAT_GUIDE_FILES } from "../../src/net/chatGuide";
import { BLOCK_TYPES, extractMarkers, splitBlocks, type Block } from "./chatBlocks";
import { mdParse } from "./md";
import { CHAT_BRIEF_MAX, CHAT_KINDS, blockIds, chatBrief, markerIds } from "../../src/core/chatKinds";

const guide = chatGuide();
/** Every `ui` and `ui-html` example in the guide, also those shown inside a ````markdown wrapper. */
const examples = [...guide.matchAll(/^```(ui|ui-html)\n([\s\S]*?)\n```$/gm)].map((m) => ({ lang: m[1]!, body: m[2]!, fence: m[0] }));
const blocks: Block[] = examples.flatMap((e) => splitBlocks(e.fence).flatMap((s) => (s.kind === "ui" ? s.blocks : [])));

describe("the chat guide", () => {
  test("every example renders as a component, not as raw JSON", () => {
    expect(examples.filter((e) => e.lang === "ui").length).toBeGreaterThanOrEqual(8);
    expect(examples.filter((e) => e.lang === "ui-html").length).toBeGreaterThanOrEqual(2);
    for (const e of examples) {
      const parts = splitBlocks(e.fence);
      expect({ fence: e.fence, kinds: parts.map((p) => p.kind) }).toEqual({ fence: e.fence, kinds: [e.lang === "ui" ? "ui" : "html"] });
    }
  });
  test("no field of an example is dropped or changed to a default by the parser", () => {
    for (const e of examples.filter((x) => x.lang === "ui")) {
      const raw = [JSON.parse(e.body)].flat() as Record<string, unknown>[];
      const parsed = splitBlocks(e.fence).flatMap((s) => (s.kind === "ui" ? s.blocks : []));
      expect(parsed).toHaveLength(raw.length);
      // plain strings in options and items become objects; every other value written must come out as written
      raw.forEach((r, i) => { for (const [k, v] of Object.entries(r)) if (k !== "options" && k !== "items" && k !== "tickets") expect((parsed[i] as unknown as Record<string, unknown>)[k]).toEqual(v); });
    }
  });
  test("every block type the web renderer accepts has a row and an example", () => {
    const src = readFileSync(join(import.meta.dir, "chatBlocks.ts"), "utf8");
    const body = src.slice(src.indexOf("export function parseBlock"), src.indexOf("export function parseFence"));
    const cases = [...body.matchAll(/case "([a-z-]+)":/g)].map((m) => m[1]!);
    expect(cases.sort()).toEqual([...BLOCK_TYPES].sort()); // a new case must join BLOCK_TYPES, and so this test
    for (const t of BLOCK_TYPES) {
      expect(guide).toContain(`| \`${t}\` |`);
      expect(blocks.some((b) => b.type === t) ? t : null).toBe(t);
    }
  });
  test("the text markers and link rules render as the guide says", () => {
    for (const [write, drawn] of [
      [":ok[4/4 pass]", "cx-ok"], [":val[+3 −1]", "cx-val"], [":tag[swift]", "cx-tag"], [":key[⌘ K]", "cx-kbd"], [":warn[slow]", "cx-warn"], [":bad[fails]", "cx-bad"], [":info[note]", "cx-info"], [":skip[Skipped]", "cx-skip"], [":mark[look here]", "cx-hl look"],
      ["so ==the build is clean== now", "cx-hl"], ["==One thing needs you.==", "cx-key"], ["> [!OK] Title\n> body", "cx-callout"],
      ["#8931, step 1.2, job 14, PR #12, `839475a`", "cx-ref"], ["`web/src/a.ts:47`", "cx-pq"], ["```ts title=web/src/a.ts:30\nx\n```", "cx-num"], ["```diff\n+a\n-b\n```", "cx-add"],
      ["https://github.com/o/r/pull/12", 'data-repo="o/r"'], ["[ABC-123](https://example.atlassian.net/browse/ABC-123)", 'href="https://example.atlassian.net/browse/ABC-123"'],
    ] as const) expect(mdParse(write)).toContain(drawn);
    for (const said of [":ok[", ":val[", ":tag[", ":key[", ":warn[", ":bad[", ":info[", ":skip[", ":mark[", "==One thing needs you.==", "[!OK]", "ts title=", "```diff", "https://github.com/<owner>/<repo>/pull/<n>", ":ticket[", "[ABC-123 Title](https://example.atlassian.net/browse/ABC-123)", "AskUserQuestion"]) expect(guide).toContain(said);
  });
  test("parts for people who work on the chat are left out, and the desktop bundle carries the files", () => {
    for (const t of ["guide:skip", "guide:end", "## Where it lives", "web/src/chatMarkers.ts", "/v1/panel/agents"]) expect(guide).not.toContain(t);
    for (const f of CHAT_GUIDE_FILES) {
      const text = readFileSync(join(import.meta.dir, "../..", f), "utf8");
      expect(text.split("<!-- guide:skip -->").length).toBe(text.split("<!-- guide:end -->").length);
      expect(readFileSync(join(import.meta.dir, "../../desktop/scripts/bundle-server.sh"), "utf8")).toContain(`"$STAGE/${f}"`);
    }
  });
  test("the registry and the renderer name the same kinds: block types and marker words", () => {
    const src = readFileSync(join(import.meta.dir, "chatBlocks.ts"), "utf8");
    const body = src.slice(src.indexOf("export function parseBlock"), src.indexOf("export function parseFence"));
    expect([...body.matchAll(/case "([a-z-]+)":/g)].map((x) => x[1]!).sort()).toEqual(blockIds().sort());
    const tones = /const TONES = "([^"]+)"/.exec(readFileSync(join(import.meta.dir, "chatMarkers.ts"), "utf8"))![1]!.split("|");
    // `:ticket` is drawn by md.ts, which knows the chat's ticket addresses
    tones.push("ticket");
    const marks = new Set([...markerIds(), ":warn", ":bad", ":info", ":skip"].map((x) => x.replace(/^:/, "")));
    expect(tones.sort()).toEqual([...new Set([...markerIds(), "warn", "bad", "info", "skip"])].sort());
    expect(marks.size).toBeGreaterThan(0);
  });
  test("every marker and text kind in the registry is drawn by the renderer", () => {
    for (const k of CHAT_KINDS.filter((x) => x.probe)) expect({ id: k.id, html: mdParse(k.probe!).includes(k.drawn!) }).toEqual({ id: k.id, html: true });
  });
  test("a picture or file path alone on a line becomes a file card", () => {
    expect(extractMarkers("![alt](/abs/a.png)")).toEqual([{ kind: "ui", blocks: [{ type: "file", path: "/abs/a.png", lines: undefined }] }]);
  });
  test("every registry kind is in the guide and in the one-line brief; the brief stays under its budget", () => {
    const brief = chatBrief();
    for (const k of CHAT_KINDS.filter((x) => !x.legacy)) expect(guide).toContain(k.syntax);
    // the old draft blocks are still read in old chats but no longer offered: agents open a Sidekick work (work_draft)
    for (const k of CHAT_KINDS) expect({ id: k.id, inBrief: brief.includes(k.syntax) }).toEqual({ id: k.id, inBrief: !k.legacy });
    expect(CHAT_KINDS.filter((k) => k.legacy).map((k) => k.id).sort()).toEqual(["draft", "review"]);
    expect(brief).toContain("work_draft"); expect(brief).toContain("the chat draws no drafts");
    expect(brief.length).toBeLessThanOrEqual(CHAT_BRIEF_MAX);
  });
});
