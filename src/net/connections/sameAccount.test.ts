// One account is not added twice, for every provider that can have several (Connect.who). The CLIs here are scripts; the people are made up.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const root = mkdtempSync(join(tmpdir(), "same-account-")), KEYS = ["AGENTNET_CODEX_BIN", "AGENTNET_CODEX_ACCOUNT_HOME", "AGENTNET_ANTIGRAVITY_BIN", "AGENTNET_ANTIGRAVITY_ACCOUNT_HOME", "FAKE_PERSON"] as const;
const keep = KEYS.map((k) => process.env[k]);
const jwt = (sub: string) => `x.${Buffer.from(JSON.stringify({ sub, email: `${sub}@example.test` })).toString("base64url")}.y`;
const auth = (sub: string, org: string) => JSON.stringify({ tokens: { id_token: jwt(sub), account_id: org } });
const script = (name: string, body: string) => { const f = join(root, name); writeFileSync(f, `#!/bin/sh\n${body}`); chmodSync(f, 0o755); return f; };
process.env.AGENTNET_CODEX_BIN = script("codex", `case "$*" in
"login status") [ -f "$CODEX_HOME/auth.json" ] && echo "Logged in using ChatGPT"; exit $? ;;
logout) rm -f "$CODEX_HOME/auth.json" ;;
"login --device-auth") printf 'https://auth.example.test/codex/device\\n2. Enter this one-time code (expires in 15 minutes)\\n   ABCD-12345\\n'; sleep 0.3; cp "$FAKE_PERSON" "$CODEX_HOME/auth.json" ;;
esac\n`);
process.env.AGENTNET_ANTIGRAVITY_BIN = script("agy", `if [ "$2" = --status ]; then [ -f "$HOME/.signed" ] && echo "Signed in as $(cat "$HOME/.signed") (Google OAuth)."; exit $?; fi
[ "$1" = login ] || exit 2
echo 'Open this URL in a browser to sign in with Google: https://example.test/login'
read value
cp "$FAKE_PERSON" "$HOME/.signed"\n`);
process.env.AGENTNET_CODEX_ACCOUNT_HOME = join(root, "codex-main"); process.env.AGENTNET_ANTIGRAVITY_ACCOUNT_HOME = join(root, "agy-main");
const p = await import("./providers");
const { accountDir } = await import("../../core/layout");
const { whoMark, sameAs } = await import("../../runtime/accountWho");
const { homeWho } = await import("../../runtime/codexWho");
const made: string[] = [];
afterAll(() => { p.stopLogins(); KEYS.forEach((k, i) => { if (keep[i] === undefined) delete process.env[k]; else process.env[k] = keep[i]; }); for (const d of made) rmSync(d, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true }); });

const PERSON = { codex: (n: string) => auth(n, "org-1"), antigravity: (n: string) => `${n}@example.test` } as const;
async function add(kind: "codex" | "antigravity", id: string, person: string) {
  const f = join(root, "person"); writeFileSync(f, PERSON[kind](person)); process.env.FAKE_PERSON = f; made.push(accountDir(kind, id));
  expect((await p.startProvider(kind, { account: id })).login?.state).toBe("waiting");
  if (kind === "antigravity") await p.sendCode(kind, { account: id, code: "example" });
  for (let i = 0; i < 100; i++) { const l = (await p.finishProvider(kind, id)).login!; if (l.state !== "waiting") return l; await Bun.sleep(30); }
  throw new Error("the sign-in did not end");
}
for (const kind of ["codex", "antigravity"] as const) test(`${kind}: a second sign-in of one account is refused with the first one's name and leaves no folder`, async () => {
  const first = join(root, kind === "codex" ? "codex-main" : "agy-main"); mkdirSync(first, { recursive: true });
  writeFileSync(join(first, kind === "codex" ? "auth.json" : ".signed"), PERSON[kind]("ann"));
  const copy = await add(kind, "copy", "ann");
  expect(copy).toMatchObject({ state: "failed" }); expect(copy.reason).toContain('already added as "main"');
  expect(existsSync(accountDir(kind, "copy"))).toBe(false);
  expect((await add(kind, "bob", "bob")).state).toBe("done");
  expect((await add(kind, "bob2", "bob")).reason).toContain('already added as "bob"');
  expect(existsSync(accountDir(kind, "bob"))).toBe(true);
  const list = await p.providerAccounts(kind); expect(list.map((a) => a.id).sort()).toEqual(["bob", "main"]);
  expect(list.some((a) => "sameAs" in a)).toBe(false); expect(JSON.stringify(list)).not.toContain("example.test");
});
test("two names of one account from before this check: the list says so on both", async () => {
  const d = accountDir("codex", "old"); made.push(d); mkdirSync(d, { recursive: true }); writeFileSync(join(d, "auth.json"), auth("ann", "org-1"));
  const list = await p.providerAccounts("codex");
  expect(list.find((a) => a.id === "old")).toMatchObject({ sameAs: "main" }); expect(list.find((a) => a.id === "main")).toMatchObject({ sameAs: "old" });
});
test("two people of one team, and one person in two organisations, are different accounts; an unknown person is never a match", () => {
  const d = join(root, "team"); mkdirSync(d); const who = (sub: string, org: string) => { writeFileSync(join(d, "auth.json"), auth(sub, org)); return homeWho(d); };
  expect(who("ann", "team")).toBe(who("ann", "team")); expect(who("ann", "team")).not.toBe(who("bob", "team")); expect(who("ann", "team")).not.toBe(who("ann", "own"));
  expect(whoMark("Ann@Example.test", "o")).toBe(whoMark("ann@example.test ", "o")); expect(whoMark(undefined, "o")).toBeNull();
  expect(sameAs("b", null, [["a", null]])).toBeNull();
});
