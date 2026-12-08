// `:ticket[<tracker> <KEY> <address?>]`: the agent says that a word is a ticket and which tracker holds it.
import { afterAll, describe, expect, test } from "bun:test";
import { setSiteHosts } from "../../plugin/hooks/providers";
import { turns, type Row } from "./chatFeed";
import { setSiteKeys } from "./chatLinks";
import { keysOf, mdParse } from "./md";

const JIRA = "https://example.atlassian.net/browse/ABC-123";
const PLANE = "https://plane.example.com/acme/browse/DEMO-7";
const refs = (html: string) => [...html.matchAll(/data-ref="ticket" data-id="([^"]+)"/g)].map((m) => m[1]);

describe("the ticket marker", () => {
  // the sites are page-wide: forget them, or other test files see these projects as known
  afterAll(() => { setSiteKeys({}); setSiteHosts([]); });

  test("a plane and a jira marker in one line are two ticket chips", () => {
    setSiteHosts([{ provider: "plane", host: "plane.example.com" }]);
    const html = mdParse(`Done: :ticket[plane DEMO-7 ${PLANE}] and :ticket[jira ABC-123 ${JIRA}].`);
    expect(refs(html)).toEqual(["DEMO-7", "ABC-123"]);
    expect(html).toContain(`href="${PLANE}"`);
    expect(html).toContain(`href="${JIRA}"`);
    expect(html).not.toContain(":ticket");
    setSiteHosts([]);
  });

  test("a project the service named gives the address", () => {
    setSiteHosts([{ provider: "plane", host: "plane.example.com" }]);
    setSiteKeys({ DEMO: "https://plane.example.com/acme/browse/" });
    expect(mdParse(":ticket[plane DEMO-7]")).toContain(`href="${PLANE}"`);
    // the project's address belongs to another tracker: no link
    expect(mdParse(":ticket[jira DEMO-7]")).not.toContain("href");
    setSiteKeys({});
    setSiteHosts([]);
  });

  test("no address: a chip with the logo and the key, and no link", () => {
    const html = mdParse("see :ticket[plane DEMO-7] now");
    expect(html).toContain('<span class="cx-chip cx-ref" title="Plane ticket: no address known">');
    expect(html).toContain('data-logo="plane"');
    expect(html).toContain("<b>DEMO-7</b>");
    expect(html).not.toContain("href");
  });

  test("what is no ticket stays as typed", () => {
    for (const marker of [
      ":ticket[github ABC-1]", // a provider that holds no tickets
      ":ticket[nope ABC-1]",
      ":ticket[jira abc]",
      `:ticket[jira ABC-124 ${JIRA}]`, // the address names another key
      `:ticket[linear ABC-123 ${JIRA}]`, // the address is another tracker's
    ]) {
      const html = mdParse(marker);
      expect({ marker, html: html.trim() }).toEqual({ marker, html: `<p>${marker}</p>` });
    }
  });

  test("a jira address in a marker teaches a later bare marker and a bare key", () => {
    const keys = keysOf(`:ticket[jira ABC-123 ${JIRA}]`);
    expect(keys).toEqual({ ABC: "https://example.atlassian.net/browse/" });
    for (const text of [":ticket[jira ABC-9]", "see ABC-9"]) expect(mdParse(text, [], keys)).toContain('href="https://example.atlassian.net/browse/ABC-9"');
    expect(mdParse(`:ticket[jira ABC-123 ${JIRA}], then :ticket[jira ABC-9]`)).toContain('href="https://example.atlassian.net/browse/ABC-9"');
  });

  test("a marker in code stays code", () => {
    for (const text of ["`:ticket[plane DEMO-7]`", "```\n:ticket[plane DEMO-7]\n```"]) {
      const html = mdParse(text);
      expect(html).toContain(":ticket[plane DEMO-7]");
      expect(html).not.toContain("cx-ref");
    }
  });

  test("link words and the turn outline read the marker as its key", () => {
    expect(mdParse("[about :ticket[plane DEMO-7]](https://example.com/x)")).toContain("about DEMO-7");
    const rows = [{ type: "owner", key: "o", at: 1, text: "go" }, { type: "assistant", key: "a", at: 2, text: `Closed :ticket[jira ABC-123 ${JIRA}] today` }] as unknown as Row[];
    expect(turns(rows)[0]!.reply).toBe("Closed ABC-123 today");
  });
});

describe("a loosely written key", () => {
  const bare = (key: string) => mdParse(`:ticket[jira ${key}]`).replace(/^<p>|<\/p>\n$/g, "");

  test("in brackets, in parens or bare, with no known site, it is the marker's chip; the brackets stay text", () => {
    expect(mdParse("[FAM-5726] Use Explore (ICM-3889) and AND-387")).toBe(`<p>[${bare("FAM-5726")}] Use Explore (${bare("ICM-3889")}) and ${bare("AND-387")}</p>\n`);
    expect(mdParse("| t |\n|---|\n| fix (ICM-3889) |")).toContain(`(${bare("ICM-3889")})`);
  });

  test("a standard's name with a number stays text", () => {
    for (const word of ["UTF-8", "UTF-16", "GPT-4", "ISO-8601", "SHA-256", "RFC-9110", "ES-2015", "COVID-19"])
      expect(mdParse(`use (${word}) here`)).toBe(`<p>use (${word}) here</p>\n`);
  });

  test("code, a link's words and a one-digit number stay as they are", () => {
    const html = mdParse("`FAM-5726` [see FAM-5726](https://example.com) XYZ-3");
    expect(html).not.toContain("no address known");
  });
});
