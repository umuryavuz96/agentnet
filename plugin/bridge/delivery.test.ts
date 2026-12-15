import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runHook } from "./hook";

type Call = { method: string; path: string; body: any };
const fx = (p: string, ev: string) => JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "test", "fixtures", "hooks", p, `${ev}.json`), "utf8"));

/** A stub service: GET /poll answers the queue in order (then nothing waits); POST /ack is recorded, or fails when `ackDown`. */
function service(polls: any[], o: { ackDown?: boolean; pollDown?: boolean } = {}) {
  const calls: Call[] = [];
  const seen = new Set<string>();
  const queue = [...polls];
  const fetch = (async (url: string, init: any = {}) => {
    const u = new URL(url), path = u.pathname.replace("/api/v1/agentnet", "");
    calls.push({ method: init.method ?? "GET", path: path + u.search, body: init.body ? JSON.parse(init.body) : undefined });
    if (path === "/poll") { if (o.pollDown) throw new Error("down"); return new Response(JSON.stringify(queue.shift() ?? { messages: [], text: null })); }
    if (path === "/ack") { if (o.ackDown) throw new Error("down"); return new Response(JSON.stringify({ acked: [] })); }
    return new Response("{}");
  }) as unknown as typeof globalThis.fetch;
  const claim = (k: string) => !seen.has(k) && !!seen.add(k), unclaim = (k: string) => { seen.delete(k); };
  return { calls, claim, deps: { fetch, claim, unclaim, url: "http://127.0.0.1:1/api/v1/agentnet", token: "tok", ppid: 1 } };
}
const MSG = { messages: [{ id: 7 }, { id: 9 }], text: "Message from agent x:\nbuild is green" };
const acks = (calls: Call[]) => calls.filter((c) => c.path === "/ack").map((c) => c.body);
const polls = (calls: Call[]) => calls.filter((c) => c.path.startsWith("/poll")).map((c) => c.path);

describe("busy turn: additionalContext", () => {
  for (const [p, ev] of [["codex", "PostToolUse"], ["codex", "UserPromptSubmit"], ["gemini", "AfterTool"], ["gemini", "BeforeAgent"]] as const) {
    test(`${p} ${ev}: prints the text, acks the ids after the print`, async () => {
      const s = service([MSG]);
      const r = await runHook(p, fx(p, ev), s.deps);
      expect(JSON.parse(r.out)).toEqual({ hookSpecificOutput: { hookEventName: ev, additionalContext: MSG.text } });
      expect(r.exit).toBe(0);
      expect(polls(s.calls)).toEqual(["/poll?wait=0"]);
      expect(acks(s.calls)).toEqual([]); // nothing is acked before the caller has printed
      await r.after!();
      expect(acks(s.calls)).toEqual([{ ids: [7, 9] }]);
    });
  }

  test("nothing waits: no output, no ack", async () => {
    const s = service([]);
    const r = await runHook("codex", fx("codex", "PostToolUse"), s.deps);
    expect(r).toEqual({ out: "", exit: 0 });
    expect(acks(s.calls)).toEqual([]);
  });

  test("owner chat text is marked as the owner's words and needs no ack", async () => {
    const s = service([{ messages: [], text: null, owner: [{ nonce: "n1", text: "stop the deploy" }, { nonce: "n2", text: "and tell me" }] }]);
    const r = await runHook("gemini", fx("gemini", "BeforeAgent"), s.deps);
    expect(JSON.parse(r.out).hookSpecificOutput.additionalContext).toBe("Message from the owner via agentnet: stop the deploy\n\nMessage from the owner via agentnet: and tell me");
    expect(r.after).toBeUndefined();
  });

  test("answers to the owner's questions are delivered and acked as answers", async () => {
    const s = service([{ messages: [], text: null, answers: [{ id: 3, text: "The owner chose: yes" }] }]);
    const r = await runHook("codex", fx("codex", "PostToolUse"), s.deps);
    expect(JSON.parse(r.out).hookSpecificOutput.additionalContext).toBe("The owner chose: yes");
    await r.after!();
    expect(acks(s.calls)).toEqual([{ ids: [], answers: [3] }]);
  });

  test("messages, owner text and answers go in one text, in that order", async () => {
    const s = service([{ ...MSG, owner: [{ text: "hello" }], answers: [{ id: 3, text: "yes" }] }]);
    const r = await runHook("codex", fx("codex", "UserPromptSubmit"), s.deps);
    expect(JSON.parse(r.out).hookSpecificOutput.additionalContext).toBe(`${MSG.text}\n\nMessage from the owner via agentnet: hello\n\nyes`);
    await r.after!();
    expect(acks(s.calls)).toEqual([{ ids: [7, 9], answers: [3] }]);
  });

  test("a service that is down gives an empty answer and exit 0", async () => {
    const s = service([], { pollDown: true });
    expect(await runHook("codex", fx("codex", "PostToolUse"), s.deps)).toEqual({ out: "", exit: 0 });
  });

  test("the events still go out before the poll", async () => {
    const s = service([]);
    await runHook("codex", fx("codex", "PostToolUse"), s.deps);
    expect(s.calls.map((c) => c.path)).toEqual(["/events", "/poll?wait=0"]);
  });
});

