import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
const root = mkdtempSync(join(tmpdir(), "provider-accounts-"));
const bin = join(root, "fake-provider"), main = join(root, "main-home");
mkdirSync(main, { recursive: true }); writeFileSync(join(main, ".signed"), "first");
writeFileSync(bin, `#!/bin/sh\nif [ "$2" = --status ]; then [ -f "$HOME/.signed" ]; exit $?; fi\necho 'Open this URL in a browser to sign in with Google: https://example.test/login'\nread value\ntouch "$HOME/.signed"\n`);
chmodSync(bin, 0o755);
const oldBin = process.env.AGENTNET_ANTIGRAVITY_BIN, oldHome = process.env.AGENTNET_ANTIGRAVITY_ACCOUNT_HOME;
process.env.AGENTNET_ANTIGRAVITY_BIN = bin; process.env.AGENTNET_ANTIGRAVITY_ACCOUNT_HOME = main;
const p = await import("./providers");
const { accountDir } = await import("../../core/layout");
const { LOGIN_FILES } = await import("../../runtime/antigravityConfig");
afterAll(() => { p.stopLogins(); if (oldBin === undefined) delete process.env.AGENTNET_ANTIGRAVITY_BIN; else process.env.AGENTNET_ANTIGRAVITY_BIN = oldBin; if (oldHome === undefined) delete process.env.AGENTNET_ANTIGRAVITY_ACCOUNT_HOME; else process.env.AGENTNET_ANTIGRAVITY_ACCOUNT_HOME = oldHome; rmSync(root, { recursive: true, force: true }); });
test("a second account signs in without changing the first", async () => {
  const b = accountDir("antigravity", "work");
  try {
    const started = await p.startProvider("antigravity", { account: "work" });
    expect(started.login?.state).toBe("waiting");
    await p.sendCode("antigravity", { account: "work", code: "example" });
    for (let i = 0; i < 100 && !existsSync(join(b, ".signed")); i++) await Bun.sleep(20);
    expect(existsSync(join(b, ".signed"))).toBe(true);
    expect(existsSync(join(main, ".signed"))).toBe(true);
    const account = await p.finishProvider("antigravity", "work");
    expect(account.status.connected).toBe(true);
  } finally { rmSync(b, { recursive: true, force: true }); }
});

/** Both providers: the login file is there, but the CLI says signed out (a status that is wrong for a moment). */
for (const [kind, file] of [["codex", "auth.json"], ["antigravity", LOGIN_FILES[0]!]] as const) {
  const link = kind === "codex" ? "https://auth.example.test/codex/device\n2. Enter this one-time code (expires in 15 minutes)\n   ABCD-12345" : "Open this URL in a browser to sign in with Google: https://example.test/login";
  const setup = () => {
    const out = join(root, `${kind}-out`), keep = [process.env.AGENTNET_CODEX_BIN, process.env.AGENTNET_ANTIGRAVITY_BIN];
    writeFileSync(out, `#!/bin/sh\ncase "$*" in *status*) exit 1;; esac\nprintf '%s\\n' '${link}'\nsleep 20\n`); chmodSync(out, 0o755);
    process.env[kind === "codex" ? "AGENTNET_CODEX_BIN" : "AGENTNET_ANTIGRAVITY_BIN"] = out;
    return () => { p.stopLogins(); if (keep[0] === undefined) delete process.env.AGENTNET_CODEX_BIN; else process.env.AGENTNET_CODEX_BIN = keep[0]; process.env.AGENTNET_ANTIGRAVITY_BIN = keep[1]; };
  };
  test(`${kind}: Cancel keeps a login that the status missed, also for an account of its own`, async () => {
    const back = setup(), d = accountDir(kind, "work"), login = join(d, file);
    try {
      mkdirSync(dirname(login), { recursive: true }); writeFileSync(login, "made-up");
      expect((await p.startProvider(kind, { account: "work" })).login?.state).toBe("waiting");
      expect((await p.cancelProvider(kind, "work")).login).toBeNull();
      expect(existsSync(login)).toBe(true);
    } finally { back(); rmSync(d, { recursive: true, force: true }); }
  });
  test(`${kind}: Cancel of a new account leaves no folder and no other login changes`, async () => {
    const back = setup(), d = accountDir(kind, "fresh"), other = join(accountDir(kind, "work"), file);
    try {
      mkdirSync(dirname(other), { recursive: true }); writeFileSync(other, "made-up");
      await p.startProvider(kind, { account: "fresh" }); expect(existsSync(d)).toBe(true);
      await p.cancelProvider(kind, "fresh");
      expect(existsSync(d)).toBe(false); expect(existsSync(other)).toBe(true);
    } finally { back(); rmSync(accountDir(kind, "work"), { recursive: true, force: true }); rmSync(d, { recursive: true, force: true }); }
  });
}
test("the main account of a provider without Disconnect is never signed out", async () => {
  const login = join(main, LOGIN_FILES[0]!); mkdirSync(dirname(login), { recursive: true }); writeFileSync(login, "made-up");
  expect(await p.removeProviderAccount("antigravity", "main").catch((e: { status: number }) => e.status)).toBe(409);
  await p.disconnectProvider("antigravity");
  expect(existsSync(login)).toBe(true);
  expect((await p.providerAccounts("antigravity")).find((a) => a.id === "main")).toMatchObject({ removable: false });
});
test("no empty account stays: after a failure, a cancel after it, and a cancel before the first answer", async () => {
  const keep = process.env.AGENTNET_ANTIGRAVITY_BIN, broke = join(root, "broke"), d = accountDir("antigravity", "fresh");
  try {
    writeFileSync(broke, "#!/bin/sh\necho 'no luck'\nexit 1\n"); chmodSync(broke, 0o755); process.env.AGENTNET_ANTIGRAVITY_BIN = broke;
    expect((await p.startProvider("antigravity", { account: "fresh" })).login?.state).toBe("failed"); expect(existsSync(d)).toBe(false);
    await p.cancelProvider("antigravity", "fresh"); expect(existsSync(d)).toBe(false);
    process.env.AGENTNET_ANTIGRAVITY_BIN = bin; // a good CLI: the cancel comes while the start still works
    const start = p.startProvider("antigravity", { account: "fresh" }).catch((e: { status: number }) => e.status);
    await p.cancelProvider("antigravity", "fresh"); await start; expect(existsSync(d)).toBe(false);
    await p.startProvider("antigravity", { account: "fresh" }); // it waits for the owner: no row yet
    expect((await p.providerAccounts("antigravity")).map((a) => a.id)).not.toContain("fresh");
  } finally { p.stopLogins(); if (keep === undefined) delete process.env.AGENTNET_ANTIGRAVITY_BIN; else process.env.AGENTNET_ANTIGRAVITY_BIN = keep; rmSync(d, { recursive: true, force: true }); }
});
