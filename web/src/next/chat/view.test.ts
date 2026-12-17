import { describe, expect, test } from "bun:test";
import type { FeedItem, Row } from "../../chatFeed";
import type { AgentRow } from "../../net";
import { answersAfter, closedCover, dayLabel, latestPill, modelFamily, openQuestions, askedQuestions, answeredList, typedReplies, rowOf, stateWord, liveLine, emptyWords, emptyState, needsMore, runPending, queuedWhy, showWait, pillSince } from "./view";
import { directorState } from "../../director";
directorState.hello = "root"; // the hello frame names the director (src/net/roles.ts)

const agent = (over: Partial<AgentRow> = {}) => ({ id: "web#1", name: "web", life: "live", state: "idle", stateSince: 0, ...over }) as AgentRow;
const run = (running: boolean): Row => ({ key: "w", at: 10, type: "work", steps: 1, thoughts: 0, failed: 0, running, ms: 0,
  items: [{ id: "1", ts: 20, kind: "step", status: running ? "running" : "ok", title: "Run tests" }] });
const reply: Row = { key: "a", at: 30, type: "assistant", text: "done" };
const prompt = (state: "sending" | "sent" | "shown"): Row => ({ key: "o", at: 40, type: "owner", text: "and this", state });

describe("header words", () => {
  test("state", () => {
    expect(stateWord(agent({ state: "working" }), 23_000)).toEqual({ text: "Working", tone: "on", for: "23 s" });
    expect(stateWord(agent({ state: "waiting" }), 0).text).toBe("Needs you");
    expect(stateWord(agent({ life: "starting" }), 0).text).toBe("Starting");
    expect(stateWord(agent({ state: "blocked" }), 0).tone).toBe("bad");
    expect(stateWord(agent(), 0).text).toBe("Idle");
    expect(stateWord(agent({ life: "failed" }), 0).text).toBe("Failed"); // the same word as its card
    expect(stateWord(undefined, 0).text).toBe("Closed");
  });
  test("waiting on background work", () => {
    expect(stateWord(agent({ state: "working", waitingOn: "Waiting on 2 shells" }), 23_000)).toEqual({ text: "Waiting on 2 shells", tone: "on", for: "23 s" });
  });
  test("a message on its way says Working from its click until the service delivers (G568 round 2)", () => {
    expect(stateWord(agent(), 5_000, null, 1_000)).toEqual({ text: "Working", tone: "on", for: "4 s" });
    expect(stateWord(agent(), 5_000, null, null).text).toBe("Idle");
  });
  test("the pill holds Working from the click across the send's answer, until the activity or the row speaks (G576)", () => {
    const row = (state: "sending" | "sent" | "shown" | "failed"): Row => ({ key: "o", at: 1_000, type: "owner", text: "hi", state, nonce: "n" });
    for (const s of ["sending", "sent"] as const) expect(pillSince([row(s)], () => false)).toBe(1_000);
    for (const s of ["shown", "failed"] as const) expect(pillSince([row(s)], () => false)).toBeNull();
    expect(pillSince([row("sent")], () => true)).toBeNull();
    // the model's step came before the row's "working": still Working
    expect(stateWord(agent(), 5_000, { kind: "think", text: "Thinking", since: 4_000 }).text).toBe("Working");
    // the turn ran and ended after the send: the send is not on its way any more
    expect(stateWord(agent({ stateSince: 2_000 }), 5_000, null, 1_000).text).toBe("Idle");
  });
  test("a prompt hook runs before the turn starts: the state says Working, as the activity line says the hook (G567)", () => {
    const hook = { text: "Hook: Prompt triage", since: 1_000, hook: { event: "UserPromptSubmit", names: ["Prompt triage"] } };
    expect(stateWord(agent(), 5_000, hook)).toEqual({ text: "Working", tone: "on", for: "4 s" });
    expect(stateWord(agent(), 5_000, null).text).toBe("Idle");
    expect(stateWord(agent({ state: "waiting" }), 5_000, hook).text).toBe("Needs you");
  });
  test("a taken prompt with no hook stands until its turn: the state says Working from delivery (G567 round 2)", () => {
    expect(stateWord(agent(), 5_000, { kind: "send", text: "Sending", since: 1_000, turn: true })).toEqual({ text: "Working", tone: "on", for: "4 s" });
  });
  test("a line that stands until the turn shows at once; a hook over another line waits SHOW_MS (G567 round 2)", () => {
    const hook = { text: "Hook: Prompt triage", since: 1_000, hook: { event: "UserPromptSubmit", names: ["Prompt triage"] } };
    expect(showWait({ ...hook, turn: true }, 1_050)).toBe(0);
    expect(showWait(hook, 1_050)).toBe(250);
    expect(showWait({ text: "Thinking", since: 1_000 }, 1_050)).toBe(0);
  });
  test("model family", () => {
    expect([modelFamily("claude-sonnet-5-5"), modelFamily("opus[1m]"), modelFamily(null)]).toEqual(["sonnet", "opus", ""]);
  });
  test("the live row of a name wins", () => {
    const rows = { "web#1": agent({ life: "gone" }), "web#2": agent({ id: "web#2" }) };
    expect(rowOf(rows, "web")!.id).toBe("web#2");
    expect(rowOf({ "web#1": agent({ life: "failed" }), "web#2": agent({ id: "web#2" }) }, "web")!.id).toBe("web#2"); // a refused start, then a good one
  });
  test("a window covers a closed agent only once the stream knows the agents", () => {
    expect(closedCover(true, { a: agent({ life: "gone" }) }, "web")).toBe(true);
    expect(closedCover(true, {}, "web")).toBe(false);
    expect(closedCover(false, { a: agent({ life: "gone" }) }, "web")).toBe(false);
    expect(closedCover(true, { a: agent() }, "web")).toBe(false);
  });
});

