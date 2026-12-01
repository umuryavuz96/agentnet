// The card drawn on the server: Bun compiles the .vue files it imports with Vue's own compiler.
import { describe, expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import type { BgRow } from "../../net";
import { applyJob, type JobEvent } from "./tail";

plugin({
  name: "vue-ssr",
  setup(b) {
    b.onLoad({ filter: /\.vue$/ }, ({ path }) => {
      const { descriptor } = parse(readFileSync(path, "utf8"), { filename: path });
      const c = compileScript(descriptor, { id: "t", inlineTemplate: true, templateOptions: { ssr: true, ssrCssVars: [] } });
      return { contents: c.content, loader: "ts" };
    });
  },
});
const { default: RunningPin } = await import("./RunningPin.vue");

const row: BgRow = { id: "bg:a", kind: "shell", label: "Run the tide server", state: "running", startedAt: Date.now() - 65_000, endedAt: null };
const job = (over: Partial<JobEvent>, lines: string[] = ["tick 1", "tick 2 <b>"]) =>
  applyJob(undefined, { id: "bg:a", label: row.label, startedAt: row.startedAt, state: "running", exit: null, endedAt: null, output: { reset: true, lines, partial: "" }, ...over });
const draw = (props: Record<string, unknown>) => renderToString(createSSRApp(RunningPin, { row, open: false, ...props }));

describe("RunningPin", () => {
  test("folded and running: the latest line under the name, a timer, no log", async () => {
    const h = await draw({ job: job({}) });
    expect(h).toContain('data-state="running"');
    expect(h).toContain("tick 2 &lt;b&gt;");
    expect(h).toContain("1m 5s");
    expect(h).not.toContain('role="log"');
  });
  test("the line under the name is there before any output, so nothing moves when it comes", async () => {
    expect(await draw({})).toMatch(/class="last"[^>]*>No output yet</);
  });
  test("open: the command and the log with every line", async () => {
    const h = await draw({ open: true, job: job({}) });
    expect(h).toContain('role="log"');
    expect(h).toContain("tick 1");
    expect(h).not.toContain('class="last"');
    expect(h).toContain("<pre");
  });
  test("done keeps the exit code and the final lines", async () => {
    const h = await draw({ open: true, job: job({ state: "done", exit: 0, endedAt: row.startedAt + 3000 }) });
    expect(h).toContain("exit 0");
    expect(h).toContain("3.0s");
    expect(h).toContain("tick 2");
  });
  test("stopped: the word, and no timer", async () => {
    const h = await draw({ job: job({ state: "stopped", endedAt: Date.now() }) });
    expect(h).toContain('data-state="stopped"');
    expect(h).toContain(">stopped</span>");
    expect(h).not.toContain("meta time");
  });
  test("a monitor has no output line", async () => {
    expect(await draw({ row: { ...row, kind: "monitor" } })).not.toContain('class="last"');
  });
});
