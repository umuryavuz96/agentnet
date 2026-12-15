// Chips filled from an agent's MCP: the card that rides on a feed item names the chip the first time it is drawn.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { keepsAttr, mdParse } from "./md";
import { linkCard, pageCard, withCard } from "./refLookup";
import { setSiteHosts } from "../../plugin/shared/providers";
import { setSiteKeys } from "./chatLinks";

// the page's request helper reads its own address when it is loaded
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { linkMetaOf, linkVersion, putLinks, wantLink } = await import("./linkStore");

const THREAD = "18c2f0a1b2c3d4e5", MAIL = `https://mail.google.com/mail/u/0/#inbox/${THREAD}`;
const draw = (text: string) => mdParse(text, [], undefined, { of: linkMetaOf, version: linkVersion.value });
const chip = (html: string) => {
  const part = (re: RegExp) => re.exec(html)?.[1] ?? "";
  return { name: part(/<b(?: class="cx-title")?>([^<]*)<\/b>/), title: part(/<span class="cx-lt">([^<]*)<\/span>/), status: part(/<span class="cx-st">([^<]*)<\/span>/), owner: part(/<span class="cx-own">([^<]*)<\/span>/) };
};

describe("cards on feed items", () => {
  test("a mail link shows its subject, state and sender on the first draw, with nothing asked", async () => {
    const v = linkVersion.value;
    putLinks([{ links: { [MAIL]: { title: "Quarterly <plan>", status: "Unread", owner: "sam@example.com" } } }, {}]);
    expect(linkVersion.value).toBe(v + 1);
    expect(chip(draw(`see ${MAIL}`))).toEqual({ name: "Quarterly &lt;plan&gt;", title: "", status: "Unread", owner: "sam@example.com" });
    // every address of the thread is the same item; the writer's words still win as the name
    expect(chip(draw(`[the mail](https://mail.google.com/mail/u/1/#all/${THREAD})`))).toMatchObject({ name: "the mail", status: "Unread" });
    const asked: string[] = [];
    await wantLink(MAIL, "pm-1", (async (p: string) => { asked.push(p); return {}; }) as never);
    expect(asked).toEqual([]);
    putLinks([{ links: { [MAIL]: { title: "Quarterly <plan>", status: "Unread", owner: "sam@example.com" } } }]);
    expect(linkVersion.value).toBe(v + 1); // nothing new: nothing redraws
  });
  test("a ticket, a design and a page take the card's title; a ticket keeps its key", () => {
    const jira = "https://example.atlassian.net/browse/ABC-5", figma = "https://www.figma.com/design/AbC123/Old-name", notion = "https://www.notion.so/Old-0123456789abcdef0123456789abcdef";
    putLinks([{ links: { [jira]: { title: "Fix it", status: "In Progress", owner: "Sam Doe" }, [figma]: { title: "New frame" }, [notion]: { title: "New page" } } }]);
    expect(chip(draw(jira))).toEqual({ name: "ABC-5", title: "Fix it", status: "In Progress", owner: "Sam Doe" });
    expect(chip(draw(figma)).name).toBe("New frame");
    expect(chip(draw(notion)).name).toBe("New page");
    for (const u of [jira, figma, notion]) expect(draw(u)).toContain('data-fetch="link"');
  });
  test("a pull request chip stays as before: its own read has more", () => {
    const pr = "https://github.com/o/r/pull/501";
    putLinks([{ links: { [pr]: { title: "From MCP", status: "Open" } } }]);
    expect(linkMetaOf(pr)).toBeUndefined();
    expect(draw(pr)).toContain('data-fetch="pr"');
  });
  test("a chip without a card asks the service, naming the chat's agent, and a later page preview does not undo a card", async () => {
    const link = "https://linear.app/acme/issue/ENG-9/x", asked: string[] = [];
    let t = 1_000, answer: object = { title: "Ship it", status: "Done", mcp: true, freshMs: 1_000 };
    const get = (async (p: string) => { asked.push(p); return answer; }) as never;
    await wantLink(link, "pm-1", get, () => t);
    expect(asked).toEqual([`v1/panel/link?url=${encodeURIComponent(link)}&agent=pm-1`]);
    expect(chip(draw(link))).toMatchObject({ title: "Ship it", status: "Done" });
    answer = { title: "Sign in", freshMs: 60_000 }; t += 2_000; await wantLink(link, "pm-1", get, () => t);
    expect([asked.length, linkMetaOf(link)?.title]).toEqual([2, "Ship it"]);
  });
  test("a page preview's title never names a ticket", () => {
    const jira = "https://example.atlassian.net/browse/ABC-6";
    expect(chip(mdParse(jira, [], undefined, { of: () => ({ title: "Log in" }), version: 1 }))).toMatchObject({ name: "ABC-6", title: "" });
  });
});

