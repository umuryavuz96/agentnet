// A stand-in for @playwright/mcp in tests: an MCP server over stdio. Each tools/call answers with the CDP endpoint from its command line,
// whether its env holds the CDP header with a token, and the call. A url with "refused" answers an error, as the gate's refusal does.
const argv = process.argv.slice(2), endpoint = argv[argv.indexOf("--cdp-endpoint") + 1] ?? "";
const auth = (process.env.PLAYWRIGHT_MCP_CDP_HEADERS ?? "").startsWith("Authorization: Bearer ") ? "env" : "none";
const out = (m: object) => process.stdout.write(JSON.stringify(m) + "\n");
let buf = "";
process.stdin.on("data", (d) => {
  buf += d.toString();
  let i; while ((i = buf.indexOf("\n")) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.method === "initialize") out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } } });
    else if (m.method === "tools/call") {
      const url = String(m.params.arguments?.url ?? "");
      if (url.includes("refused")) out({ jsonrpc: "2.0", id: m.id, result: { isError: true, content: [{ type: "text", text: `net::ERR_BLOCKED_BY_CLIENT at ${url}` }] } });
      else out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: JSON.stringify({ endpoint, auth, pid: process.pid, tool: m.params.name, args: m.params.arguments }) }] } });
    } else if (m.id !== undefined) out({ jsonrpc: "2.0", id: m.id, result: {} });
  }
});
