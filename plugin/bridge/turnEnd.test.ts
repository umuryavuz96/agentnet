// AGENT-1265: the TurnEnded dedup key is per turn and never one optional field (agy repeats executionNum 0 every turn).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runHook } from "./hook";

const fx = (p: string, n: string) => JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "test", "fixtures", "hooks", p, `${n}.json`), "utf8"));
let SESSION = "";
/** The service: GET /agents answers the open turn (null: none); POST /events is recorded. */
function world(open: string | null, others: any[] = []) {
  const posts: { type: string; dedup: string }[] = [];
  const fetch = (async (url: string, init: any = {}) => {
    const path = new URL(url).pathname.replace("/api/v1/agentnet", "");
    if (path === "/agents") return new Response(JSON.stringify({ agents: [...others, { session: SESSION, turn: open ? { id: open } : null }] }));
    if (path === "/events") for (const e of JSON.parse(init.body).events) posts.push({ type: e.type, dedup: e.dedup });
    if (path.startsWith("/poll")) return new Response(JSON.stringify({ messages: [] }));
    return new Response("{}");
  }) as unknown as typeof globalThis.fetch;
  return { posts, deps: { fetch, url: "http://127.0.0.1:1/api/v1/agentnet", token: "t", ppid: 1, claim: () => true, unclaim: () => {} } };
}
const ended = async (provider: "codex" | "gemini" | "antigravity", ev: any, open: string | null, others: any[] = []) => {
  const w = world(open, others);
  SESSION = String(ev.session_id ?? ev.conversationId ?? "");
  await runHook(provider, ev, w.deps);
  return w.posts.filter((p) => p.type === "TurnEnded").map((p) => p.dedup);
};
const noKey = (ev: any, k: string) => { const c = { ...ev }; delete c[k]; return c; };

const cases: { name: string; provider: "codex" | "gemini" | "antigravity"; stop: any }[] = [
  { name: "antigravity", provider: "antigravity", stop: { hookEventName: "Stop", conversationId: "c-1", executionNum: 0, continuationActive: false, modelName: "m", cwd: "/w" } },
  { name: "gemini without timestamp", provider: "gemini", stop: noKey(fx("gemini", "AfterAgent"), "timestamp") },
  { name: "codex without turn_id", provider: "codex", stop: noKey(fx("codex", "Stop"), "turn_id") },
];

describe("TurnEnded key per turn", () => {
  for (const c of cases) {
    test(`${c.name}: two Stops of one conversation give two keys; a retry gives the same key`, async () => {
      const t1 = await ended(c.provider, c.stop, "turn-1"), t2 = await ended(c.provider, c.stop, "turn-2"), retry = await ended(c.provider, c.stop, "turn-1");
      expect(t1.length).toBe(1);
      expect(t2.length).toBe(1);
      expect(t1[0]).not.toBe(t2[0]);
      expect(retry).toEqual(t1);
    });
    test(`${c.name}: no open turn and no field still gives a key that is not a constant`, async () => {
      const a = await ended(c.provider, c.stop, null);
      await new Promise((r) => setTimeout(r, 3));
      const b = await ended(c.provider, c.stop, null);
      expect(a[0]).not.toBe(b[0]);
    });
  }
  test("a payload turn id still wins (codex turn_id, gemini timestamp)", async () => {
    const cx = fx("codex", "Stop"), gm = fx("gemini", "AfterAgent");
    expect(await ended("codex", cx, "other")).toEqual([`turn:${cx.session_id}:${cx.turn_id}:end`]);
    expect(await ended("gemini", gm, "other")).toEqual([`turn:${gm.session_id}:${gm.timestamp}:end`]);
  });
  test("a director's list holds many agents: the row of this session gives the turn, whatever its place", async () => {
    const stranger = { session: "other-session", turn: { id: "stranger-turn" } };
    for (const c of cases) {
      const first = await ended(c.provider, c.stop, "mine", [stranger]), last = await ended(c.provider, c.stop, "mine", []);
      expect(first).toEqual(last);
      expect(first[0]).toContain("mine");
      expect(first[0]).not.toContain("stranger-turn");
    }
  });
});
