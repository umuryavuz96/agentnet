#!/usr/bin/env bun
// A fake `codex` for the X2/X3 tests: logs argv and the env it reads to $FAKE_CODEX_LOG (one JSON line per run), answers the plugin
// commands and `app-server hooks/list` as the real CLI does, and `queue` with exit 0 (or 1 when $FAKE_CODEX_QUEUE_FAIL is set).
import { appendFileSync } from "node:fs";
const a = process.argv.slice(2);
if (process.env.FAKE_CODEX_LOG) appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ args: a, codexHome: process.env.CODEX_HOME, url: process.env.AGENTNET_URL }) + "\n");
if (a[0] === "plugin" && a[1] === "add" && process.env.FAKE_CODEX_SLOW) await Bun.sleep(Number(process.env.FAKE_CODEX_SLOW)); // a slow install: two at once would overlap
if (a[0] === "queue" && process.env.FAKE_CODEX_QUEUE_FAIL) { console.error("no daemon"); process.exit(1); }
if (a[0] === "app-server") {
  const send = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");
  let buf = "";
  for await (const chunk of process.stdin) {
    buf += chunk; let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      if (m.method === "initialize") send({ id: m.id, result: {} });
      if (m.method === "hooks/list") send({ id: m.id, result: { data: [{ cwd: m.params.cwds[0], hooks: [
        { key: "agentnet@agentnet-local:hooks/hooks.json:session_start:0:0", source: "plugin", pluginId: "agentnet@agentnet-local", currentHash: "sha256:aa/sha256:bb", trustStatus: "untrusted" },
      ] }] } });
    }
  }
}
