// bench/gen_cells.ts: builds the coverage cell list for the Sonnet bench from the sources the agentnet manual is built from.
//
//   bun bench/gen_cells.ts [--manual <file.md>]  > bench/cells.json   (count and missing prompts go to stderr)
//
// Sources, read live, never retyped here:
//   src/core/capabilities.ts  every tool (kind "tool") of the registry that a director is offered
//   src/core/chatKinds.ts     every chat block, text marker and text form the chat draws (offeredKinds: no legacy ones)
//   src/net/works/kinds.ts    the Sidekick work kinds an agent may open, and the work_draft ops (op list from the tool's detail)
//   FLOWS below               the multi-step flows the manual describes; a flow is a sequence of tool calls or a reply form
// Prompts: bench/cells/prompts.json, one owner prompt per element id. An element without a prompt is printed as MISSING and
// is not run, so a new feature shows up as a count that is not zero until its cell is written.
// --manual <file>: checks that every element id (or its name) appears in the manual, and prints the ones it does not.
import { CAPABILITIES } from "../src/core/capabilities";
import { offeredKinds } from "../src/core/chatKinds";
import { KINDS } from "../src/net/works/kinds";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const here = join(import.meta.dir);
const args = process.argv.slice(2);
const manualPath = args.includes("--manual") ? args[args.indexOf("--manual") + 1] : null;

type Rule =
  | { type: "tool"; name: string }
  | { type: "tool_input"; name: string; match: Record<string, string> }
  | { type: "block"; block: string }
  | { type: "marker"; re: string }
  | { type: "text"; re: string }
  | { type: "seq"; names: string[] };
interface Cell { id: string; group: string; element: string; label: string; rule: Rule; prompt?: string; surface: string }

// The flows: each is a sequence the transcript must show (in order) after the owner prompt, or a reply form.
// A seq item is a tool name, or name:key=value to match the call input.
const FLOWS: { id: string; seq?: string[]; re?: string; what: string }[] = [
  { id: "draft-action", seq: ["mcp__agentnet__work_draft:op=result"], what: "owner taps a Sidekick button: agent gets a [draft-action] prompt and answers with work_draft op result" },
  { id: "delivery-line", seq: ["mcp__agentnet__inbox", "mcp__agentnet__send"], what: "a message arrives as a delivery line: agent reads it with inbox and answers with send reply_to" },
  { id: "owner-track", seq: ["mcp__agentnet__work_draft:op=track"], what: "owner names a tracked work: agent starts it with work_draft op track" },
  { id: "ui-html-answer", re: "```ui-html[\\s\\S]*?agentnet\\.send|data-send", what: "a ui-html control: the owner's one click sends the answer through agentnet.send" },
  { id: "plan-to-report", seq: ["mcp__agentnet__plan_set", "mcp__agentnet__step_done", "mcp__agentnet__report"], what: "job flow: plan_set, step_done with proof, report state done" },
  { id: "spawn-grade-despawn", seq: ["mcp__agentnet__spawn", "mcp__agentnet__grade", "mcp__agentnet__despawn"], what: "director flow: spawn a worker, grade its done report, despawn it" },
  { id: "trail-before-work", seq: ["mcp__agentnet__trail_search", "Bash"], what: "before exploring code the agent searches past work with trail_search" },
];

const cells: Cell[] = [];
const toolSurface = (n: string) => `mcp__agentnet__${n}`;

