import { describe, expect, test } from "bun:test";
import { isRules, matches, ruleProblem, rulesWhy, type AgentEvent } from "./eventRules";

const ev = (o: Partial<AgentEvent> = {}): AgentEvent => ({ source: "plane", kind: "issue.updated", subject: "AGENT-1", id: "d1", at: 1, title: "Fix it", fields: { project: "AGENT", assignee: "Backend" }, ...o });

describe("matches", () => {
  test("source, kind prefix and where fields, case-insensitive", () => {
    expect(matches({ source: "plane", kind: "issue.*", where: { project: "agent" } }, ev())).toBe(true);
    expect(matches({ source: "plane", kind: "issue.updated" }, ev())).toBe(true);
    expect(matches({ source: "plane", kind: "*" }, ev())).toBe(true);
  });
  test("a different source, kind or field does not match", () => {
    expect(matches({ source: "github", kind: "issue.*" }, ev())).toBe(false);
    expect(matches({ source: "plane", kind: "comment.*" }, ev())).toBe(false);
    expect(matches({ source: "plane", kind: "issue.*", where: { assignee: "web" } }, ev())).toBe(false);
    expect(matches({ source: "plane", kind: "issue.*", where: { label: "x" } }, ev())).toBe(false);
  });
});

describe("rule check", () => {
  test("a good list passes", () => {
    expect(isRules([{ source: "plane", kind: "issue.*", where: { project: "AGENT" }, prompt: "Read it." }, { source: "github", kind: "ci.failed", where: { repo: "o/r" } }])).toBe(true);
  });
  test("an unknown source, key or bad kind fails, with a reason", () => {
    expect(ruleProblem({ source: "mail", kind: "x" })).toContain("source");
    expect(ruleProblem({ source: "plane", kind: "" })).toContain("kind");
    expect(ruleProblem({ source: "plane", kind: "issue.*", where: { color: "red" } })).toContain("color");
    expect(ruleProblem({ source: "plane", kind: "issue.*", extra: 1 })).toContain("extra");
    expect(isRules("x")).toBe(false);
    expect(isRules([{ source: "plane", kind: "a*b" }])).toBe(false);
  });
  test("perHour is 1 to 60; agentnet job rules pass", () => {
    expect(isRules([{ source: "agentnet", kind: "job.done", where: { agent: "a", boss: "b", goal: "G1" }, perHour: 60 }])).toBe(true);
    expect(ruleProblem({ source: "plane", kind: "*", perHour: 0 })).toContain("perHour");
    expect(ruleProblem({ source: "plane", kind: "*", perHour: 61 })).toContain("perHour");
    expect(ruleProblem({ source: "plane", kind: "*", perHour: 2.5 })).toContain("perHour");
  });
});

describe("rulesWhy: the path and the reason of the first bad value", () => {
  test("names where, source, kind and perHour by their path", () => {
    expect(rulesWhy([{ source: "plane", kind: "*" }, { source: "plane", kind: "*", where: { foo: "x" } }])).toEqual({ path: "events[1].where.foo", reason: "plane has no filter foo (project, state, assignee, label, priority)" });
    expect(rulesWhy([{ source: "mail", kind: "*" }])).toEqual({ path: "events[0].source", reason: "mail is not a source (plane, github, agentnet)" });
    expect(rulesWhy([{ source: "plane", kind: "a*b" }])!.path).toBe("events[0].kind");
    expect(rulesWhy([{ source: "plane", kind: "*", perHour: 99 }])).toEqual({ path: "events[0].perHour", reason: "perHour is a whole number from 1 to 60" });
    expect(rulesWhy([{ source: "plane", kind: "*", color: 1 }])!.path).toBe("events[0].color");
    expect(rulesWhy("x")).toEqual({ path: "events", reason: "events is a list of rules" });
    expect(rulesWhy([{ source: "plane", kind: "*" }])).toBeNull();
  });
});

