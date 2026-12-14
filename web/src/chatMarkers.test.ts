import { describe, expect, test } from "bun:test";
import { mdParse } from "./md";
import { checkFileChips, codespanKind, hlLine, parseCallout, parseFence } from "./chatMarkers";

describe("chips and coloured text", () => {
  test(":tone[text] becomes a chip, escaped, max 40", () => {
    expect(mdParse(":ok[ui-check 2 pass]")).toContain('<span class="cx-chip cx-ok"><b>ui-check 2 pass</b></span>');
    expect(mdParse(":bad[<i>x</i>]")).toContain("&lt;i&gt;x&lt;/i&gt;");
    const long = ":warn[" + "a".repeat(41) + "]";
    expect(mdParse(long)).not.toContain("cx-chip");
    expect(mdParse(":nope[x]")).not.toContain("cx-chip");
  });
  test("a value colours its plus and minus words, a tag is a tag, a key chip is one cap per key", () => {
    const html = mdParse(":val[+3 −1] :tag[P1] :key[⌘ K]");
    expect(html).toContain('class="cx-u">+3<');
    expect(html).toContain('class="cx-d">−1<');
    expect(html).toContain("cx-tag");
    expect(html.match(/cx-kbd/g)).toHaveLength(2);
    expect(mdParse(":skip[Skipped] :mark[<look>]")).toContain('<span class="cx-hl look">&lt;look&gt;</span>');
  });
  test("==text== inline is coloured, alone on a line it is the key line", () => {
    expect(mdParse("so ==the rail== here")).toContain('<span class="cx-hl">the rail</span>');
    const k = mdParse("==One thing needs you.==");
    expect(k).toBe('<p class="cx-key">One thing needs you.</p>\n');
    expect(mdParse("a == b and c == d")).not.toContain("cx-hl");
  });
});

