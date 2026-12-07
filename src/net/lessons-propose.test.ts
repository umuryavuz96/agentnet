// G563: propose_lesson writes a candidate lesson into the brain file, with a theme from the brain's list (SPEC-brain-evals.md 15.4).
// A temp brains folder and a temp data folder; never the real ~/.agents/brains. Fixture names are made up.
import { beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-lessons-"));
const brains = mkdtempSync(join(tmpdir(), "an-brains-"));
process.env.AGENTNET_BRAINS_DIR = brains;
const { proposeLesson, projectNotesFile, lessonCaller } = await import("./proposals");

const HEAD = `---\nname: web-dev\ndescription: "Front-end builder."\nversion: 8\nskills: [frontend-design]\n`;
const L1 = `  - {"id":"web-dev-l1","text":"Before the report, re-run the gate.","theme":"proof","origin_line":"mm-fix-7","status":"kept","added":"2026-11-24"}`;
const BODY = `---\nYou build web UI.\n`;
const file = (b = "web-dev") => join(brains, `${b}.md`);
const write = (fm = "", b = "web-dev") => writeFileSync(file(b), `${HEAD.replace("web-dev", b)}${fm}lessons:\n${L1}\n${BODY}`);
const lessons = (b = "web-dev") => (Bun.YAML.parse(/^---\n([\s\S]*?)\n---/.exec(readFileSync(file(b), "utf8"))![1]!) as { lessons: Record<string, string>[] }).lessons;
const who = { brain: "web-dev", project: "/Users/x/projects/example-app" };
const PROJECTS = ["example-app", "agentnet"];
const NOW = Date.UTC(2026, 11, 7);
const ok = <T>(o: { ok: T } | { error: string }) => { if ("error" in o) throw new Error(o.error); return o.ok; };

beforeEach(() => write());

test("1: a lesson with a listed theme is appended as a candidate with the next id", () => {
  const r = ok(proposeLesson(who, { text: "Paste the PASS line of the test run in the report.", theme: "proof" }, { projects: PROJECTS, now: NOW }));
  expect(r).toMatchObject({ id: "web-dev-l2", theme: "proof", where: "brain" });
  const l = lessons();
  expect(l).toHaveLength(2);
  expect(l[1]).toEqual({ id: "web-dev-l2", text: "Paste the PASS line of the test run in the report.", theme: "proof", origin_project: "example-app", status: "candidate", added: "2026-12-07" });
  const raw = readFileSync(file(), "utf8");
  expect(raw).toContain(`${L1}\n  - {"id":"web-dev-l2",`); // one JSON line per lesson, right after the last one
  expect(raw.endsWith(BODY)).toBe(true); // the body is untouched
});

test("2: an unknown or missing theme falls back to the keyword rules, then other", () => {
  expect(ok(proposeLesson(who, { text: "Keep a sentence to twenty words or fewer and plain.", theme: "vibes" }, { projects: PROJECTS, now: NOW })).theme).toBe("other");
  expect(ok(proposeLesson(who, { text: "Run the typecheck and the build before the report." }, { projects: PROJECTS, now: NOW })).theme).toBe("process");
  expect(ok(proposeLesson(who, { text: "Check the layout at the wide window first." }, { projects: PROJECTS, now: NOW })).theme).toBe("layout");
  expect(lessons().map((l) => l.theme)).toEqual(["proof", "other", "process", "layout"]);
});

test("3: a brain's themes: list overrides the default list", () => {
  write("themes: [motion, timing, other]\n");
  expect(ok(proposeLesson(who, { text: "Animate transform and opacity only, never height.", theme: "motion" }, { projects: PROJECTS, now: NOW })).theme).toBe("motion");
  // "proof" is on the default list but not on this brain's list; its keyword theme is not on the list either
  expect(ok(proposeLesson(who, { text: "Paste the screenshot path as proof in the report.", theme: "proof" }, { projects: PROJECTS, now: NOW })).theme).toBe("other");
});

test("4: a project-specific lesson goes to project_notes, not into the brain file", () => {
  for (const text of ["Restart the server with /Users/x/bin/start.sh after a build.", "In example-app the chart needs the fixed axis.", "Release v0.8.10 needs the new hello field."]) {
    const r = ok(proposeLesson(who, { text, theme: "tooling" }, { projects: PROJECTS, now: NOW }));
    expect(r.where).toBe("project_notes");
    expect(r.note).toContain("project_notes");
  }
  expect(lessons()).toHaveLength(1);
  const notes = readFileSync(projectNotesFile("web-dev"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  expect(notes).toHaveLength(3);
  expect(notes[0]).toMatchObject({ text: "Restart the server with /Users/x/bin/start.sh after a build.", theme: "tooling", origin_project: "example-app", added: "2026-12-07" });
  expect(existsSync(projectNotesFile("web-dev"))).toBe(true);
});

test("5: a 5th candidate is refused (cap 4 candidates per brain)", () => {
  for (let n = 1; n <= 4; n++) ok(proposeLesson(who, { text: `Lesson number ${n} about the report and its steps.`, theme: "process" }, { projects: PROJECTS, now: NOW }));
  const r = proposeLesson(who, { text: "Lesson number 5 about the report and its steps.", theme: "process" }, { projects: PROJECTS, now: NOW });
  expect(r).toMatchObject({ status: 409 });
  expect("error" in r && r.error).toContain("4 candidate");
  expect(lessons()).toHaveLength(5); // 1 kept + 4 candidates
});

test("6: an exact duplicate text is refused", () => {
  const r = proposeLesson(who, { text: "Before the report, re-run the gate.", theme: "proof" }, { projects: PROJECTS, now: NOW });
  expect(r).toMatchObject({ status: 409 });
  expect("error" in r && r.error).toContain("already");
  expect(lessons()).toHaveLength(1);
});

test("7: only root writes a lesson (owner 9254); root names the brain", () => {
  const w = lessonCaller({ director: false, project: "/p/a" }, { brain: "web-dev", text: "x" });
  expect("error" in w && w.status).toBe(403);
  const r = lessonCaller({ director: true, project: "/p/root" }, { brain: "web-dev", project: "/Users/x/projects/example-app" });
  expect("who" in r && r.who).toEqual({ brain: "web-dev", project: "/Users/x/projects/example-app" });
  const n = lessonCaller({ director: true, project: null }, {});
  expect("error" in n && n.status).toBe(422);
});

test("8: /agentnet/propose-lesson is an agent path, so the agent token check reaches the route", async () => {
  const { agentPath } = await import("./routes");
  expect(agentPath("/api/v1/agentnet/propose-lesson")).toBe(true);
});
