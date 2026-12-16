// AGENT-1311: the boot script reads the account token with the store's read command inside "$(...)": the token is never in the boot
// text. A fake service answers prepare-config; --print-boot prints the boot and stops. No test runs the real `security` tool.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeServer, json } from "./fake";

const REPO = resolve(import.meta.dir, ".."), dirs: string[] = [], servers: { stop(): void }[] = [];
afterAll(() => { servers.forEach((s) => s.stop()); dirs.forEach((d) => rmSync(d, { recursive: true, force: true })); });

async function boot(read: (t: string) => string): Promise<{ text: string; t: string }> {
  const t = realpathSync(mkdtempSync(join(tmpdir(), "an-boot-"))), bin = join(t, "bin"), proj = join(t, "proj"); dirs.push(t);
  for (const d of [bin, proj, join(t, "tmp")]) mkdirSync(d, { recursive: true });
  for (const n of ["tmux", "claude"]) { writeFileSync(join(bin, n), "#!/bin/sh\n"); chmodSync(join(bin, n), 0o755); }
  writeFileSync(join(t, "setup.json"), "{}");
  const s = fakeServer({
    "POST /api/v1/agentnet/spawn": () => json({ token_file: join(t, "bot.token"), agent: "bot#1", name: "bot", boss: "root", model: "opus", state: "starting" }, 201),
    "POST /api/v1/agentnet/agents/bot/prepare-config": () => json({ own: true, work: proj, branch: "", dir: join(t, "cfg"), env: "CLAUDE_CODE_OAUTH_TOKEN", read: read(t), args: [], vars: [], fixed: {} }),
  }); servers.push(s);
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: t, LANG: "en_US.UTF-8", AGENTNET_HOME: join(t, "data"), ARSENAL_DIR: t, TMPDIR: join(t, "tmp"), AGENTNET_URL: `${s.url}/api/v1/agentnet` };
  const p = Bun.spawn([join(REPO, "scripts", "spawn-agent.sh"), "bot", "--project", proj, "--model", "opus", "--job", "J", "--boot-prompt", "Say ready.", "--def", join(t, "setup.json"), "--print-boot"], { env, cwd: REPO, stdout: "pipe", stderr: "pipe" });
  const [text, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  expect(code, err).toBe(0);
  return { text, t };
}

test("keychain: the boot runs security find-generic-password -w inside $(...); no token text in the boot", async () => {
  const cmd = "/usr/bin/security find-generic-password -s agentnet-claude-account -a main -w";
  const { text } = await boot(() => cmd);
  expect(text).toContain(`export CLAUDE_CODE_OAUTH_TOKEN="$(${cmd})"`);
  expect(text).not.toMatch(/tok-|sk-ant/);
});

test("file: the boot line sets the token from the file when it runs; the boot text holds no token", async () => {
  const { text, t } = await boot((t) => `cat '${join(t, "oauth-token")}'`);
  writeFileSync(join(t, "oauth-token"), "tok-test-boot\n", { mode: 0o600 });
  expect(text).not.toContain("tok-test-boot");
  const line = text.split("\n").find((l) => l.startsWith("export CLAUDE_CODE_OAUTH_TOKEN="))!;
  const r = Bun.spawnSync(["/bin/sh", "-c", `${line}; printf %s "$CLAUDE_CODE_OAUTH_TOKEN"`], { env: { PATH: "/usr/bin:/bin" } });
  expect(new TextDecoder().decode(r.stdout)).toBe("tok-test-boot");
});
