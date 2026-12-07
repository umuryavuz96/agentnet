// Artifacts read from tool output (docs/plans/work-id-spec-2026-12-06.md 3.2): the test summary parsers. Shared by the plugin
// (its detectors, work id job 3) and by the service, which reads a step_done `check:` line with the same parsers
// (src/net/artifacts/kinds.ts). Pure text in, counts out: no file, no process, no network.

export interface TestSummary { runner: string | null; pass: number | null; fail: number | null; skip: number | null }

/** The runner a command line or a summary names, first match wins. */
const RUNNERS: [string, RegExp][] = [
  ["claude plugin validate", /\bclaude plugin validate\b|\bValidation passed\b/i],
  ["vitest", /\bvitest\b|^\s*Tests\s+\d+\s+passed/im],
  ["pytest", /\bpytest\b|=+ .*\d+ passed.* in [\d.]+s/i],
  ["playwright", /\bplaywright\b/i],
  ["xcodebuild", /\bxcodebuild\b|\bExecuted \d+ tests?\b/i],
  ["node --test", /\bnode --test\b|^# pass \d+/im],
  ["unittest", /\bunittest\b|^Ran \d+ tests? in /im],
  ["bun", /\bbun test\b|\bRan \d+ tests? across \d+ files?\b|^\s*\d+ pass$/im],
];
/** "12 pass", "12 passed", "pass 12", "# pass 12": the first count next to the word. */
const count = (text: string, word: string): number | null => {
  const m = new RegExp(`(\\d+)\\s+${word}\\b|\\b${word}(?:es)?[:\\s]+(\\d+)\\b`, "i").exec(text);
  return m ? Number(m[1] ?? m[2]) : null;
};

/** Pass, fail and skip counts of a test run's output or of a `check:` line. A text no parser reads keeps null counts. */
export function parseTestSummary(text: string): TestSummary {
  const runner = RUNNERS.find(([, re]) => re.test(text))?.[0] ?? null;
  if (runner === "claude plugin validate") return { runner, pass: /Validation passed/i.test(text) ? 1 : 0, fail: /Validation passed/i.test(text) ? 0 : 1, skip: null };
  const xc = /Executed (\d+) tests?, with (\d+) failures?/i.exec(text);
  if (xc) return { runner, pass: Number(xc[1]) - Number(xc[2]), fail: Number(xc[2]), skip: null };
  const pass = count(text, "pass(?:ed|ing)?"), fail = count(text, "fail(?:ed|ures?)?"), skip = count(text, "skip(?:ped)?");
  if (pass == null && fail == null) return { runner, pass: null, fail: null, skip };
  return { runner, pass: pass ?? 0, fail: fail ?? 0, skip };
}

// ---------- Channel B detectors (spec 3.3, 3.5): what a finished tool call made, as POST /agentnet/artifacts bodies ----------
type Json = Record<string, unknown>;
/** One finished tool call. `failed`: denied or an error result. `t0`: when the call started. `cwd`: the session's folder. */
export interface ToolDone { tool: string; input: Json; result: unknown; text: string; failed: boolean; id: string; t0: number; cwd: string | null }
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const s = (v: unknown) => (typeof v === "string" ? v : "");
/** A command that ran git commit, merge or cherry-pick (not a dry run, an abort or a quit). */
const GIT_MAKES = /\bgit\b(?:\s+-C\s+\S+)?\s+(?:commit|merge|cherry-pick)\b/;
const GIT_NOOP = /\s--(?:dry-run|abort|quit|continue=false)\b/;
/** The folder a command ran git in: `git -C <dir>`, else a leading `cd <dir> &&`, else the session's folder. */
function dirOf(command: string, cwd: string | null): string | null {
  const c = /\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)/.exec(command)?.[1] ?? /^\s*cd\s+("[^"]+"|'[^']+'|\S+)\s*&&/.exec(command)?.[1];
  return c ? c.replace(/^["']|["']$/g, "") : cwd;
}
/** A picture path a call names: absolute or ~/, png/jpg/webp. */
const PICTURE_PATH = /(?:^|[\s"'`(=:])((?:\/|~\/)[^\s"'`()<>]+\.(?:png|jpe?g|webp))(?=$|[\s"'`),.;:])/gim;
const MAX_SHOTS = 5;

/** The artifacts one tool call made. Pure: reads the call and its result only; the service checks the files and resolves git. */
export function detectArtifacts(c: ToolDone): Json[] {
  if (c.tool.startsWith("mcp__agentnet__")) return []; // agentnet tools bind on the server (channel A)
  const res = obj(c.result), out: Json[] = [];
  if (c.tool === "Bash" && typeof res.backgroundTaskId === "string") return []; // no output yet
  const command = c.tool === "Bash" ? s(c.input.command) : "";
  if (!c.failed && (c.tool === "Write" || c.tool === "Edit" || c.tool === "MultiEdit" || c.tool === "NotebookEdit")) {
    const path = s(res.filePath) || s(c.input.file_path) || s(c.input.notebook_path);
    if (path) out.push(c.tool === "Write" && res.type === "create" ? { kind: "file", path, created: true } : { kind: "file", path, edits: 1 });
  }
  if (command) {
    const op = obj(res.gitOperation), made = obj(op.commit);
    if (!c.failed && ((GIT_MAKES.test(command) && !GIT_NOOP.test(command)) || s(made.sha) || obj(op.branch).action === "merged")) {
      const sha = s(made.sha) || /^\[[^\]\s]+(?: \([^)]*\))? ([0-9a-f]{7,40})\]/m.exec(s(res.stdout))?.[1] || null;
      out.push({ kind: "commit", dir: dirOf(command, c.cwd), sha });
    }
    // a test run: the command names a runner and its output gives counts; a failing run (non-zero exit) still counts
    const text = c.text || `${s(res.stdout)}\n${s(res.stderr)}`;
    if (RUNNERS.some(([, re]) => re.test(command))) {
      const sum = parseTestSummary(text);
      if (sum.pass != null || sum.fail != null) out.push({ kind: "test", id: c.id, command: command.slice(0, 300), text: text.slice(-4000) });
    }
  }
  if (!c.failed) {
    const seen = new Set<string>();
    for (const m of `${command}\n${c.text}`.matchAll(PICTURE_PATH)) if (seen.size < MAX_SHOTS) seen.add(m[1]!);
    // the page the picture shows: an explicit "page: <id>" in the call, else the url the call names (the service reads the file name last)
    const page = /\bpage:\s*([^\s"'`]+)/i.exec(command)?.[1] ?? null, url = s(c.input.url) || /https?:\/\/[^\s"'`)<>]+/.exec(`${command}\n${c.text}`)?.[0] || null;
    for (const path of seen) out.push({ kind: "shot", path, since: c.t0, tool: c.tool, ...(page ? { page } : {}), ...(url ? { url } : {}) });
  }
  return out;
}