describe("reference chips", () => {
  test("message, step, job, PR and sha chips", () => {
    const h = mdParse("answers #8931, closes step 1.2 of job 14 and PR #12 on `839475a`.");
    for (const t of ["#8931", "step 1.2", "job 14", "PR #12", "839475a"]) expect(h).toContain(`<b>${t}</b>`);
    expect(h.match(/cx-ref/g)?.length).toBe(5);
  });
  test("a pull request's own page is its chip, naming the repository", () => {
    for (const text of ["https://github.com/o/r/pull/12", "[PR #12](https://github.com/o/r/pull/12)"]) {
      const h = mdParse(`see ${text} now`);
      expect(h).toContain('<a class="cx-chip cx-ref" href="https://github.com/o/r/pull/12" target="_blank" rel="noopener noreferrer" data-ref="pr" data-id="12" data-repo="o/r" data-fetch="pr">');
      expect(h).toContain("<b>o/r#12</b>");
      expect(h.match(/cx-ref/g)?.length).toBe(1);
    }
    // a file or comment inside a pull request is its chip too; code stays code
    for (const text of ["https://github.com/o/r/pull/12/files", "https://github.com/o/r/pull/12#issuecomment-1"]) expect(mdParse(text)).toContain('data-ref="pr" data-id="12" data-repo="o/r"');
    expect(mdParse("`https://github.com/o/r/pull/12`")).not.toContain("data-repo");
  });
  // AGENT-1076: "PR #12" and its link beside it drew two chips, a bare "PR #12" one (no repository: a chat reference) and the
  // pull request's own. The link has the repository, so it is the one chip. Every other bare "PR #n" stays a reference chip.
  test("a bare PR number right before its own link is that link's chip, not a second chip", () => {
    const pr = "https://github.com/o/r/pull/12";
    for (const text of [`PR #12 ${pr}`, `PR #12: ${pr}`, `PR #12 — ${pr}`, `**PR #12** ${pr}`, `- PR #12 - ${pr} (merged)`, `PR #12 [fix it](${pr})`, `PR #12\n${pr}`]) {
      const h = mdParse(text);
      expect(h.match(/cx-ref/g)?.length).toBe(1);
      expect(h).toContain("<b>o/r#12</b>");
      expect(h).not.toContain("<b>PR #12</b>");
    }
    expect(mdParse(`PR #12: ${pr}`)).toMatch(/^<p><a class="cx-chip cx-ref"/); // no ": " left in front of the chip
    expect(mdParse(`Merged PR #12 ${pr} today`)).toMatch(/^<p>Merged <a [^>]*>.*<\/a> today<\/p>/s);
    // a different number, another kind of link, or words between them: the bare chip stays
    for (const text of [`PR #13 ${pr}`, `PR #12 was merged, see ${pr}`, `PR #12 https://github.com/o/r/issues/12`, `PR #12 https://example.com/pull/12`]) expect(mdParse(text)).toContain("<b>PR #1");
    expect(mdParse("closes PR #12 and #12")).toContain("<b>PR #12</b>");
  });
  test("a backticked branch is a branch chip; a path with a file ending stays a file", () => {
    for (const b of ["main", "feat/desktop-updater", "fix/map-chips-logos", "agentnet/mcl"]) expect(codespanKind(b)).toBe("branch");
    expect(codespanKind("fix/a.ts")).toBe("file");
    expect(codespanKind("web/src/next")).toBe("file");
    expect(mdParse("on `feat/x`")).toContain('data-ref="branch" data-id="feat/x"');
  });
  test("too long or glued ids stay plain", () => {
    const h = mdParse("not #99999999 and abc#12 and https://x.dev/p#12");
    expect(h.match(/data-ref="\w+"/g)).toEqual(['data-ref="link"']); // the address alone: no message chip
  });
  test("backticks: path stays plain code until the file check, code stays code", () => {
    const h = mdParse("see `web/src/chatBlocks.ts:47`");
    expect(h).toContain('<code class="cx-pq" data-pq="web/src/chatBlocks.ts:47">web/src/chatBlocks.ts:47</code>');
    expect(h).not.toContain("data-path");
    expect(mdParse("a fence that fails `parseBlock()`")).toContain("<code>parseBlock()</code>");
    expect(codespanKind("e.g")).toBeNull();
    expect(codespanKind("deadbeef")).toBeNull();
    expect(codespanKind("README.md")).toBe("file");
  });
});

describe("callouts", () => {
  test("[!OK] makes a card with title and body", () => {
    const h = mdParse("> [!OK] Build passed\n> Typecheck and build are clean.");
    expect(h).toContain('class="cx-callout cx-ok"');
    expect(h).toContain('<b class="cx-ctitle">Build passed</b>');
    expect(h).toContain("Typecheck and build are clean.");
    expect(mdParse("> [!NOTE]\n> t\n> body")).toContain("cx-note");
  });
  test("a plain quote stays a quote", () => { expect(mdParse("> hi")).toContain("<blockquote>"); expect(parseCallout("hi")).toBeNull(); });
});

describe("code block", () => {
  test("title=path:line gives header and numbers; no title gives none", () => {
    expect(parseFence("ts title=web/src/a.ts:30")).toEqual({ lang: "ts", file: "web/src/a.ts", start: 30 });
    const h = mdParse("```ts title=web/src/a.ts:30\nconst a = 1;\nreturn a;\n```");
    expect(h).toContain('data-n="30"');
    expect(h).toContain('data-n="31"');
    expect(h).toContain('data-path="web/src/a.ts"');
    expect(mdParse("```sh\nls\n```")).not.toContain("data-n");
  });
  test("diff lines are washed, code is escaped, tokens coloured", () => {
    const d = mdParse("```diff\n- a\n+ b <i>\n```");
    expect(d).toContain("cx-del");
    expect(d).toContain("cx-add");
    expect(d).toContain("&lt;i&gt;");
    expect(hlLine('const s = "x"; // hi', "ts")).toBe('<span class="cx-k">const</span> s = <span class="cx-s">&quot;x&quot;</span>; <span class="cx-c">// hi</span>');
  });
  test("more than eight lines is cut with a show-all button", () => {
    const h = mdParse("```ts\n" + Array.from({ length: 11 }, (_, i) => "a" + i).join("\n") + "\n```");
    expect(h).toContain("md-code cut");
    expect(h).toContain("Show all 11 lines");
    expect(mdParse("```ts\na\n```")).not.toContain("md-more");
  });
});

