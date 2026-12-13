// Refresh src/net/toolsets/browser-tools.json: the tools/list of a pinned @playwright/mcp, cut to the allow list (the set's snapshot).
// Run: bun scripts/browser-tools.ts [version]. Then run test/toolsets-browser.test.ts: a changed name list fails it on purpose.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const FILE = join(import.meta.dir, "..", "src", "net", "toolsets", "browser-tools.json");
const old = JSON.parse(readFileSync(FILE, "utf8")) as { version: string; note: string; tools: { name: string }[] };
const version = process.argv[2] ?? old.version, allow = old.tools.map((t) => t.name);
const p = Bun.spawn(["npx", "-y", `@playwright/mcp@${version}`, "--cdp-endpoint", "ws://127.0.0.1:9/none"], { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
const send = (m: object) => { p.stdin.write(JSON.stringify(m) + "\n"); void p.stdin.flush(); };
send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agentnet", version: "1" } } });
let buf = ""; const dec = new TextDecoder();
for await (const chunk of p.stdout) {
  buf += dec.decode(chunk);
  let i; while ((i = buf.indexOf("\n")) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.id === 1) { send({ jsonrpc: "2.0", method: "notifications/initialized" }); send({ jsonrpc: "2.0", id: 2, method: "tools/list" }); }
    if (m.id === 2) {
      const all = new Map((m.result.tools as { name: string; description?: string; inputSchema: object; annotations?: { readOnlyHint?: boolean } }[]).map((t) => [t.name, t]));
      const missing = allow.filter((n) => !all.has(n)); if (missing.length) { console.error(`not in ${version}: ${missing.join(", ")}`); process.exit(1); }
      const tools = allow.map((n) => { const t = all.get(n)!; return { name: n, description: t.description ?? "", inputSchema: t.inputSchema, ...(t.annotations?.readOnlyHint ? { readOnly: true } : {}) }; });
      writeFileSync(FILE, JSON.stringify({ version, note: old.note.replace(old.version, version), tools }, null, 1));
      console.log(`${tools.length} tools of @playwright/mcp@${version}`); p.kill(); process.exit(0);
    }
  }
}