describe("feed words", () => {
  test("day lines", () => {
    const now = new Date(2026, 10, 24, 12).getTime();
    expect(dayLabel(now, now)).toBe("Today, 24 Nov");
    expect(dayLabel(new Date(2026, 10, 23, 23).getTime(), now)).toBe("Yesterday, 23 Nov");
    expect(dayLabel(new Date(2026, 10, 20).getTime(), now)).toBe("Friday, 20 Nov");
  });
  test("a reply is answered by the owner's next prompt", () => {
    const rows: Row[] = [{ key: "a", at: 0, type: "assistant", text: "?" }, { key: "o", at: 1, type: "owner", text: "yes", state: "shown" }, { key: "b", at: 2, type: "assistant", text: "ok" }];
    expect([...answersAfter(rows)]).toEqual([["b", null], ["a", "yes"]]);
  });
  test("pill", () => { expect([latestPill(0), latestPill(1), latestPill(4)]).toEqual(["Latest", "1 new message", "4 new messages"]); });
});

test("an empty chat says why it is empty, and never asks to write to a retired agent", () => {
  expect(emptyWords(false, "next-c", false).line).toBe("Write below to message next-c.");
  expect(emptyWords(false, "example-bot", true).line).toBe("example-bot is retired and left no messages.");
  expect(emptyWords(false, "root", true).line).toBe("Write below to message root.");
  expect(emptyWords(true, "example-bot", true).title).toBe("No terminal activity yet");
});

