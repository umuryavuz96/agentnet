// Paste-code Connect, page side: the method follows the host, the code field is cleared at the send, the row never shows the code back.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { failWords, isLoopback, pasteWords, signInMethods, waiting } from "./providers";

const both = [{ kind: "paste-code" }, { kind: "oauth-browser" }];
const kinds = (host: string, m: { kind: string; manual?: boolean }[] = both) => signInMethods(m, host).map((x) => x.kind);

test("loopback hosts: localhost, 127.x, ::1, *.localhost; a LAN name, a Tailscale name and an address are not", () => {
  for (const h of ["localhost", "127.0.0.1", "127.1.2.3", "::1", "[::1]", "agentnet.localhost"]) expect(isLoopback(h)).toBe(true);
  for (const h of ["mini.local", "mini.tail1234.ts.net", "192.168.1.5", "100.64.0.2", "notlocalhost", "127.0.0.1.evil.test"]) expect(isLoopback(h)).toBe(false);
});

test("method by hostname: paste-code from another device, oauth-browser on the Mini", () => {
  expect(kinds("mini.tail1234.ts.net")).toEqual(["paste-code"]);
  expect(kinds("192.168.1.5")).toEqual(["paste-code"]);
  expect(kinds("localhost")).toEqual(["oauth-browser"]);
  expect(kinds("127.0.0.1")).toEqual(["oauth-browser"]);
});

test("a provider with one method keeps it on any host; manual and api methods are never buttons here", () => {
  expect(kinds("mini.tail1234.ts.net", [{ kind: "device-code" }])).toEqual(["device-code"]);
  expect(kinds("localhost", [{ kind: "device-code" }])).toEqual(["device-code"]);
  expect(kinds("localhost", [{ kind: "api-key" }, { kind: "endpoint" }])).toEqual([]);
  expect(kinds("localhost", [{ kind: "oauth-browser", manual: true }])).toEqual([]);
});

test("the words: none before the link, ask for the code, then 'code sent'", () => {
  expect(pasteWords({ url: null })).toContain("Starting");
  expect(pasteWords({ url: "https://a.test/x", needsCode: true })).toContain("paste it here");
  expect(pasteWords({ url: "https://a.test/x", needsCode: false })).toContain("Code sent");
});

test("Providers.vue: the field has no password type, autocomplete off, spellcheck off; the send clears it before the request; Submit is there", () => {
  const src = readFileSync(new URL("./Providers.vue", import.meta.url), "utf8");
  const input = src.split("<input v-model=\"codes[p.kind]\"")[1]!.split("/>")[0]!;
  expect(input).toContain('class="sx-in"'); // the page's own input: its size, height and radius
  expect(input).toContain('type="text"'); expect(input).not.toContain("password");
  expect(input).toContain('autocomplete="off"'); expect(input).toContain('spellcheck="false"');
  const fn = src.split("async function sendCode(")[1]!.split("\n}")[0]!;
  expect(fn.indexOf('codes[kind] = ""')).toBeGreaterThan(-1);
  expect(fn.indexOf('codes[kind] = ""')).toBeLessThan(fn.indexOf("await post"));
  expect(src).toContain("Send the code of");
  expect(src).toContain("signInMethods(p.methods, host)");
  expect(src).toContain('what: "start" | "finish" | "disconnect" | "code"');
});

test("a failed send shows its reason in the row: the server's words, or a fixed line; the 2 s check does not wipe it; the code is not shown", () => {
  expect(failWords("the code was sent already")).toBe("The code was sent already.");
  expect(failWords("")).toBe("The request failed. Try again.");
  expect(failWords(undefined)).toBe("The request failed. Try again.");
  const src = readFileSync(new URL("./Providers.vue", import.meta.url), "utf8");
  const fn = src.split("async function post(")[1]!.split("\n}")[0]!;
  expect(fn).toContain('if (what !== "finish") err[kind] = ""');
  expect(fn).toContain("err[kind] = failWords(");
  expect(src).toContain('class="sx-r pan er" role="alert"');
  expect(fn).not.toContain("body.code"); // the body goes to the request only, never into the message
});

test("the link and the field use the page's tokens, not the stat size (22px)", () => {
  const src = readFileSync(new URL("./Providers.vue", import.meta.url), "utf8");
  const css = src.split("<style scoped>")[1]!.split("</style>")[0]!;
  const rule = (sel: string) => css.split("}").map((r) => r.split("{")).find(([s]) => s!.trim() === sel)?.[1] ?? "";
  expect(rule(".cmd")).toContain("font:var(--an-font-sx-mono)");
  expect(rule(".cmd")).not.toContain("--an-font-stat");
  expect(css).not.toContain(".cin");
  expect(readFileSync(new URL("./sx.css", import.meta.url), "utf8")).toContain(".sx-in{");
});

test("a waiting-choice login still counts as waiting; its words ask for a pick; the row has one button for each choice that sends the number", () => {
  expect(waiting({ login: { state: "waiting-choice" } } as never)).not.toBeNull();
  expect(pasteWords({ url: "https://a.test/x", needsCode: false, state: "waiting-choice" })).toBe("Choose one to go on.");
  expect(pasteWords({ url: "https://a.test/x", needsCode: false, state: "waiting-choice", noun: "Plan" })).toBe("Choose a plan to go on.");
  const src = readFileSync(new URL("./Providers.vue", import.meta.url), "utf8");
  expect(src).toContain('v-for="c in waiting(p)!.choices"');
  expect(src).toContain("pick(p.kind, c.n)");
  expect(src).toContain('post(kind, "choice", { n })');
  expect(src).toContain('what: "start" | "finish" | "disconnect" | "code" | "choice"');
});
