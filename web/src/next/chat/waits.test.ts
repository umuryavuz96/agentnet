import { describe, expect, test } from "bun:test";
import { outText, WATCH_OUT_MAX } from "../../../../src/net/feed";
import { buildRows, type FeedItem } from "../../chatFeed";
import type { ShellJob } from "./tail";
import { isWait, jobId, parseChecks, segments, subline, tallies, waitCall, waitView, rowsFirstBad } from "./waits";
import { runPending } from "./view";

const line = (name: string, state: string, time = "0") => `${name}\t${state}\t${time}\thttps://github.com/acme/app/actions/runs/1/job/2\t`;
const done = [line("build", "pass", "1m2s"), line("e2e", "pass", "34m51s"), line("beta", "skipping")].join("\n");
const step = (over: Partial<FeedItem> = {}): FeedItem => ({ id: "t1", ts: 1000, kind: "step", tool: "command", status: "ok", ms: 90_000, inp: "gh pr checks 12 --watch --interval 30", out: done, ...over });
const bgOut = "Command running in background with ID: b1a2. Output is being written to: /tmp/x/b1a2.output. You will be notified when it completes.";
const job = (state: ShellJob["state"], lines: string[]): ShellJob => ({ id: "bg:b1a2", label: "Wait for CI", startedAt: 2000, state, exit: null, endedAt: state === "running" ? null : 62_000, lines: lines.map((text, n) => ({ n, text })), partial: "", next: lines.length });

describe("a call that only waits", () => {
  test("reads the pull request, repository and interval", () => {
    expect(waitCall("cd ~/app && gh pr checks 12 --watch --interval 30 2>&1 | tail -20")).toEqual({ kind: "pr", every: 30, pr: "12", command: "gh pr checks 12 --watch --interval 30" });
    expect(waitCall("timeout 600 gh pr checks https://github.com/acme/app/pull/7 --watch -i=5")).toMatchObject({ pr: "7", repo: "acme/app", every: 5 });
    expect(waitCall("gh pr checks --watch -R acme/app")).toMatchObject({ repo: "acme/app", every: 10 });
    expect(waitCall("gh run watch 998877 --exit-status")).toMatchObject({ kind: "run", run: "998877", every: 3 });
  });
  test("anything else is the usual call", () => {
    for (const s of ["gh pr checks 12", "gh pr checks 12 --watch && gh pr merge 12", "gh run list", "echo gh run watch", 'git commit -m "gh pr checks --watch"', "bun test"]) expect(waitCall(s)).toBeNull();
  });
});

describe("the checks gh prints", () => {
  test("tab lines, the last look of a name wins", () => {
    const got = parseChecks([line("build", "pending"), line("build", "pass", "1m2s"), line("e2e", "fail", "39m40s"), "no tabs here"].join("\n"));
    expect(got.map((c) => [c.name, c.state, c.ms])).toEqual([["build", "ok", 62_000], ["e2e", "bad", 2_380_000]]);
    expect(rowsFirstBad(got)[0]!.name).toBe("e2e");
  });
  test("the job lines of a watched run", () => {
    const got = parseChecks("JOBS\n✓ build in 36s (ID 1)\n  ✓ Set up job\nX test in 1m2s (ID 2)\n* deploy (ID 3)");
    expect(got.map((c) => [c.name, c.state])).toEqual([["build", "ok"], ["test", "bad"], ["deploy", "run"]]);
  });
  test("bar and counts", () => {
    const got = parseChecks([line("a", "pass", "1s"), line("b", "pending"), line("c", "pending"), line("d", "skipping")].join("\n"));
    expect(segments(got)).toEqual([{ state: "ok", n: 1 }, { state: "skip", n: 1 }, { state: "wait", n: 2 }]);
    expect(tallies(got).map((t) => t.text)).toEqual(["1 passed", "1 skipped", "2 still running"]);
  });
});

describe("the box", () => {
  test("passed, failed and given up", () => {
    expect(waitView(step(), undefined, 0)).toMatchObject({ phase: "passed", ms: 90_000 });
    const bad = waitView(step({ status: "error", out: `Exit code 1\n${line("e2e", "fail", "39m40s")}` }), undefined, 0)!;
    expect([bad.phase, subline(bad, 0, null)]).toEqual(["failed", "e2e failed after 1m 30s"]);
    const slow = waitView(step({ status: "error", out: `Exit code 143\n${line("e2e", "pending")}` }), undefined, 0)!;
    expect([slow.phase, subline(slow, 0, null)]).toEqual(["gaveup", "Stopped after 1m 30s, 1 still running"]);
  });
  test("running in the foreground shows no checks yet", () => {
    const v = waitView(step({ status: "running", out: undefined, ms: undefined }), undefined, 13_000)!;
    expect([v.phase, v.checks.length, v.ms, subline(v, 13_000, null)]).toEqual(["waiting", 0, 12_000, "Checks every 30 s"]);
  });
  test("a background job gives the checks as they come", () => {
    const i = step({ out: bgOut, inp: "gh pr checks 12 --watch" });
    expect(jobId(bgOut)).toBe("bg:b1a2");
    expect(waitView(i, undefined, 0)).toBeNull();
    const v = waitView(i, job("running", [line("build", "pass", "1m2s"), line("e2e", "pending")]), 14_000)!;
    expect([v.phase, v.checks.length, v.ms, subline(v, 14_000, 2_000)]).toEqual(["waiting", 2, 12_000, "Checks every 10 s · last checked 12 s ago"]);
    expect(waitView(i, job("done", [line("build", "pass", "1m2s")]), 99_000)).toMatchObject({ phase: "passed", ms: 60_000 });
  });
  test("no known checks, a denied call or another failure stays the usual call", () => {
    expect(waitView(step({ out: "no checks reported on the 'x' branch", status: "error" }), undefined, 0)).toBeNull();
    expect(isWait(step({ out: "nothing" }))).toBe(false);
    expect(waitView(step({ status: "error", out: `Exit code 2\n${done}` }), undefined, 0)).toBeNull();
  });
  test("stands alone between the calls around it, with no pending row", () => {
    const other = (id: string, ts: number): FeedItem => ({ id, ts, kind: "step", tool: "command", status: "ok", inp: "ls" });
    const rows = buildRows([], [other("a", 1), step({ ts: 2 }), other("b", 3)], "all");
    expect(rows.map((r) => (r.type === "work" ? [r.items.length, !!r.wait] : null))).toEqual([[1, false], [1, true], [1, false]]);
    expect(runPending(rows.slice(0, 2), { activity: null, sending: null, working: true, gone: false })).toBeNull();
  });
});

describe("the feed keeps the end of a watch", () => {
  const long = `Exit code 1\n${"x\n".repeat(WATCH_OUT_MAX)}e2e\tfail\t1s\turl`;
  test("a watch keeps its exit line and its last lines; any other call keeps its start", () => {
    const kept = outText("gh pr checks 12 --watch", long);
    expect([kept.startsWith("Exit code 1\n…"), kept.endsWith("e2e\tfail\t1s\turl"), kept.length < WATCH_OUT_MAX + 20]).toEqual([true, true, true]);
    expect(outText("bun test", long).endsWith("…")).toBe(true);
  });
});
