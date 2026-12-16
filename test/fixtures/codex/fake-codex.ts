#!/usr/bin/env bun
// A fake `codex` for the X2/X3 tests: logs argv and the env it reads to $FAKE_CODEX_LOG (one JSON line per run), answers the plugin
// commands and `app-server hooks/list` as the real CLI does, and `queue` with exit 0 (or 1 when $FAKE_CODEX_QUEUE_FAIL is set).
import { appendFileSync, existsSync, readFileSync } from "node:fs";
const a = process.argv.slice(2);
if (process.env.FAKE_CODEX_LOG) appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ args: a, codexHome: process.env.CODEX_HOME, url: process.env.AGENTNET_URL }) + "\n");
if (a[0] === "plugin" && a[1] === "add" && process.env.FAKE_CODEX_SLOW) await Bun.sleep(Number(process.env.FAKE_CODEX_SLOW)); // a slow install: two at once would overlap
// plugin add <id>: the id is kept in $CODEX_HOME/.fake-plugins, and hooks/list answers one hook for each plugin added (the bridge's own when none).
if (a[0] === "plugin" && a[1] === "add" && process.env.CODEX_HOME && a[2]) appendFileSync(process.env.CODEX_HOME + "/.fake-plugins", a[2] + "\n");
if (a[0] === "queue" && process.env.FAKE_CODEX_QUEUE_FAIL) { console.error("no daemon"); process.exit(1); }
if (a[0] === "app-server") {
  const send = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");
  let buf = "";
  for await (const chunk of process.stdin) {
    buf += chunk; let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      if (m.method === "initialize") send({ id: m.id, result: {} });
      if (m.method === "hooks/list") {
        const f = (process.env.CODEX_HOME ?? "") + "/.fake-plugins", ids = existsSync(f) ? [...new Set(readFileSync(f, "utf8").trim().split("\n"))] : ["agentnet@agentnet-local"];
        send({ id: m.id, result: { data: [{ cwd: m.params.cwds[0], hooks: ids.map((id, n) => (
          { key: `${id}:hooks/hooks.json:session_start:0:0`, source: "plugin", pluginId: id, currentHash: `sha256:a${n}/sha256:b${n}`, trustStatus: "untrusted" })) }] } });
      }
    }
  }
}
