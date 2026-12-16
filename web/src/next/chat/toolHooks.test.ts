// The hooks of a tool call stand in its run box: the finished ones beside the call, the one that runs now in its place.
import { describe, expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { hookSlot } from "./hooks";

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
Object.assign(globalThis, { location: new URL("http://x/"), document: { addEventListener() {}, hidden: false, hasFocus: () => false, documentElement: { dataset: {} } } }); // some modules under it read the page
const { default: ToolRun } = await import("./ToolRun.vue");
const { chatCtx } = await import("./ctx");

const ctx = { picUrl: (p: string) => p, openFile() {}, openPicture() {} };
const rowsOf = (html: string) => html.slice(html.indexOf('class="rows"')); // the rows under the head
const draw = (props: Record<string, unknown>) => {
  const app = createSSRApp(ToolRun, { running: false, ms: 1200, open: true, opened: new Set<string>(), ...props });
  app.provide(chatCtx, ctx as never);
  return renderToString(app);
};
const step = (id: string, hooks?: unknown[]) => ({ id, ts: 1000, kind: "step", status: "ok", title: `Call ${id}`, tool: "bash", ...(hooks ? { hooks } : {}) });
const done = { id: "span:1:guard", event: "PreToolUse", name: "guard-bash.py", state: "ok", tool: "Bash", ms: 40 };

describe("hookSlot", () => {
  test("a Pre hook stands before its call, a Post hook after it, one with no known call under the last row", () => {
    expect(hookSlot(["a", "b"], { event: "PreToolUse", names: ["x"], use: "a" })).toEqual({ id: "a", before: true });
    expect(hookSlot(["a", "b"], { event: "PostToolUse", names: ["x"], use: "a" })).toEqual({ id: "a", before: false });
    expect(hookSlot(["a", "b"], { event: "PreToolUse", names: ["x"], use: "gone" })).toEqual({ id: "b", before: false });
    expect(hookSlot(["a"], { event: "PreToolUse", names: ["x"] })).toEqual({ id: "a", before: false });
    expect(hookSlot([], { event: "PreToolUse", names: ["x"] })).toBeNull();
    expect(hookSlot(["a"], null)).toBeNull();
  });
});

describe("the tool call box", () => {
  test("lists the hooks that ran for the call: name, event, time; the transcript had no line for them", async () => {
    const h = rowsOf(await draw({ items: [step("t1", [done, { ...done, id: "span:2:note", event: "PostToolUse", name: "note-run.sh", ms: 1500 }])] }));
    expect(h).toContain("guard-bash.py"); expect(h).toContain("before Bash"); expect(h).toContain("40 ms");
    expect(h).toContain("note-run.sh"); expect(h).toContain("after Bash"); expect(h).toContain("1.5 s");
    expect(h.indexOf("guard-bash.py")).toBeLessThan(h.indexOf("Call t1")); expect(h.indexOf("Call t1")).toBeLessThan(h.indexOf("note-run.sh"));
  });
  test("a hook that runs now shows inside the open box, beside its call, and no chip in the head", async () => {
    const hook = { key: "k", since: Date.now() - 2000, hook: { event: "PostToolUse", names: ["note-run.sh"], tool: "Bash", use: "t1" } };
    const all = await draw({ items: [step("t1"), step("t2")], running: true, hook }), h = rowsOf(all);
    expect(h).toContain("Hook running: note-run.sh, after Bash");
    expect(h.indexOf("Call t1")).toBeLessThan(h.indexOf("Hook running")); expect(h.indexOf("Hook running")).toBeLessThan(h.indexOf("Call t2")); // under t1, before t2
    expect(all.match(/Hook running/g)).toHaveLength(1);
  });
  test("folded, the running hook is the chip in the head", async () => {
    const hook = { key: "k", since: Date.now() - 2000, hook: { event: "PreToolUse", names: ["guard-bash.py"], tool: "Bash", use: "t1" } };
    const h = await draw({ items: [step("t1")], running: true, open: false, hook });
    expect(h.match(/Hook running/g)).toHaveLength(1); expect(h).toContain("guard-bash.py");
  });
  test("two hooks in a row fold into one row that opens to both; a hook that said no opens it", async () => {
    const post = { ...done, id: "span:3:z", event: "PostToolUse" }, two = [{ ...post, id: "span:1:g", name: "guard-bash.py" }, { ...post, id: "span:2:note", name: "note-run.sh", ms: 1500 }];
    const shut = rowsOf(await draw({ items: [step("t1", two)] }));
    expect(shut).toContain("2 hooks"); expect(shut).toContain("slowest note-run.sh"); expect(shut).not.toContain("guard-bash.py");
    const no = rowsOf(await draw({ items: [step("t1", [two[0], { ...two[1], state: "blocked" }])] }));
    expect(no).toContain("one said no"); expect(no).toContain("guard-bash.py"); expect(no).toContain("note-run.sh");
  });
});