describe("plain text is unchanged", () => {
  test("no markers, same output as before", () => {
    expect(mdParse("Hello **world**, a [mail](mailto:a@example.com).\n\n- a\n- b")).toBe(
      '<p>Hello <strong>world</strong>, a <a href="mailto:a@example.com" target="_blank" rel="noopener noreferrer">mail</a>.</p>\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n');
  });
});

describe("file check, picture paths", () => {
  // A tiny stand-in for the two DOM calls checkFileChips makes.
  const fakeRoot = (paths: string[]) => {
    const els = paths.map((p) => ({ dataset: { pq: p } as Record<string, string>, isConnected: true, outerHTML: `<code>${p}</code>` }));
    return { els, root: { querySelectorAll: () => els.filter((e) => !("pc" in e.dataset)) } as unknown as ParentNode };
  };
  test("only a path the service has becomes a chip; one probe per agent and path", async () => {
    const asked: string[] = [];
    const exists = async (p: string) => { asked.push(p); return p === "web/src/md.ts" ? "/repo/web/src/md.ts" : null; };
    const a = fakeRoot(["web/src/md.ts", "web/src/nope.ts"]);
    checkFileChips(a.root, "t1", exists);
    await new Promise((r) => setTimeout(r, 0));
    expect(a.els[0]!.outerHTML).toContain('data-path="web/src/md.ts"');
    expect(a.els[0]!.outerHTML).toContain('title="/repo/web/src/md.ts"'); // hover shows the file it matched
    expect(a.els[1]!.outerHTML).toBe("<code>web/src/nope.ts</code>");
    const b = fakeRoot(["web/src/md.ts:12-20"]);
    checkFileChips(b.root, "t1", exists);
    expect(b.els[0]!.outerHTML).toContain('data-path="web/src/md.ts:12-20"'); // line range kept on the chip; file known: swapped at once, no second request
    expect(asked).toEqual(["web/src/md.ts", "web/src/nope.ts"]);
  });
  test("a failed probe leaves the code", async () => {
    const a = fakeRoot(["x/y.ts"]);
    checkFileChips(a.root, "t2", () => Promise.reject(new Error("down")));
    await new Promise((r) => setTimeout(r, 0));
    expect(a.els[0]!.outerHTML).toBe("<code>x/y.ts</code>");
  });
  test("a local picture in a sentence is a checked path; a web picture stays a link", () => {
    expect(mdParse("see ![The chat](docs/shot.png) here")).toContain('data-pq="docs/shot.png"');
    expect(mdParse("see ![x](https://e.com/a.png)")).toContain('<a class="cx-chip cx-ref" href="https://e.com/a.png"');
  });
  test("bold words opening a paragraph are marked as the lead; bold later is plain", () => {
    expect(mdParse("**Build passed** Typecheck is clean.")).toBe('<p><strong class="cx-lead">Build passed</strong> Typecheck is clean.</p>\n');
    expect(mdParse("The **build** passed")).toBe("<p>The <strong>build</strong> passed</p>\n");
  });
  test("inline code holding a tag is visible text and the text after it stays", () => {
    const a = mdParse("a `<style>` b");
    expect(a).toContain("<code>&lt;style&gt;</code>");
    expect(a).toContain(" b");
    expect(a).not.toContain("<style>");
    expect(mdParse("`<b>` after")).toBe("<p><code>&lt;b&gt;</code> after</p>\n");
  });
});
