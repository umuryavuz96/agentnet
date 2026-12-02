import { describe, expect, test } from "bun:test";
import { mdCell, mdParse, renderMd } from "./md";

describe("mdParse", () => {
  test("renders the elements agents write", () => {
    const h = mdParse("# Title\n\n**bold** and *italic* and `code`\n\n- one\n- two\n\n1. first\n\n> quote\n\n---");
    for (const tag of ["<h1>", "bold</strong>", "<em>italic</em>", "<code>code</code>", "<ul>", "<ol>", "<blockquote>", "<hr>"]) expect(h).toContain(tag);
  });
  test("a single newline is a line break", () => { expect(mdParse("a\nb")).toContain("<br>"); });
  test("raw HTML from an agent is escaped, block and inline", () => {
    const h = mdParse('<script>alert(1)</script>\n\ntext <img src=x onerror="alert(1)"> <b>x</b>');
    expect(h).not.toContain("<script");
    expect(h).not.toContain("<img");
    expect(h).not.toContain("<b>");
    expect(h).toContain("&lt;script&gt;");
  });
  test("links open in a new tab with noopener; unsafe schemes lose the link", () => {
    expect(mdParse("[a](https://example.com)")).toContain('<a class="cx-chip cx-ref" href="https://example.com" target="_blank" rel="noopener noreferrer"');
    const bad = mdParse("[x](javascript:alert(1)) [y](data:text/html,hi) [z](/local)");
    expect(bad).not.toContain("<a ");
    expect(bad).not.toContain("javascript:");
  });
  test("an image becomes a link, never a request", () => {
    const h = mdParse("![shot](https://example.com/a.png)");
    expect(h).not.toContain("<img");
    expect(h).toContain('href="https://example.com/a.png"');
  });
  test("fenced code is escaped and gets a copy button", () => {
    const h = mdParse("```ts\nconst a = '<b>';\n```");
    expect(h).toContain('<div class="md-code">');
    expect(h).toContain('class="md-copy"');
    expect(h).toContain("<span>Copy</span>");
    expect(h).toContain("&lt;b&gt;");
    expect(h).toContain('<span class="cx-lang">ts</span>');
  });
  test("a code language cannot carry markup", () => { expect(mdParse('```"><i>\nx\n```')).not.toContain("<i>"); });
  test("a table sits in its own scroll box", () => {
    const h = mdParse("| a | b |\n|---|:-:|\n| 1 | 2 |");
    expect(h).toContain('<div class="md-table"><table>');
    expect(h).toContain("</table>\n</div>");
  });
  test("a <br> in a table cell is a line break, in any case and form", () => {
    const h = mdParse("| a | b |\n|---|---|\n| one<br>two<BR/>three<br />four | x |");
    expect(h).toContain("one<br>two<br>three<br>four");
    expect(h).not.toContain("&lt;br");
  });
  test("a <br> outside a table or in code stays text, other tags stay escaped", () => {
    expect(mdParse("a<br>b")).toContain("&lt;br&gt;");
    expect(mdParse("| a |\n|---|\n| x<b>y</b><img src=x onerror=1> |")).not.toMatch(/<b>|<img/);
  });
  test("lines that start with a bullet, dash or star are a list in the cell", () => {
    const h = mdParse("| a |\n|---|\n| Intro:<br>• first<br>- second<br>* third<br>after |");
    expect(h).toContain("Intro:<ul><li>first</li><li>second</li><li>third</li></ul>after");
  });
  test("a cell of only bullets is a list; a dash in a sentence is not", () => {
    expect(mdParse("| a |\n|---|\n| • x<br>• y |")).toContain("<ul><li>x</li><li>y</li></ul>");
    expect(mdParse("| a |\n|---|\n| a - b |")).not.toContain("<li>");
  });
  test("a table block cell gets the same breaks and list", () => {
    const h = mdCell("Intro<br>• one<br>• two");
    expect(h).toContain("Intro<ul><li>one</li><li>two</li></ul>");
  });
  test("checklists draw our own tick, no native input", () => {
    const h = mdParse("- [x] done\n- [ ] open");
    expect(h).not.toContain("<input");
    expect(h).toContain('class="md-cb on"');
    expect(h).toContain('aria-label="not done"');
  });
});

test("renderMd fails closed to escaped text without a DOM", () => {
  expect(renderMd("**b** <i>x</i>")).toBe("<p>**b** &lt;i&gt;x&lt;/i&gt;</p>");
});