describe("one live indicator", () => {
  const line = (rows: Row[], over: Partial<Parameters<typeof liveLine>[1]> = {}) => liveLine(rows, { activity: null, sending: null, working: true, gone: false, ...over });
  const act = (kind: string | undefined, text: string) => ({ activity: { kind, text, since: 5 } });
  test("a running tool run is the indicator: the line does not repeat its call, the model's step or the silence", () => {
    for (const kind of ["tool", "think", "write", "prepare"]) expect(line([run(true)], act(kind, "Running Bash"))).toBeNull();
    expect(line([run(true)])).toBeNull();
  });
  test("it stays the indicator under a queued or sent prompt", () => {
    for (const state of ["sending", "sent"] as const) {
      expect(line([run(true), prompt(state)], act("tool", "Running Bash"))).toBeNull();
      expect(line([run(true), prompt(state)])).toBeNull();
    }
  });
  test("what the run cannot show stays on the line, without a second net mark", () => {
    expect(line([run(true)], act("hook", "Hook: Triage"))).toEqual({ text: "Hook: Triage", since: 5, mark: false });
    expect(line([run(true)], act("compact", "Compacting conversation"))).toEqual({ text: "Compacting conversation", since: 5, mark: false });
    expect(line([run(true)], act(undefined, "Waiting for your OK: Bash"))).toEqual({ text: "Waiting for your OK: Bash", since: 5, mark: false });
    expect(line([run(true), prompt("sending")], { ...act("tool", "Running Bash"), sending: 40 })).toEqual({ text: "Sending", since: 40, mark: false });
  });
  test("with no running run on screen the line shows all of it, with its mark", () => {
    for (const kind of ["tool", "think", "write", "prepare", "hook", "compact"]) expect(line([run(false)], { ...act(kind, "x"), working: false })).toEqual(["tool", "think", "prepare"].includes(kind) ? null : { text: "x", since: 5, mark: true });
    expect(line([run(false)], act("write", "Writing the reply"))).toEqual({ text: "Writing the reply", since: 5, mark: true });
    expect(line([prompt("sending")], { sending: 40, working: false })).toEqual({ text: "Sending", since: 40, mark: true });
  });
  test("a run left running before a reply or a taken prompt is not live", () => {
    expect(line([run(true), reply], act("think", "Thinking"))?.text).toBe("Thinking");
    expect(line([run(true), prompt("shown")], act("think", "Thinking"))?.text).toBe("Thinking");
    expect(line([run(true), prompt("shown")])?.text).toBe("Thinking");
  });
  test("a working agent with nothing on screen still shows", () => {
    expect(line([])).toEqual({ text: "Working", since: 0, mark: true });
    expect(line([prompt("shown")])).toEqual({ text: "Thinking", since: 40, mark: true });
  });
  test("nothing to say: after a reply, an idle agent, a closed one", () => {
    expect(line([reply])).toBeNull();
    expect(line([run(false)], { working: false })).toBeNull();
    expect(line([run(false)], { ...act("hook", "x"), gone: true })).toBeNull();
  });
});

describe("the step between two calls belongs to the run box", () => {
  const now = (over: Partial<Parameters<typeof runPending>[1]> = {}) => ({ activity: null, sending: null, working: true, gone: false, ...over });
  const act = (kind: string, text: string) => now({ activity: { kind, text, since: 5 } });
  const done = run(false);
  test("a call being written or thought about is the finished run's pending row, and the line is hidden", () => {
    for (const [kind, text] of [["prepare", "Preparing Atlassian_MCP · searchJiraIssuesUsingJql"], ["think", "Thinking"], ["tool", "Running Bash"]] as const) {
      expect(runPending([done], act(kind, text))).toEqual({ key: done.key, kind, text, since: 5 });
      expect(liveLine([done], act(kind, text))).toBeNull();
    }
  });
  test("a silent working agent thinks in the box, with no count of its own", () => {
    expect(runPending([done], now())).toEqual({ key: done.key, kind: "think", text: "Thinking", since: 0 });
    expect(liveLine([done], now())).toBeNull();
  });
  test("a hook between two calls stays on the line under the box, without a second net mark", () => {
    expect(runPending([done], act("hook", "Hook: Triage"))?.text).toBe("Thinking");
    expect(liveLine([done], act("hook", "Hook: Triage"))).toEqual({ text: "Hook: Triage", since: 5, mark: false });
  });
  test("a queued prompt leaves the box live", () => {
    for (const state of ["sending", "sent"] as const) expect(runPending([done, prompt(state)], act("prepare", "Preparing Bash"))?.key).toBe(done.key);
  });
  test("a reply, a taken prompt, a note, the reply being written, an ended turn or a closed agent end it", () => {
    const note: Row = { key: "d:1", at: 30, type: "note", text: "message #1 delivered" };
    for (const rows of [[done, reply], [done, prompt("shown")], [done, note], [], [run(true)]]) expect(runPending(rows, act("think", "Thinking"))).toBeNull();
    expect(runPending([done], act("write", "Writing the reply"))).toBeNull();
    expect(runPending([done], now({ working: false }))).toBeNull();
    expect(runPending([done], { ...act("think", "Thinking"), gone: true })).toBeNull();
  });
});

