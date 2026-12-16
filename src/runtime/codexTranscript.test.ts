import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parseRolloutLine } from "./codexTranscript";

// Recorded multi-call wrapper, with local paths, ids and session metadata removed.
const line = readFileSync(new URL("./codex-exec.jsonl", import.meta.url), "utf8");
function rows(input?: string) {
  const record = JSON.parse(line);
  if (input !== undefined) record.payload.input = input;
  const parsed = parseRolloutLine(JSON.stringify(record))!;
  return [parsed.history!, ...(parsed.more ?? [])];
}

test("exec exposes each call in source order with distinct ids and only its own arguments", () => {
  const items = rows();
  expect(items.map(i => i.title)).toEqual(["agentnet.report", "house.ask", "git status --short", "skill: verification-before-completion"]);
  expect(items.map(i => i.tool)).toEqual(["agentnet.report", "house.ask", "exec_command", "exec_command"]);
  expect(items[1].inp).toBe('{question:"targeted tests",kind:"rules",k:1}');
  expect(items[2].inp).toBe("git status --short");
  expect(new Set(items.map(i => i.id)).size).toBe(4);
  expect(items[0].id).toBe("batch");
});

test("ignore calls in strings and comments, preserve nested arguments and escaped command text", () => {
  const items = rows(`// tools.fake({})
    await Promise.all([tools.mcp__demo__save({x:[{s:")"}]}), tools.exec_command({cmd:'echo "tools.fake()"\\nls'})])`);
  expect(items.map(i => i.title)).toEqual(["demo.save", 'echo "tools.fake()" ls']);
  expect(items[0].inp).toBe('{x:[{s:")"}]}');
});

test("broken or opaque code keeps the wrapper", () => {
  for (const input of ["tools.fake({}); tools.broken(", "text(load('value'))"]) {
    expect(rows(input)).toMatchObject([{ title: "exec", inp: input }]);
  }
});

test("template commands display their source and dynamic commands keep their arguments", () => {
  const items = rows('tools.exec_command({cmd:`ls ${dir}`}); tools.exec_command({cmd:build(), workdir:dir})');
  expect(items.map(i => i.title)).toEqual(["ls ${dir}", "exec_command"]);
  expect(items[1].inp).toBe("{cmd:build(), workdir:dir}");
});
