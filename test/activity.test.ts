// The chat's activity line on the server: the plugin's spans, the words they become, and the hook found running.
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-act-"));
const { activityOf, clearActivity, configuredFor, hooksOnce, lineOf, mapHookOf, onActivity, promptDropped, promptTaken, runningHooks, setActivity, under } = await import("../src/net/activity");
type Span = import("../src/net/activity").Span;

const none = () => [] as string[];
const span = (id: string, kind: Span["kind"], since: number, more: Partial<Span> = {}): Span => ({ id, kind, since, ...more });
const HOOKS = [
  { event: "UserPromptSubmit", command: 'python3 "/opt/an/hooks/triage.py"', name: "Triage each prompt", avgMs: 4100 },
  { event: "UserPromptSubmit", command: "python3 /opt/an/hooks/quick.py", name: "Quick one", avgMs: 20 },
  { event: "Stop", command: "sleep 4; echo done", name: "Custom hook" },
];

describe("the words", () => {
  const words = (...s: Span[]) => lineOf(s, none)?.text;
  test("nothing open: no line", () => expect(lineOf([], none)).toBeNull());
  test("the span that started last speaks, with its own start", () => {
    expect(lineOf([span("model", "think", 5), span("tool:1", "tool", 9, { tool: "Bash" })], none)).toEqual({ kind: "tool", text: "Running Bash", since: 9 });
  });
  test("thinking, writing, preparing, compacting", () => {
    expect(words(span("m", "think", 1))).toBe("Thinking");
    expect(words(span("m", "write", 1))).toBe("Writing the reply");
    expect(words(span("m", "prepare", 1, { tool: "Edit" }))).toBe("Preparing Edit");
    expect(words(span("c", "compact", 1))).toBe("Compacting conversation");
  });
  test("one file by name, several by their count, other tools together", () => {
    const read = (n: number) => span(`tool:${n}`, "tool", n, { tool: "Read", file: `f${n}.ts` });
    expect(words(read(1))).toBe("Reading f1.ts");
    expect(words(read(1), read(2), read(3))).toBe("Reading 3 files");
    expect(words(span("a", "tool", 1, { tool: "Bash" }), span("b", "tool", 2, { tool: "Bash" }))).toBe("Running 2 tools");
  });
  test("a hook by name when it is found running, else by its event", () => {
    const s = span("hook:1", "hook", 1, { event: "UserPromptSubmit" });
    expect(lineOf([s], () => ["Triage each prompt"])?.text).toBe("Hook: Triage each prompt");
    expect(lineOf([s], () => ["Triage each prompt", "Quick one"])?.text).toBe("Hook: Triage each prompt +1");
    expect(words(s)).toBe("Running UserPromptSubmit hooks");
  });
});

describe("which hook runs", () => {
  const ps = "  10     1 claude\n  11    10 /bin/sh -c python3 \"/opt/an/hooks/triage.py\"\n  12    11 python3 /opt/an/hooks/triage.py\n  20     1 python3 /opt/an/hooks/quick.py\n";
  test("only the processes under the agent's own Claude Code count", () => {
    expect(under(ps, 10).length).toBe(2);
    expect(runningHooks("UserPromptSubmit", under(ps, 10), HOOKS)).toEqual(["Triage each prompt"]);
  });
  test("a command that sets its environment first is known by its script", () => {
    const hook = [{ event: "UserPromptSubmit", command: 'AN_BIN="/opt/an/bin/agentnet" python3 "/opt/an/hooks/triage.py"', name: "Triage each prompt" }];
    expect(runningHooks("UserPromptSubmit", under(ps, 10), hook)).toEqual(["Triage each prompt"]);
  });
  test("the usually slowest comes first; an inline command is known by its text; another event's hook is not named", () => {
    expect(runningHooks("UserPromptSubmit", ["python3 /opt/an/hooks/quick.py", "python3 /opt/an/hooks/triage.py"], HOOKS)).toEqual(["Triage each prompt", "Quick one"]);
    expect(runningHooks("Stop", ["/bin/sh -c sleep 4; echo done"], HOOKS)).toEqual(["Custom hook"]);
    expect(runningHooks("PreToolUse", ["python3 /opt/an/hooks/triage.py"], HOOKS)).toEqual([]);
  });
});

describe("the kept state", () => {
  const read = () => activityOf("act-1", 10, null, () => "  11    10 python3 /opt/an/hooks/triage.py\n", () => HOOKS)?.text ?? null;
  test("a late post is dropped, a new plugin process starts over, bye clears", () => {
    expect(setActivity("act-1", "b1", 2, [{ id: "hook:1", kind: "hook", event: "UserPromptSubmit", since: 1 }])).toBe(true);
    expect(read()).toBe("Hook: Triage each prompt");
    expect(setActivity("act-1", "b1", 1, [])).toBe(false);
    expect(read()).toBe("Hook: Triage each prompt");
    expect(setActivity("act-1", "b2", 1, [{ id: "model", kind: "think", since: 2 }, { id: "bad", kind: "nope", since: 2 }])).toBe(true);
    expect(read()).toBe("Thinking");
    clearActivity("act-1");
    expect(read()).toBeNull();
  });
});

