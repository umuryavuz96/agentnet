import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _reset, askClaude, redact, redactText, setAsk, summarize, tidy } from "./bgsum";

afterEach(() => { setAsk(null); _reset(); });

describe("redact", () => {
  test("secrets never survive", () => {
    const secrets = ["sk-ant-api03-abcdefghijklmnop", "ghp_abcdefghijklmnopqrstuvwxyz0123456789", "hunter2hunter2", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF123", "AbCdEf0123456789AbCdEf0123456789AbCd", "0123456789abcdef0123456789abcdef", "s3cr3t-pw", "xoxb-1234567890-abcdef"];
    const cmd = `API_KEY=${secrets[0]} GITHUB_TOKEN="${secrets[1]}" curl -H "Authorization: Bearer ${secrets[3]}" https://u:${secrets[2]}@host/x --password ${secrets[6]} --token ${secrets[7]} && echo ${secrets[4]} ${secrets[5]}`;
    const out = redact(cmd);
    for (const s of secrets) expect(out).not.toContain(s);
    expect(out).toContain("curl");
    expect(out).toContain("API_KEY=•••");
  });
  test("plain commands pass through, whitespace collapsed, capped at 400", () => {
    expect(redact("until  grep -q F6GRID_DONE ~/projects/x/log.txt; do sleep 30; done")).toBe("until grep -q F6GRID_DONE ~/projects/x/log.txt; do sleep 30; done");
    expect(redact("x".repeat(1000)).length).toBeLessThanOrEqual(400);
  });
  test("a long file name is not a token, a token is still caught", () => {
    expect(redact("Brief: BRIEF-queue-above-composer-2026-12-03.md")).toBe("Brief: BRIEF-queue-above-composer-2026-12-03.md");
    expect(redact("echo AbCdEf0123456789AbCdEf0123456789AbCd done")).not.toContain("AbCdEf0123456789AbCdEf0123456789AbCd");
  });
  test("code and plain words after a secret-like name stay", () => {
    for (const line of [
      "keys: UTF-8",
      "export type KeyPart = string | { key: string; href: string };",
      "const BARE_KEY = /(?<![\\w/.@#-])([A-Z][A-Z0-9]{1,9})-[1-9]\\d{0,6}(?![\\w-]|\\.\\d)/g;",
      "export const setSiteKeys = (keys: KeyMap) => { siteKeys = keys; };",
      "let keys: KeyMap = {};",
      "parts.push({ key: m[0], href: map[m[1]!]! + m[0] });",
      "SITE_KEY=$OTHER",
      "token.tokens = list",
      "this.token = token",
    ]) expect(redactText(line)).toBe(line);
  });
  test("a quoted, token-like or assigned value is still hidden", () => {
    for (const [line, secret] of [
      ["key: sk-ant-api03-FAKEfake0000", "FAKEfake"], ["sk-ant-api03-FAKEfake0000", "FAKEfake"], ["TOKEN=abcdefgh", "abcdefgh"],
      ["PASSWORD=pa(ss)word", "pa(ss)word"], ['password: "hunter"', "hunter"], ["api_key: abc123def456", "abc123def456"],
      ["token = `abc123def456`,", "abc123def456"], ['x={password:"pw-here"}', "pw-here"], ["session: a&token=zzzzzz", "zzzzzz"],
      ["password: Ab12|cd34", "cd34"], ["password: Abc1:xyz9", "xyz9"], ["api_key: ghx9?q=1z", "q=1z"], ["password: çoközel123", "çoközel123"],
      // after a secret key name the shape of the value does not matter
      ["password: horsestaple", "horsestaple"], ["api_key: abcdefgh", "abcdefgh"], ["token: 83920174", "83920174"], ["secret: ab1c9", "ab1c9"],
      ["passwd: abcdefgh", "abcdefgh"], ["pwd: abcdefgh", "abcdefgh"], ["apikey: abcdefgh", "abcdefgh"], ["client_secret: abcdefgh", "abcdefgh"],
      ["private-key: abcdefgh", "abcdefgh"], ["password: 839201748392017483920174", "839201748392017483920174"], ['secret: {password: "pw-x"}', "pw-x"],
      ["auth: Ab12cd34xyz", "Ab12cd34xyz"], ["auth: horsestaple", "horsestaple"], ["bearer: horsestaple", "horsestaple"], ["authorization: horsestaple", "horsestaple"],
      // a name that only contains a secret key name
      ...["secret_key", "AWS_SECRET_ACCESS_KEY", "GITHUB_TOKEN_X", "access-key", "password_hash", "passwd2", "apikey_prod", "private_key_pem"]
        .map((name) => [`${name}: horsestaple`, "horsestaple"] as const),
      ["GITHUB_TOKEN_X=horsestaple", "horsestaple"], ["spring.datasource.password: horsestaple", "horsestaple"], ["a.password=horsestaple", "horsestaple"],
    ] as const) expect(redactText(line)).not.toContain(secret);
  });
  test("a very long run with no space is hidden whole, fast", () => {
    expect(redactText("key:x;".repeat(30_000))).toBe("key:•••");
  });
  test("private key blocks are cut", () => { expect(redact("echo '-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----'")).not.toContain("MIIabc"); });
});

describe("tidy", () => {
  test("one clean line, no quotes or final period", () => {
    expect(tidy('"Waits for the flat-6 render batch to finish."\n')).toBe("Waits for the flat-6 render batch to finish");
    expect(tidy("Summary: Runs the tests\nextra line")).toBe("Runs the tests");
  });
  test("refusals and empty output are rejected; a long answer is cut to 12 words", () => {
    expect(tidy("")).toBeNull(); expect(tidy("I cannot help with that")).toBeNull();
    expect(tidy("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen")!.split(" ").length).toBe(12);
  });
});

describe("summarize", () => {
  test("cached per command, in-flight calls shared, at most two at once, failures not cached", async () => {
    let calls = 0, live = 0, peak = 0;
    setAsk(async (c) => { calls++; live++; peak = Math.max(peak, live); await Bun.sleep(20); live--; return c.includes("fail") ? null : `Does ${c.length}`; });
    const [a, b] = await Promise.all([summarize("sleep 5"), summarize("sleep 5")]);
    expect(a).toBe(b); expect(calls).toBe(1);
    expect(await summarize("sleep 5")).toBe(a); expect(calls).toBe(1);
    await Promise.all(["a1", "a2", "a3", "a4", "a5"].map((c) => summarize("echo " + c)));
    expect(peak).toBeLessThanOrEqual(2);
    expect(await summarize("fail 1")).toBeNull(); expect(await summarize("fail 1")).toBeNull(); // asked again
    expect(calls).toBe(1 + 5 + 2);
  });
  test("the model only ever sees the redacted command", async () => {
    let seen = "";
    setAsk(async (c) => { seen = c; return "Calls a service"; });
    await summarize("curl -H 'Authorization: Bearer abcdefghijklmnop1234' https://x.test");
    expect(seen).not.toContain("abcdefghijklmnop1234");
  });
});

describe("askClaude (claude stubbed on PATH)", () => {
  test("runs the documented flags, feeds the prompt on stdin, returns the tidy sentence", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bgsum-"));
    writeFileSync(join(dir, "claude"), `#!/bin/sh\necho "$@" > "${dir}/args"\ncat > "${dir}/stdin"\necho '"Waits for the render batch to finish."'\n`);
    chmodSync(join(dir, "claude"), 0o755);
    const old = process.env.PATH; process.env.PATH = `${dir}:${old}`;
    delete process.env.AGENTNET_CLAUDE_BIN; // the stub is on PATH; test/preload.ts sets the variable again before the next test
    try { expect(await askClaude("until grep -q DONE log; do sleep 1; done")).toBe("Waits for the render batch to finish"); } finally { process.env.PATH = old; }
    expect(readFileSync(join(dir, "args"), "utf8").trim()).toBe("-p --no-session-persistence --model haiku --strict-mcp-config --setting-sources  --disable-slash-commands"); // the empty value after --setting-sources is an empty argument
    expect(readFileSync(join(dir, "stdin"), "utf8")).toContain("until grep -q DONE log");
  });
  test("a failing or missing claude gives null", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bgsum-"));
    writeFileSync(join(dir, "claude"), "#!/bin/sh\nexit 3\n"); chmodSync(join(dir, "claude"), 0o755);
    expect(await askClaude("x", join(dir, "claude"))).toBeNull();
    expect(await askClaude("x", join(dir, "nope"))).toBeNull();
  });
});

describe("bgsum subscription only", () => {
  test("source has no API key or API endpoint path", () => {
    const src = readFileSync(join(import.meta.dir, "bgsum.ts"), "utf8");
    expect(src).not.toMatch(new RegExp(["ANTHROPIC_API" + "_KEY", "x-api-key", "api\\.anthropic" + "\\.com", "@anthropic-ai/sdk"].join("|"), "i"));
  });
});
