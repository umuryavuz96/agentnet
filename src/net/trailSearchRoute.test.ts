// Bug (bench r3): trail_search answered `[1] ? ? · note: <file>` with no note text. Through the real route, with real note files.
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-trs-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
const st = await import("./store");
const rt = await import("./routes");
const { trailsDir, reindex } = await import("./trails");
type Env = import("../core/http").Env;
const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
useDatabase(new Database(":memory:")); st._reset();
const tok = rt.createAgent({ name: "worker-1", by: "t" }).token;
const search = async (query: string) => (await app.request("/api/v1/agentnet/trail/search", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify({ query }) })).json() as Promise<{ text: string; hits: string[] }>;
mkdirSync(trailsDir(), { recursive: true });
// the index refreshes at most every few seconds: seed every note before the first search
writeFileSync(join(trailsDir(), "2026-12-02-fixer-7-port-in-use.md"), "---\ntask: Server fails to start when port in use\nagent: fixer-7\ndate: 2026-12-02\nrepo: /nowhere\n---\n## Goal\nQzkka startup port clash\n\n## Result\nQZKKA-ANSWER fixed by retry\n");
writeFileSync(join(trailsDir(), "plain-note.md"), "## Goal\nWmbtzq plainnote gotcha\n\n## Result\nWMBTZQ-ANSWER use the second socket\n");

await reindex(undefined, true);
describe("trail_search note text", () => {
  test("a note with front matter (as writeNote writes it) comes back in full", async () => {
    const r = await search("qzkka startup port clash");
    expect(r.hits[0]).toBe("note:2026-12-02-fixer-7-port-in-use.md");
    expect(r.text).toContain("Top note in full:"); expect(r.text).toContain("QZKKA-ANSWER fixed by retry");
  });
  test("a note without front matter (shows as '? ?') still returns its text", async () => {
    const r = await search("wmbtzq plainnote gotcha");
    expect(r.text).toContain("WMBTZQ-ANSWER use the second socket");
  });
});