describe("open questions", () => {
  const reply = (id: string, text: string): FeedItem => ({ id, ts: 1, kind: "assistant", text });
  const ask = (prompt: string) => "```ui\n" + JSON.stringify({ type: "choices", prompt, options: ["Yes", "No"] }) + "\n```";
  test("oldest first, numbered per reply; an answered one leaves", () => {
    const items = [reply("a", `${ask("One?")}\ntext\n${ask("Two?")}`), reply("b", ask("Three?"))];
    expect(openQuestions(items, {}).map((q) => [q.qid, q.title])).toEqual([["a/0", "One?"], ["a/1", "Two?"], ["b/0", "Three?"]]);
    expect(openQuestions(items, { "a/1": "Yes", "b/0": "No" }).map((q) => q.qid)).toEqual(["a/0"]);
  });
  test("a message of the owner's closes what was asked before it", () => {
    expect(openQuestions([reply("a", ask("One?")), { id: "o", ts: 2, kind: "owner", text: "later" }, reply("b", ask("Two?"))], {}).map((q) => q.qid)).toEqual(["b/0"]);
  });
  test("with no prompt, the line over the block asks it", () => {
    const text = "Done.\n\n**Deploy now?**\n\n```ui\n{\"type\":\"choices\",\"options\":[\"Yes\"]}\n```";
    expect(openQuestions([reply("a", text)], {})[0]!.title).toBe("Deploy now?");
  });
});

describe("the Questions panel", () => {
  const ask = "```ui\n" + JSON.stringify({ type: "choices", prompt: "Deploy?", options: [{ label: "Yes", send: "Yes, deploy" }, "No"] }) + "\n```";
  const items: FeedItem[] = [{ id: "a", ts: 10, kind: "assistant", text: ask }];
  const kept = (qid: string, answer: string, at: number) => ({ qid, question: "Deploy?", answer, at });
  test("an asked question keeps its reply and time, also once the owner wrote", () => {
    const q = askedQuestions([...items, { id: "o", ts: 20, kind: "owner", text: "later" }]).get("a/0")!;
    expect([q.item, q.at, q.title]).toEqual(["a", 10, "Deploy?"]);
  });
  test("answered: newest first, without review drafts; one just sent shows until the service lists it", () => {
    const list = answeredList([kept("a/0", "No", 20), kept("a/50", "Post it", 30)], [kept("a/0", "No", 19), kept("b/0", "Later", 40)]);
    expect(list.map((a) => [a.qid, a.at])).toEqual([["b/0", 40], ["a/0", 20]]);
  });
  test("only an answer in the owner's own words shows as a reply, under the last row before it", () => {
    const rows: Row[] = [{ key: "a:a", at: 10, type: "assistant", text: ask }, { key: "a:b", at: 50, type: "assistant", text: "ok" }];
    const asked = askedQuestions(items);
    expect(typedReplies(rows, asked, [kept("a/0", "Yes, deploy", 20)]).size).toBe(0);
    expect(typedReplies(rows, asked, [kept("a/0", "After lunch", 20)]).get("a:a")!.map((a) => a.answer)).toEqual(["After lunch"]);
    expect(typedReplies(rows, asked, [kept("a/0", "After lunch", 5), kept("x/0", "Unknown", 20)]).size).toBe(0);
  });
});

describe("queuedWhy: why a prompt waits in the queue", () => {
  test("says what runs, a hook by its name, else only that the agent is in a turn", () => {
    expect(queuedWhy("root", null)).toBe("Queued");
    expect(queuedWhy("root", { kind: "tool", text: "Running Bash", since: 1 })).toBe("Queued · Running Bash");
    expect(queuedWhy("root", { kind: "hook", text: "Hook: triage", since: 1, hook: { event: "UserPromptSubmit", names: ["triage", "example-notes"] } })).toBe("Queued · hook triage +1");
  });
});

test("no empty words while the chat loads or while a turn runs", () => {
  expect(emptyState(false, 0, false)).toBe("wait"); // the service has not answered: only the 3 s timer said loaded
  expect(emptyState(true, 0, true)).toBe("wait"); // a turn runs: its live line speaks
  expect(emptyState(true, 0, false)).toBe("empty");
  expect(emptyState(true, 3, false)).toBe("none");
});
test("a short list asks for the older page by itself", () => {
  expect(needsMore(600, 800)).toBe(true);
  expect(needsMore(2000, 800)).toBe(false);
});
