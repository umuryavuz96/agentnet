// Token accounts on Connections (AGENT-1308): the add, remove and list logic on a fake call, and the component rendered on the server.
import { describe, expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { DEFAULT_PROVIDER, resolveRuntime } from "../../../../src/runtime";
import type { TokenAccount } from "./tokenAccountView";
import type { Call } from "./tokenAccounts";
plugin({
  name: "vue-ssr-token-accounts",
  setup(b) {
    b.onLoad({ filter: /\.vue$/ }, ({ path }) => {
      const { descriptor } = parse(readFileSync(path, "utf8"), { filename: path });
      const c = compileScript(descriptor, { id: "t", inlineTemplate: true, templateOptions: { ssr: true, ssrCssVars: [] } });
      return { contents: c.content, loader: "ts" };
    });
  },
});
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const Comp = (await import("./TokenAccounts.vue")).default;
const { accountGauges, noReading, planWord } = await import("./tokenAccountView");
const { MISSING, useTokenAccounts } = await import("./tokenAccounts");

const NOW = 1_800_000_000_000;
const two: TokenAccount[] = [
  { id: "main", added: 1, agents: 2, usage: { plan: "max", readAt: NOW, stopped: null, windows: [{ kind: "5-hour", hours: 5, pct: 41, resetsAt: NOW + 3600_000 }, { kind: "Weekly", hours: 168, pct: 12, resetsAt: NOW + 86400_000 }] } },
  { id: "work", added: 2, agents: 0, usage: { plan: null, readAt: null, stopped: "no reading: unauthorized", windows: [] } },
];
const fake = (answers: Record<string, unknown>, seen: { path: string; init?: { method?: string; body?: unknown } }[] = []): Call =>
  (async (path: string, init?: { method?: string; body?: unknown }) => { seen.push({ path, init }); const a = answers[`${init?.method ?? "GET"} ${path}`]; if (a instanceof Error) throw a; return a ?? {}; }) as Call;

describe("view words", () => {
  test("gauges come from the account's windows; none: the server's reason, else No reading yet", () => {
    expect(accountGauges(two[0]!, NOW).map((g) => [g.label, g.text])).toEqual([["5-hour", "41%"], ["Weekly", "12%"]]);
    expect(accountGauges(two[1]!, NOW)).toEqual([]);
    expect(noReading(two[1]!)).toBe("no reading: unauthorized");
    expect(noReading({ usage: null })).toBe("No reading yet");
    expect([planWord(two[0]!), planWord(two[1]!)]).toEqual(["Max plan", null]);
  });
  test("the adapter of the accounts route names the setup command, so the page needs no provider name", () => { expect(resolveRuntime({ provider: DEFAULT_PROVIDER }).tokenAccounts).toMatchObject({ setupHint: "claude setup-token" }); });
});

describe("add, list, remove", () => {
  test("load lists the accounts", async () => {
    const s = useTokenAccounts(fake({ "GET api/v1/accounts": { accounts: two } }));
    await s.load(); expect(s.list.value!.map((a) => a.id)).toEqual(["main", "work"]);
  });
  test("add posts {id, token} once, clears the token field, reloads", async () => {
    const seen: { path: string; init?: { method?: string; body?: unknown } }[] = [], s = useTokenAccounts(fake({ "GET api/v1/accounts": { accounts: two } }, seen));
    const name = { value: " work " }, token = { value: "tok-test" };
    expect(await s.save(name, token)).toBe(true);
    expect(seen[0]).toEqual({ path: "api/v1/accounts", init: { method: "POST", body: { id: "work", token: "tok-test" } } });
    expect([token.value, name.value]).toEqual(["", ""]);
    expect(seen[1]!.path).toBe("api/v1/accounts"); // the list is read again
    expect(JSON.stringify(s.list.value)).not.toContain("tok-test");
  });
  test("a refused add shows the server's words and still clears the token", async () => {
    const s = useTokenAccounts(fake({ "POST api/v1/accounts": new Error("account id must be 1-32 characters: a-z, 0-9, -") }));
    const token = { value: "tok-test" };
    expect(await s.save({ value: "Bad Name" }, token)).toBe(false);
    expect(s.err.value).toBe("account id must be 1-32 characters: a-z, 0-9, -"); expect(token.value).toBe("");
  });
  test("an empty name or token posts nothing", async () => {
    const seen: unknown[] = [], s = useTokenAccounts(fake({}, seen as never));
    expect(await s.save({ value: "" }, { value: "tok-test" })).toBe(false);
    expect(await s.save({ value: "work" }, { value: "  " })).toBe(false);
    expect(s.err.value).toBe(MISSING); expect(seen).toEqual([]);
  });
  test("remove calls DELETE for that id, then reloads; an error shows as text", async () => {
    const seen: { path: string; init?: { method?: string; body?: unknown } }[] = [], s = useTokenAccounts(fake({ "GET api/v1/accounts": { accounts: [two[0]!] }, "DELETE api/v1/accounts/work": {} }, seen));
    expect(await s.remove("work")).toBe(true);
    expect(seen[0]).toEqual({ path: "api/v1/accounts/work", init: { method: "DELETE" } });
    const t = useTokenAccounts(fake({ "DELETE api/v1/accounts/main": new Error("account main is in use by a-1; despawn them first") }));
    expect(await t.remove("main")).toBe(false); expect(t.err.value).toContain("in use by a-1");
  });
});

describe("TokenAccounts", () => {
  const html = (props: object) => renderToString(createSSRApp({ render: () => h(Comp as never, props) }));
  test("two accounts render two rows with plan, windows, agents, a no-reading line and Remove; the form has a name and a token field", async () => {
    const out = await html({ accounts: two, label: "Label X", setupHint: "get-token" });
    expect(out.match(/class="ar"/g)?.length).toBe(2);
    for (const w of ["Max plan", "5-hour", "41%", "Weekly", "Used by 2 agents", "Plan not known", "no reading: unauthorized", "Not used by an agent", "Add account"]) expect(out).toContain(w);
    expect(out.match(/Remove/g)?.length).toBeGreaterThanOrEqual(2);
    expect(out).toContain('Paste a token instead'); expect(out).toContain('name="account-name"');
  });
  test("no account yet: prompt the owner to add one", async () => { expect(await html({ accounts: [], setupHint: "get-token" })).toContain("No account yet"); });
  test("the component names no provider", () => {
    const src = readFileSync(new URL("./TokenAccounts.vue", import.meta.url), "utf8") + readFileSync(new URL("./tokenAccounts.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/\b(claude|codex|gemini|antigravity|openai|anthropic)\b/i);
  });
});

test("loginLine: a normal sign-in shows its end date or that it is signed out; a token shows one year from when it was added", async () => {
  const { loginLine } = await import("./tokenAccountView");
  const now = Date.parse("2026-12-16T10:00:00Z");
  expect(loginLine({ login: "normal", signedIn: true, until: Date.parse("2026-12-23T10:00:00Z"), added: 0 }, now)).toMatchObject({ out: false, text: expect.stringContaining("valid until") });
  expect(loginLine({ login: "normal", signedIn: false, until: null, added: 0 }, now)).toEqual({ text: "Normal sign-in · signed out", out: true });
  expect(loginLine({ login: "normal", signedIn: true, until: now - 1, added: 0 }, now).out).toBe(true);
  expect(loginLine({ login: "token", added: Date.parse("2026-01-01T00:00:00Z") }, now)).toMatchObject({ out: false, text: expect.stringContaining("Setup token · valid until") });
});

test("provider account view renders both accounts", async () => {
  const ProviderAccounts = (await import("./ProviderAccounts.vue")).default;
  const html = await renderToString(createSSRApp({ render: () => h(ProviderAccounts, { kind: "sample", label: "Sample", accounts: two }) }));
  expect(html).toContain('data-account="main"');
  expect(html).toContain('data-account="work"');
  expect(html).toContain("Add account");
});