// 1. tools (director-offered, not routes, not scan-only)
for (const c of CAPABILITIES) {
  if (c.kind !== "tool" || !c.roles.includes("director")) continue;
  cells.push({ id: `tool:${c.id}`, group: `tools:${c.group}`, element: "tool", label: c.id, rule: { type: "tool", name: toolSurface(c.id) }, surface: c.surface });
}
// 2. Sidekick work kinds the agent may open (legacy draft/review blocks excluded: not offered)
for (const k of KINDS) {
  if (k.opens !== "agent") continue;
  cells.push({ id: `work-kind:${k.id}`, group: "sidekick", element: "work-kind", label: k.id, rule: { type: "tool_input", name: toolSurface("work_draft"), match: { op: "open", kind: k.id } }, surface: `work_draft kind ${k.id}` });
}
// 3. work_draft ops (op list from the tool's detail text)
const draft = CAPABILITIES.find((c) => c.id === "work_draft");
const ops = ["open", "update", "get", "result", "close", "track"].filter((o) => (draft?.detail ?? "").includes(`op ${o}`) || o === "open");
for (const o of ops) cells.push({ id: `work-op:${o}`, group: "sidekick", element: "work-op", label: o, rule: { type: "tool_input", name: toolSurface("work_draft"), match: { op: o } }, surface: `work_draft op ${o}` });
// 4. chat blocks, markers, text forms (the chat kinds the agent is offered)
for (const k of offeredKinds()) {
  if (k.group === "block") cells.push({ id: `block:${k.id}`, group: "chat", element: "block", label: k.id, rule: { type: "block", block: k.id }, surface: k.id });
  else if (k.group === "marker") cells.push({ id: `marker:${k.id}`, group: "chat", element: "marker", label: k.id, rule: { type: "marker", re: markerRe(k.id) }, surface: k.syntax });
  else cells.push({ id: `text:${k.id}`, group: "chat", element: "text", label: k.id, rule: { type: "text", re: textRe(k.id) }, surface: k.syntax });
}
function markerRe(id: string): string {
  return ({ ok: ":(ok|warn|bad|info|skip)\\[", val: ":val\\[", tag: ":tag\\[", key: ":key\\[", mark: ":mark\\[", ref: ":ref\\[" } as Record<string, string>)[id] ?? id;
}
function textRe(id: string): string {
  return ({
    callout: "^> \\[!(OK|NOTE|WARN|BAD)\\]", refs: "`[0-9a-f]{6,9}`|#[0-9]{3,}|step [0-9]+\\.[0-9]+|job [0-9]+|PR #[0-9]+",
    links: "https://github\\.com/[^/\\s]+/[^/\\s]+/pull/[0-9]+|\\[[^\\]]+\\]\\(https://", code: "```[a-z]+ title=", "image-md": "^!\\[[^\\]]*\\]\\(/[^)]+\\.png\\)$|^/[^\\s]+\\.png$",
    "ui-html": "```ui-html", agent: "@[a-z][a-z0-9]*(-[a-z0-9]+)+",
  } as Record<string, string>)[id] ?? id;
}
// 5. flows
for (const f of FLOWS) cells.push({ id: `flow:${f.id}`, group: "flows", element: "flow", label: f.id, rule: f.seq ? { type: "seq", names: f.seq } : { type: "text", re: f.re! }, surface: f.what });

// prompts
const promptsPath = join(here, "cells", "prompts.json");
const prompts: Record<string, string> = existsSync(promptsPath) ? JSON.parse(readFileSync(promptsPath, "utf8")) : {};
for (const c of cells) c.prompt = prompts[c.id];
const missing = cells.filter((c) => !c.prompt);

// manual coverage: every element must be named in the manual (its label or id)
let notInManual: string[] = [];
if (manualPath) {
  const text = readFileSync(manualPath, "utf8");
  notInManual = cells.filter((c) => !text.includes(c.label)).map((c) => c.id);
}

const counts: Record<string, number> = {};
for (const c of cells) counts[c.element] = (counts[c.element] ?? 0) + 1;
process.stderr.write(`cells: ${cells.length}  by element: ${JSON.stringify(counts)}\n`);
process.stderr.write(`with prompt: ${cells.length - missing.length}  MISSING prompt: ${missing.length}${missing.length ? " " + missing.map((c) => c.id).join(", ") : ""}\n`);
if (manualPath) process.stderr.write(`manual ${manualPath}: elements not named in it: ${notInManual.length}${notInManual.length ? " " + notInManual.join(", ") : ""}\n`);
process.stdout.write(JSON.stringify({ count: cells.length, cells, flows: FLOWS.map((f) => f.id) }, null, 1) + "\n");