describe("a mail link", () => {
  test("wears the Gmail mark, with or without a card", () => {
    expect(draw(`see https://mail.google.com/mail/u/0/#inbox/${"a".repeat(16)}`)).toContain('data-logo="gmail"');
    expect(draw("see https://mail.google.com/mail/u/0/")).toContain('data-logo="gmail"');
  });
});

describe("the hover card", () => {
  test("one shape: title, state and owner from the card, over what the chat already knew", () => {
    expect(withCard(pageCard(MAIL, "the mail"), { title: "Quarterly plan", status: "Unread", owner: "sam@example.com", mcp: true }, MAIL))
      .toMatchObject({ title: "Quarterly plan", state: { tone: "info", text: "Unread" }, rows: [["From", "sam@example.com"]] });
    const jira = "https://example.atlassian.net/browse/ABC-5";
    const known = linkCard("ticket", "ABC-5", "", jira, undefined, { title: "Old", status: "To Do", assignee: "Kim", priority: "high", kind: "story" });
    expect(withCard(known, { title: "Fix it", status: "Done", owner: "Sam Doe", mcp: true }, jira))
      .toMatchObject({ head: "ABC-5", tag: "Story", title: "Fix it", state: { tone: "ok", text: "Done" }, rows: [["Priority", "High"], ["Assignee", "Sam Doe"]], line: null });
    expect(withCard(known, { title: "A page" }, jira)).toBe(known); // a page preview adds nothing
  });
});