describe("a configured hook shows from its first moment, with or without a process to see", () => {
  const cfg = [
    ...HOOKS,
    { event: "PreToolUse", command: "sleep 6; echo slow", name: "Slow probe", matcher: "Bash" },
    { event: "PreToolUse", command: "/x/other.sh", name: "Edit guard", matcher: "Edit|Write" },
  ];
  test("a session the user started (no pid): the configured hook of the event and tool is named", () => {
    setActivity("act-2", "b1", 1, [{ id: "hook:1", kind: "hook", event: "PreToolUse", tool: "Bash", since: 1 }]);
    expect(activityOf("act-2", null, null, () => "", () => cfg)?.text).toBe("Hook: Slow probe");
    expect(mapHookOf("act-2", null, null, () => "", () => cfg)).toMatchObject({ live: { names: ["Slow probe"], event: "PreToolUse" } });
  });
  test("no hook configured for the event or the tool: nothing is shown, the tool line stays", () => {
    setActivity("act-2", "b1", 2, [{ id: "tool:1", kind: "tool", tool: "Read", since: 1 }, { id: "hook:2", kind: "hook", event: "PreToolUse", tool: "Read", since: 2 }]);
    expect(activityOf("act-2", null, null, () => "", () => cfg)?.text).toBe("Running Read");
    expect(mapHookOf("act-2", null, null, () => "", () => cfg)).toBeNull();
    setActivity("act-2", "b1", 3, [{ id: "hook:3", kind: "hook", event: "Stop", since: 3 }]);
    expect(activityOf("act-2", null, null, () => "", () => HOOKS.filter((h) => h.event !== "Stop"))).toBeNull();
    clearActivity("act-2");
  });
  test("configuredFor: matcher is a whole-name regex on the tool; non-tool events ignore it", () => {
    expect(configuredFor("PreToolUse", "Write", cfg)).toEqual(["Edit guard"]);
    expect(configuredFor("PreToolUse", "WriteX", cfg)).toEqual([]);
    expect(configuredFor("UserPromptSubmit", undefined, cfg)).toEqual(["Triage each prompt", "Quick one"]);
  });
});

describe("the process look never holds the service (G567)", () => {
  // a look at the processes (ps) takes ~75 ms on a busy machine; read on each wake of each open stream, it held every
  // other request, so a prompt hook reached the chat 0.5-2 s late
  test("20 reads of a running hook answer at once; the look lands later and tells the agent", async () => {
    setActivity("act-3", "b1", 1, [{ id: "hook:1", kind: "hook", event: "UserPromptSubmit", since: Date.now() }]);
    let told = 0;
    const off = onActivity("act-3", () => told++);
    const t = performance.now();
    for (let i = 0; i < 20; i++) {
      expect(activityOf("act-3", process.pid, null, undefined, () => HOOKS)?.text).toStartWith("Hook: ");
      expect(mapHookOf("act-3", process.pid, null, undefined, () => HOOKS)?.live?.event).toBe("UserPromptSubmit");
    }
    expect(performance.now() - t).toBeLessThan(50);
    for (let i = 0; i < 100 && !told; i++) await Bun.sleep(20);
    expect(told).toBeGreaterThan(0);
    off(); clearActivity("act-3");
  });
});

