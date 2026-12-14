import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { githubEvents, planeEvent, planeSigned, reposToPoll } from "./eventSources";
import { matches } from "./eventRules";

const issue = { event: "issue", action: "updated", webhook_id: "w1", data: { id: "u-1", name: "Fix the login", sequence_id: 7, project_detail: { identifier: "AGENT" }, state_detail: { name: "In Progress" }, priority: "high", assignee_details: [{ display_name: "backend" }, { display_name: "web" }], label_details: [{ name: "bug" }] } };

describe("plane", () => {
  test("a webhook body becomes one event with the delivery id", () => {
    expect(planeEvent(issue, "del-9", 5)).toEqual({ source: "plane", kind: "issue.updated", subject: "AGENT-7", id: "del-9", at: 5, title: "Fix the login", fields: { project: "AGENT", state: "In Progress", priority: "high", assignee: "backend,web", label: "bug" } });
  });
  test("a comment is comment.created on its issue", () => {
    const e = planeEvent({ event: "issue_comment", action: "created", data: { id: "c1", issue: "u-1", comment_stripped: "Looks good", issue_detail: { sequence_id: 7 }, project_detail: { identifier: "AGENT" } } }, "del-10", 5)!;
    expect(e).toMatchObject({ kind: "comment.created", subject: "AGENT-7", title: "Looks good" });
  });
  test("an unknown body is null", () => { expect(planeEvent({ event: "cycle" }, "d", 1)).toBeNull(); expect(planeEvent("x", "d", 1)).toBeNull(); });
  test("a list field matches any of its values", () => {
    expect(matches({ source: "plane", kind: "issue.*", where: { assignee: "web" } }, planeEvent(issue, "d", 1)!)).toBe(true);
  });
  test("the signature is HMAC SHA-256 of the raw body", () => {
    const raw = JSON.stringify(issue), sig = createHmac("sha256", "s3").update(raw).digest("hex");
    expect(planeSigned(raw, sig, "s3")).toBe(true);
    expect(planeSigned(raw, sig, "other")).toBe(false);
    expect(planeSigned(raw, null, "s3")).toBe(false);
    expect(planeSigned(raw, "zz", "s3")).toBe(false);
  });
});

describe("github", () => {
  const since = Date.parse("2026-12-13T10:00:00Z");
  test("repo events and CI runs become events; older ones are left out", () => {
    const repoEvents = [
      { id: "1", type: "PullRequestEvent", created_at: "2026-12-13T10:05:00Z", actor: { login: "ann" }, payload: { action: "opened", pull_request: { number: 4, title: "Add X", html_url: "https://gh/x/4", head: { ref: "feat" } } } },
      { id: "2", type: "PullRequestReviewEvent", created_at: "2026-12-13T10:06:00Z", actor: { login: "bob" }, payload: { action: "created", review: { state: "approved", html_url: "https://gh/r" }, pull_request: { number: 4, title: "Add X", head: { ref: "feat" } } } },
      { id: "3", type: "IssuesEvent", created_at: "2026-12-13T09:00:00Z", actor: { login: "ann" }, payload: { action: "opened", issue: { number: 9, title: "Old" } } },
      { id: "4", type: "PullRequestEvent", created_at: "2026-12-13T10:07:00Z", actor: { login: "ann" }, payload: { action: "closed", pull_request: { number: 5, title: "M", merged: true, head: { ref: "m" } } } },
      { id: "5", type: "WatchEvent", created_at: "2026-12-13T10:08:00Z", actor: { login: "z" }, payload: {} },
    ];
    const runs = { workflow_runs: [
      { id: 77, status: "completed", conclusion: "failure", name: "CI", head_branch: "main", html_url: "https://gh/run/77", updated_at: "2026-12-13T10:09:00Z", actor: { login: "ann" } },
      { id: 78, status: "in_progress", conclusion: null, name: "CI", head_branch: "main", updated_at: "2026-12-13T10:09:00Z" },
    ] };
    const out = githubEvents("o/r", repoEvents, runs, since);
    expect(out.map((e) => [e.kind, e.subject, e.id])).toEqual([
      ["pr.opened", "o/r#4", "1"], ["review.submitted", "o/r#4", "2"], ["pr.merged", "o/r#5", "4"], ["ci.failed", "o/r CI main", "run:77:failure"],
    ]);
    expect(out[0]!.fields).toEqual({ repo: "o/r", branch: "feat", author: "ann" });
  });
  test("the repos to poll come from the github rules", () => {
    expect(reposToPoll([{ name: "a", rules: [{ source: "github", kind: "*", where: { repo: "O/R" } }, { source: "plane", kind: "*" }] }, { name: "b", rules: [{ source: "github", kind: "ci.failed", where: { repo: "o/r" } }, { source: "github", kind: "*" }] }])).toEqual(["o/r"]);
  });
});
