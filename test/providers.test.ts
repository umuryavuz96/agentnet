// The link provider registry (plugin/shared/providers.ts) is the one place a product is described: its hosts, how its
// addresses read, which ids redaction keeps, its logo and colour, its MCP read tool. The plugin's parser, the page's
// chip parser and the service's redaction all read it, so one address gives one id everywhere.
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PROVIDERS, assetHosts, brandOf, cliBrand, labelOf, logoOf, providerAt, providersAt, type ProviderDef } from "../plugin/shared/providers";
import { itemOf } from "../plugin/shared/links";
import { knownLink, linkChip } from "../web/src/chatLinks";
import { redactText } from "../src/net/feed";
import { logoRules } from "../web/src/next/chat/Logos/logoSheet";

const ROOT = join(import.meta.dir, "..");

/** Sample addresses per provider: the id the page shows, and the item key the plugin reads (null: no MCP read). */
const SAMPLES: { provider: string; url: string; id: string; key: string | null }[] = [
  { provider: "jira", url: "https://example.atlassian.net/browse/ABC-12", id: "ABC-12", key: "jira:example.atlassian.net/ABC-12" },
  { provider: "jira", url: "https://example.atlassian.net/jira/software/projects/ABC/boards/1?selectedIssue=ABC-7", id: "ABC-7", key: "jira:example.atlassian.net/ABC-7" },
  { provider: "confluence", url: "https://example.atlassian.net/wiki/spaces/ABC/pages/12345/A+page", id: "https://example.atlassian.net/wiki/spaces/ABC/pages/12345/A+page", key: "confluence:example.atlassian.net/12345" },
  { provider: "figma", url: "https://www.figma.com/design/AbC123/Name?node-id=4-2", id: "AbC123", key: "figma:AbC123/4:2" },
  { provider: "notion", url: "https://www.notion.so/Plan-0123456789abcdef0123456789abcdef", id: "0123456789abcdef0123456789abcdef", key: "notion:0123456789abcdef0123456789abcdef" },
  { provider: "linear", url: "https://linear.app/acme/issue/eng-4/some-words", id: "ENG-4", key: "linear:ENG-4" },
  { provider: "github", url: "https://github.com/Acme/App/pull/12/files", id: "12", key: "github:acme/app#12" },
  { provider: "github", url: "https://github.com/acme/app/issues/3", id: "3", key: "github:acme/app#3" },
  { provider: "github", url: "https://github.com/acme/app/commit/0123456789abcdef0123456789abcdef01234567", id: "0123456", key: null },
  { provider: "gmail", url: "https://mail.google.com/mail/u/0/#inbox/18c2f0a1b2c3d4e5", id: "https://mail.google.com/mail/u/0/#inbox/18c2f0a1b2c3d4e5", key: "gmail:18c2f0a1b2c3d4e5" },
];

describe("one address, one id: plugin parser, page parser and redaction agree", () => {
  for (const s of SAMPLES) test(`${s.provider}: ${s.url}`, () => {
    const link = knownLink(s.url)!;
    expect(link.provider).toBe(s.provider);
    expect(link.id).toBe(s.id);
    expect(itemOf(s.url)?.key ?? null).toBe(s.key);
    if (s.key) expect(itemOf(s.url)!.provider).toBe(s.provider);
    // redaction keeps the address whole: its ids are the address, not a secret
    expect(redactText(`see ${s.url} now`)).toBe(`see ${s.url} now`);
  });

  test("ids redaction keeps come from the registry; a token elsewhere in the address is still hidden", () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    expect(redactText(`https://github.com/acme/app/commit/${sha}`)).toContain(sha);
    expect(redactText(`https://example.com/commit/${sha}`)).not.toContain(sha);
    expect(redactText("https://www.notion.so/Plan-0123456789abcdef0123456789abcdef")).toContain("0123456789abcdef0123456789abcdef");
    expect(redactText("https://example.com/Plan-0123456789abcdef0123456789abcdef")).not.toContain("0123456789abcdef0123456789abcdef");
  });
});

describe("the registry's fields", () => {
  test("hosts: exact and subdomain entries", () => {
    expect(providerAt("github.com")?.id).toBe("github");
    expect(providersAt("x.atlassian.net").map((p) => p.id)).toEqual(["confluence", "jira"]);
    expect(providerAt("mail.google.com.evil.example")).toBeNull();
    expect(providerAt("team.notion.site")?.id).toBe("notion");
  });
  test("asset hosts, brand colours, labels, logos and CLIs come from entries", () => {
    expect(assetHosts()).toContain("figma.com");
    expect(brandOf("jira")).toBe("#2684FF");
    expect(brandOf("github")).toBeUndefined(); // a black mark takes the text colour
    expect(labelOf("github")).toBe("GitHub");
    expect(labelOf("claude-in-chrome")).toBe("Chrome");
    expect(logoOf("jiraconfluence")).toBe("atlassian");
    expect(logoOf("claudeinchrome")).toBe("chrome");
    expect(cliBrand("gh")).toBe("github");
    expect(cliBrand("xcrun")).toBe("xcode");
    expect(cliBrand("cat")).toBeUndefined();
  });
  test("every entry with a logo has its SVG file", () => {
    const files = new Set(readdirSync(join(ROOT, "web/src/next/chat/Logos")));
    for (const p of PROVIDERS) expect(files.has(`connector-${p.logo ?? p.id}.svg`)).toBe(true);
  });
});

describe("a provider added in one place shows up as a chip with its logo and colour", () => {
  const fake: ProviderDef = {
    id: "acmetrack", label: "Acme Track", brand: "#123456", hosts: ["track.acme.test"],
    parse: (u) => (u.seg[0] === "t" && /^\d+$/.test(u.seg[1] ?? "") ? { kind: "ticket", id: `T-${u.seg[1]}`, key: u.seg[1]!, read: { n: u.seg[1]! } } : null),
  };
  test("chip, item and logo rule", () => {
    PROVIDERS.push(fake);
    try {
      const chip = linkChip("https://track.acme.test/t/42", "")!;
      expect(chip).toContain('data-logo="acmetrack"');
      expect(chip).toContain('data-ref="ticket"');
      expect(chip).toContain("<b>T-42</b>");
      expect(itemOf("https://track.acme.test/t/42")).toEqual({ provider: "acmetrack", key: "acmetrack:42", id: { n: "42" } });
      const css = logoRules({ "./connector-acmetrack.svg": "/a.svg" });
      expect(css).toContain('.cx-logo[data-logo="acmetrack"]{background:#123456;-webkit-mask-image:url("/a.svg");mask-image:url("/a.svg")}');
    } finally { PROVIDERS.pop(); }
  });
});

describe("no selector or branch names a provider", () => {
  test("chatText.css has no per-provider rule", () => {
    const css = readFileSync(join(ROOT, "web/src/components/chat/chatText.css"), "utf8");
    expect(css).not.toMatch(/data-(logo|ref)="(jira|github|notion|figma|linear|gmail|atlassian)"/);
    expect(css).not.toMatch(/\.cx-jira\b/);
  });
});