describe("a ticket chip by its kind", () => {
  const JIRA = "https://example.atlassian.net/browse/ABC-7", PIC = "https://avatar-management--avatars.us-west-2.prod.public.atl-paas.net/u1/a.png";
  const meta = (type: string, extra = {}) => ({ title: "Fix it", status: "In Progress", owner: "Sam Doe", type, mcp: true, ...extra });
  const drawn = (m: object) => mdParse(JIRA, [], undefined, { of: () => m, version: 1 });
  test("Story, Epic, Task, Spike and Bug each wear their own tile; an unknown kind a neutral one", () => {
    const tile = (type: string) => /class="cx-ty" style="--ty:([^"]+)" data-type="([^"]+)"[^>]*><svg[^>]*><path d="([^"]+)"/.exec(drawn(meta(type)))!.slice(1).join("|");
    const kinds = ["Story", "Epic", "Task", "Spike", "Bug"].map(tile);
    expect(new Set(kinds).size).toBe(5);
    expect(tile("Initiative")).not.toBe(kinds.find((k) => k.includes("|story|")));
    expect(tile("Initiative")).toBe(tile("Change request").replace("changerequest", "initiative"));
    expect(drawn(meta("Story"))).not.toContain('data-logo="jira"'); // the type mark stands in for the logo
    expect(drawn({ title: "Fix it", mcp: true })).toContain('data-logo="jira"'); // no kind known: the logo stays
  });
  test("the assignee is a round photo from the service's own address, named in its tooltip", () => {
    const html = drawn(meta("Task", { avatar: PIC }));
    expect(html).toContain(`<span class="cx-av" data-own-radius role="img" aria-label="Sam Doe" title="Sam Doe"><img src="/v1/panel/avatar?url=${encodeURIComponent(PIC)}"`);
    expect(html).not.toContain("atl-paas.net/u1"); // the third-party address is only ever inside the service's query
    expect(html.replace(/\/v1\/panel\/avatar\?url=[^"]+/g, "")).not.toContain("atl-paas.net");
    expect(html).not.toContain('class="cx-own"'); // the name no longer sits in the chip
  });
  test("without a photo the initials stand in; without an assignee nothing does", () => {
    expect(drawn(meta("Task"))).toContain('title="Sam Doe">SD</span>');
    expect(drawn(meta("Task", { owner: undefined }))).not.toContain("cx-av");
  });
  test("the hover card lists type, status, priority, assignee with photo, reporter, parent and updated", () => {
    const known = linkCard("ticket", "ABC-7", "", JIRA);
    const at = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const c = withCard(known, meta("Bug", { priority: "High", reporter: "Alex Roe", parent: "ABC-1 Big thing", updated: at, avatar: PIC }), JIRA);
    expect(c).toMatchObject({ tag: "Bug", state: { text: "In Progress" }, type: { name: "Bug" } });
    expect(c.rows).toEqual([["Assignee", "Sam Doe", { picture: PIC }], ["Priority", "High"], ["Reporter", "Alex Roe"], ["Parent", "ABC-1 Big thing"], ["Updated", "3 h ago"]]);
    expect(withCard(known, meta("Bug"), JIRA).rows).toEqual([["Assignee", "Sam Doe", { picture: undefined }]]);
  });
});

describe("what the sanitiser keeps of a ticket chip", () => {
  const ava = `/v1/panel/avatar?url=${encodeURIComponent("https://avatar.atl-paas.net/u/a.png")}`;
  test("the type tile keeps its hue and nothing else in style", () => {
    expect(keepsAttr("style", "--ty:#36B37E", "SPAN", "cx-ty", "cx-chip")).toBe(true);
    expect(keepsAttr("style", "--ty:#36B37E;position:fixed", "SPAN", "cx-ty", "")).toBe(false);
    expect(keepsAttr("style", "--ty:#36B37E", "SPAN", "other", "")).toBe(false);
  });
  test("the photo keeps the service's own avatar address inside the avatar circle only", () => {
    expect(keepsAttr("src", ava, "IMG", "", "cx-av")).toBe(true);
    expect(keepsAttr("src", `/agentnet/${ava.slice(1)}`, "IMG", "", "cx-av")).toBe(true);
    expect(keepsAttr("src", "https://evil.test/a.png", "IMG", "", "cx-av")).toBe(false);
    expect(keepsAttr("src", "/v1/panel/avatar?url=x&y=<", "IMG", "", "cx-av")).toBe(false);
    expect(keepsAttr("src", ava, "IMG", "", "elsewhere")).toBe(false);
  });
  test("the chip's own drawing uses exactly those two shapes", () => {
    const html = mdParse("https://example.atlassian.net/browse/ABC-7", [], undefined, { of: () => ({ title: "T", status: "To Do", owner: "Sam", type: "Epic", avatar: "https://x.atl-paas.net/a.png", mcp: true }), version: 1 });
    const hue = /class="cx-ty" style="([^"]+)"/.exec(html)?.[1], src = /<img src="([^"]+)"/.exec(html)?.[1];
    expect(keepsAttr("style", hue!, "SPAN", "cx-ty", "")).toBe(true);
    expect(keepsAttr("src", src!, "IMG", "", "cx-av")).toBe(true);
  });
});

// bun has no DOM, so DOMPurify does nothing here: md.ts is built for the browser and run in headless Chromium, no network.
const PLAYWRIGHT = process.env.PLAYWRIGHT_DIR ?? `${homedir()}/scripts/`; // loaded as scripts/radius-audit.ts does
describe("the person photo has its own radius", () => {
  test.skipIf(!existsSync(`${PLAYWRIGHT}node_modules/playwright`))("the real sanitiser keeps data-own-radius in a table cell and strips other data-*", async () => {
    const built = await Bun.build({ entrypoints: [new URL("./md.ts", import.meta.url).pathname], target: "browser", format: "esm" });
    expect(built.success).toBe(true);
    const js = await built.outputs[0]!.text();
    const { chromium } = createRequire(PLAYWRIGHT)("playwright");
    const browser = await chromium.launch({ headless: true, channel: "chrome" });
    try {
      const page = await browser.newPage();
      await page.route("**/*", (r: any) => {
        const path = new URL(r.request().url()).pathname;
        return path === "/" ? r.fulfill({ contentType: "text/html", body: "<!doctype html>" })
          : path === "/md.js" ? r.fulfill({ contentType: "text/javascript", body: js }) : r.abort();
      });
      await page.goto("http://page.test/");
      const got = await page.evaluate(async () => {
        const md = await import("/md.js" as string);
        const links = { of: () => ({ title: "Fix it", owner: "Sam Doe", type: "Task", mcp: true }), version: 1 };
        const url = "https://example.atlassian.net/browse/ABC-7";
        const read = (html: string, sel: string) => {
          const box = document.createElement("div"); box.innerHTML = html;
          return { photo: box.querySelector(`${sel} .cx-av`.trim())?.hasAttribute("data-own-radius") ?? null, dataX: box.querySelector("[data-x]") !== null };
        };
        return {
          table: read(md.renderMd(`| Ticket |\n| --- |\n| ${url} |`, [], undefined, links), "td"),
          cell: read(md.renderCell(url, {}, links), ""),
          agent: read(md.renderMd('<span data-x="1">a</span>'), ""),
          raw: read(md.purify?.('<span><span class="cx-av" data-own-radius data-x="1">SD</span></span>') ?? "", ""),
        };
      });
      expect(got.table).toEqual({ photo: true, dataX: false });
      expect(got.cell.photo).toBe(true);
      expect(got.agent.dataX).toBe(false);
      expect(got.raw).toEqual({ photo: true, dataX: false });
    } finally { await browser.close(); }
  }, 30_000);
  test("the hover card's photo has it too", () => {
    const vue = readFileSync(new URL("./components/chat/RefCard.vue", import.meta.url), "utf8");
    expect(vue).toMatch(/<span v-if="who" class="cx-av" data-own-radius /);
  });
});

describe("a Claude artifact link", () => {
  const art = "https://claude.ai/artifact/9uDZriEog5pMuDSUNgGcFB";
  test("the writer's words win; a bare address gets a neutral label, never the placeholder title", () => {
    expect(chip(draw(`[Agent lifecycle design board](${art})`)).name).toBe("Agent lifecycle design board");
    putLinks([{ links: {} }]);
    expect(chip(mdParse(art, [], undefined, { of: () => ({ title: "Claude Artifact" }), version: 0 })).name).toBe("Artifact 9uDZri");
  });
});

describe("a self-hosted tracker the service names", () => {
  const BASE = "https://plane.example.com/acme/browse/";
  const sites = { hosts: [{ provider: "plane", host: "plane.example.com" }], keys: { ABC: BASE } };
  // the sites are page-wide: forget them, or other test files see ABC as a known project
  afterAll(() => { setSiteKeys({}); setSiteHosts([]); });

  test("a bare key and a link are ticket chips once the page learnt the sites", async () => {
    const { loadSites } = await import("./linkStore");
    expect(draw("see ABC-7")).not.toContain("cx-ref");
    const before = linkVersion.value;
    await loadSites((async () => sites) as never);
    expect(linkVersion.value).toBeGreaterThan(before);
    for (const text of ["see ABC-7", `see ${BASE}ABC-7`]) {
      const html = draw(text);
      expect(html).toContain(`href="${BASE}ABC-7"`);
      expect(html).toContain('data-ref="ticket" data-id="ABC-7" data-fetch="link"');
      expect(html).toContain('data-logo="plane"');
    }
  });

  test("the hover card of a ticket the source does not have says so; any other miss says where it opens", () => {
    const href = `${BASE}ABC-99999`, bare = linkCard("ticket", "ABC-99999", "", href);
    expect(withCard(bare, { missing: true }, href).line).toBe("Ticket not found");
    expect(withCard(bare, {}, href).line).toStartWith("Opens on ");
  });
  test("the hover card shows state, priority, assignee and the last comment, and says when nobody holds it", () => {
    const meta = { title: "Ship the card", status: "In Progress", priority: "High", owner: "Sam Doe", comment: "Built and tested.", commentBy: "robo", mcp: true };
    const card = withCard(linkCard("ticket", "ABC-7", "", `${BASE}ABC-7`), meta, `${BASE}ABC-7`);
    expect(card).toMatchObject({ title: "Ship the card", state: { text: "In Progress" }, rows: [["Assignee", "Sam Doe"], ["Priority", "High"]], comment: { by: "robo", text: "Built and tested." } });
    const free = withCard(linkCard("ticket", "ABC-7", "", `${BASE}ABC-7`), { ...meta, owner: undefined }, `${BASE}ABC-7`);
    expect(free.rows[0]).toEqual(["Assignee", "Unassigned"]);
  });
});

describe("a ticket the source does not have", () => {
  const BASE = "https://example.atlassian.net/browse/", href = `${BASE}ABC-99999`;
  const gone = (text: string, meta: object = { missing: true }) => mdParse(text, [], { ABC: BASE }, { of: () => meta, version: 1 });

  test("a bare key, a marker and a markdown link are plain text", () => {
    expect(gone("see ABC-99999 now")).toBe("<p>see ABC-99999 now</p>\n");
    expect(gone("see :ticket[jira ABC-99999] now")).toBe("<p>see ABC-99999 now</p>\n");
    expect(gone(`see :ticket[jira ABC-99999 ${href}] now`)).toBe("<p>see ABC-99999 now</p>\n");
    expect(gone(`see [the <old> one](${href}) now`)).toBe("<p>see the &lt;old&gt; one now</p>\n");
    expect(gone(`see ![the old one](${href}) now`)).toBe("<p>see the old one now</p>\n");
  });
  test("a written address stays a plain link", () => {
    const html = gone(`see ${href}`);
    expect(html).toContain(`<a href="${href}"`);
    expect(html).not.toContain("cx-");
    expect(html).not.toContain("data-");
  });
  test("a card from an MCP server wins over the miss", () => {
    expect(gone("ABC-99999", { missing: true, mcp: true })).toContain("cx-ref");
  });
  test("a ticket made later becomes a chip again", async () => {
    const at = `${BASE}ABC-99998`;
    let t = 1_000, answer: object = { missing: true };
    const timers: { fn: () => void; ms: number }[] = [];
    await wantLink(at, "pm-1", (async () => answer) as never, () => t, (fn, ms) => { timers.push({ fn, ms }); });
    expect(draw(`[later](${at})`)).toBe("<p>later</p>\n");
    answer = { title: "Made now", mcp: true, freshMs: 60_000 };
    const { fn, ms } = timers.shift()!; t += ms; fn(); await Bun.sleep(5);
    expect(chip(draw(at))).toMatchObject({ name: "ABC-99998", title: "Made now" });
  });
});