describe("turn end: block", () => {
  for (const [p, ev] of [["codex", "Stop"], ["gemini", "AfterAgent"]] as const) {
    test(`${p} ${ev}: a waiting message blocks the stop with the text, then acks`, async () => {
      const s = service([MSG]);
      const r = await runHook(p, fx(p, ev), s.deps);
      expect(JSON.parse(r.out)).toEqual({ decision: "block", reason: MSG.text });
      await r.after!();
      expect(acks(s.calls)).toEqual([{ ids: [7, 9] }]);
    });
    test(`${p} ${ev}: stop_hook_active true prints nothing, does not poll or ack`, async () => {
      const s = service([MSG]);
      const r = await runHook(p, { ...fx(p, ev), stop_hook_active: true }, s.deps);
      expect(r).toEqual({ out: "", exit: 0 });
      expect(polls(s.calls)).toEqual([]);
      expect(acks(s.calls)).toEqual([]);
    });
    test(`${p} ${ev}: nothing waits, the turn ends`, async () => {
      const s = service([]);
      expect(await runHook(p, fx(p, ev), s.deps)).toEqual({ out: "", exit: 0 });
    });
  }
});

describe("no double delivery", () => {
  test("a failed ack: the message comes again, is not printed again, and is acked again", async () => {
    const down = service([MSG, MSG], { ackDown: true });
    const first = await runHook("codex", fx("codex", "PostToolUse"), down.deps);
    expect(first.out).not.toBe("");
    await first.after!(); // the ack fails: swallowed, exit stays 0
    const second = await runHook("codex", fx("codex", "UserPromptSubmit"), { ...down.deps }); // same claims
    expect(second.out).toBe("");
    await second.after!();
    expect(acks(down.calls)).toEqual([{ ids: [7, 9] }, { ids: [7, 9] }]);
  });

  test("two hooks poll at once and get the same message: one prints it", async () => {
    const s = service([MSG, MSG]);
    const [a, b] = await Promise.all([runHook("codex", fx("codex", "PostToolUse"), s.deps), runHook("codex", fx("codex", "UserPromptSubmit"), s.deps)]);
    expect([a.out, b.out].filter(Boolean).length).toBe(1);
  });

  test("only the unclaimed ids of a mixed answer are printed", async () => {
    const s = service([{ messages: [{ id: 7 }], text: "old" }, { messages: [{ id: 7 }, { id: 11 }], text: "old\n\nnew" }]);
    await runHook("codex", fx("codex", "PostToolUse"), s.deps);
    const r = await runHook("codex", fx("codex", "PostToolUse"), s.deps);
    expect(r.out).toBe(""); // the text is one string: a batch with a claimed id is not printed, so 7 is never doubled
    await r.after!();
    expect(acks(s.calls)).toEqual([{ ids: [7] }]); // 7 is acked again; 11 stays queued and comes alone on the next poll
    expect(s.claim("m:11")).toBe(true); // 11 was released, not claimed
  });
});