describe("a taken prompt speaks from its delivery until its turn starts (G567 round 2)", () => {
  // the plugin's hook span came 156-507 ms after delivery (Claude Code writes the user row and starts the hooks first),
  // and the line went empty between the hook's end and TurnStarted (1009 ms on one live send): the pill said Idle
  const read = (turnAt: number | null = null, hooks = HOOKS) => activityOf("act-4", null, null, () => "", () => hooks, turnAt);
  test("from delivery: the configured prompt hooks, at the delivery time, standing until the turn", () => {
    let told = 0;
    const off = onActivity("act-4", () => told++);
    promptTaken("act-4", 1_000);
    expect(told).toBe(1);
    expect(read()).toMatchObject({ kind: "hook", text: "Hook: Triage each prompt +1", since: 1_000, turn: true, hook: { event: "UserPromptSubmit" } });
    off();
  });
  test("the plugin's newer span speaks while it runs; when it ends the prompt line comes back, not nothing", () => {
    setActivity("act-4", "b1", 1, [{ id: "hook:1", kind: "hook", event: "UserPromptSubmit", since: 1_200 }]);
    expect(read()).toMatchObject({ since: 1_200, text: "Hook: Triage each prompt +1" });
    setActivity("act-4", "b1", 2, []);
    expect(read()).toMatchObject({ since: 1_000, turn: true });
  });
  test("a turn that started after the delivery ends it; an older turn does not", () => {
    expect(read(900)).toMatchObject({ turn: true });
    expect(read(1_000)).toBeNull();
  });
  test("no prompt hook configured: it says Sending", () => {
    promptTaken("act-4", 1_000);
    expect(read(null, HOOKS.filter((h) => h.event !== "UserPromptSubmit"))).toMatchObject({ text: "Sending", since: 1_000, turn: true });
  });
  test("a model step or a tool posted after the delivery ends it, whatever its start says", () => {
    promptTaken("act-4", 1_000);
    setActivity("act-4", "b1", 3, [{ id: "model", kind: "think", since: 900 }]);
    expect(read()).toMatchObject({ text: "Thinking" });
    setActivity("act-4", "b1", 4, []);
    expect(read()).toBeNull();
    promptTaken("act-4", 1_000);
  });
  test("a prompt hook that said no ends it: no turn comes, the line never stands for good", () => {
    promptTaken("act-4", 1_000);
    setActivity("act-4", "b1", 5, [{ id: "block", kind: "block", since: 1_500, event: "UserPromptSubmit", reason: "no" }]);
    expect(read()?.turn).toBeUndefined();
    setActivity("act-4", "b1", 6, []);
    expect(read()).toBeNull();
    promptTaken("act-4", 3_000);
    setActivity("act-4", "b1", 7, [{ id: "block", kind: "block", since: 2_000, event: "UserPromptSubmit", reason: "old" }]);
    expect(read()).toMatchObject({ turn: true }); // an older "no" says nothing about this prompt
    setActivity("act-4", "b1", 8, []);
  });
  test("a prompt Claude Code dropped ends it", () => {
    promptDropped("act-4");
    expect(read()).toBeNull();
    promptTaken("act-4", 2_000); clearActivity("act-4");
    expect(read()).toBeNull();
  });
});

describe("the map card shows a taken prompt's hook from its delivery (G568 round 2)", () => {
  // the chat showed the prompt hook from the delivery; the map card read only the plugin's late span and showed it for its life
  const map = (turnAt: number | null = null, hooks = HOOKS) => mapHookOf("act-5", null, null, () => "", () => hooks, turnAt);
  test("from delivery the map card names the configured prompt hook, until the turn starts", () => {
    promptTaken("act-5", 1_000);
    expect(map()).toMatchObject({ live: { event: "UserPromptSubmit", names: ["Triage each prompt", "Quick one"], since: 1_000 } });
    expect(map(900)).toMatchObject({ live: { since: 1_000 } });
    expect(map(1_500)).toBeNull();
    clearActivity("act-5");
  });
  test("a taken prompt with no configured prompt hook gives no map hook", () => {
    promptTaken("act-6", 1_000);
    expect(mapHookOf("act-6", null, null, () => "", () => HOOKS.filter((h) => h.event !== "UserPromptSubmit"))).toBeNull();
    clearActivity("act-6");
  });
});

describe("the plugin's prompt hook span does not end the map card's taken line (G576)", () => {
  // the span lives 300-500 ms: the card fell back to it and went empty when it ended
  const map = (turnAt: number | null = null) => mapHookOf("act-7", null, null, () => "", () => HOOKS, turnAt);
  test("with the span, and after it, the line stands from the delivery until the turn", () => {
    promptTaken("act-7", 1_000);
    setActivity("act-7", "b1", 1, [{ id: "hook:1", kind: "hook", event: "UserPromptSubmit", since: 1_200 }]);
    expect(map()).toMatchObject({ live: { since: 1_000, turn: true } });
    setActivity("act-7", "b1", 2, []);
    expect(map()).toMatchObject({ live: { since: 1_000, turn: true } });
    expect(map(1_500)).toBeNull();
    clearActivity("act-7");
  });
  test("a tool span ends it", () => {
    promptTaken("act-7", 1_000);
    setActivity("act-7", "b1", 1, [{ id: "tool:1", kind: "tool", tool: "Bash", since: 1_300 }]);
    expect(map()).toBeNull();
    clearActivity("act-7");
  });
});

test("hooksOnce loads each project one time", () => {
  const asked: (string | null)[] = [];
  const hooks = hooksOnce((p) => { asked.push(p); return HOOKS; });
  expect([hooks(null), hooks("/a"), hooks(null), hooks("/a")]).toEqual([HOOKS, HOOKS, HOOKS, HOOKS]);
  expect(asked).toEqual([null, "/a"]);
});
