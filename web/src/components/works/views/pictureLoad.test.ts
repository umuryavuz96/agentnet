// The Design tab's reads (PictureView load): an answer newer than the one on screen is applied, an older one is dropped.
// The Save race: saved() awaits load(), a rev change asks a second read, and the sheet left on the old counts.
// No DOM harness here: the component's own setup() runs with its imports passed in, and each read is answered by hand.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { compileScript, parse, registerTS } from "vue/compiler-sfc";
import * as vue from "vue";

registerTS(() => ts);
const file = join(import.meta.dir, "PictureView.vue");
const { content } = compileScript(parse(readFileSync(file, "utf8"), { filename: file }).descriptor, { id: "t", fs: { fileExists: existsSync, readFile: (f) => readFileSync(f, "utf8") } });
const body = new Bun.Transpiler({ loader: "ts" }).transformSync(content)
  .replace(/^import\s+(\{[^}]*\}|\w+)\s+from\s+("[^"]+");?/gm, (_, what: string, from: string) =>
    what.startsWith("{") ? `const ${what.replace(/\s+as\s+/g, ": ")} = deps[${from}];` : `const ${what} = deps[${from}].default;`)
  .replace("export default", "return");

type Read = { path: string; ok: (n: number) => void; fail: () => void };
const answer = (n: number) => ({ n, frames: [], flows: [], counts: {}, percent: null, compared: { n: 0, of: 0 }, removed: 0, note: null });

function view() {
  const reads: Read[] = [];
  const api = (path: string, init?: object) => new Promise((ok, no) => { reads.push({ path: init ? `POST ${path}` : path, ok: (n) => ok(answer(n)), fail: () => no(new Error("no")) }); });
  const stub = { default: {} };
  const deps: Record<string, unknown> = {
    vue, "../../../ui/Icon.vue": stub, "../CoverageRow.vue": stub, "../Tile.vue": stub, "./PictureFrame.vue": stub, "../FramesSheet.vue": stub, "./FlowMap.vue": stub, "./PagesMap.vue": stub,
    "../../../ui/api": { api, toast() {}, url: (p: string) => p },
    "../../../works/pictures": { flip: () => new Set(), groupFrames: () => [], keepLayout() {}, layoutOf: () => "pages", openLevel: () => ({ frame: null }), pendingSuggestion: () => null },
    "../../../works/panel": { setFrame() {}, up() {} },
    "../../../router": { route: vue.ref({ query: {} }) },
  };
  const component = new Function("deps", body)(deps);
  const props = vue.reactive({ workId: 1, rev: 0 });
  const scope = vue.effectScope();
  const s = scope.run(() => component.setup(props, { emit() {}, expose() {}, attrs: {}, slots: {} }))!;
  const shown = () => s.o?.value?.n ?? s.o?.n ?? null;
  const failed = () => s.failed?.value ?? s.failed;
  return { s, props, reads, shown, failed, stop: () => scope.stop() };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
/** a view that shows answer 1 */
async function opened() {
  const v = view();
  v.reads[0]!.ok(1);
  await settle();
  expect(v.shown()).toBe(1);
  return v;
}

test("a read that a newer one overtook still holds its data when await load() returns", async () => {
  const v = await opened();
  const first = v.s.load(); // saved()
  v.props.rev++; // the save's own change asks again
  await settle();
  expect(v.reads.length).toBe(3);
  v.reads[1]!.ok(2);
  await first;
  expect(v.shown()).toBe(2);
  v.reads[2]!.ok(3);
  await settle();
  expect(v.shown()).toBe(3);
  v.stop();
});

test("an older answer that arrives late is dropped", async () => {
  const v = await opened();
  void v.s.load(); void v.s.load();
  v.reads[2]!.ok(3);
  await settle();
  v.reads[1]!.ok(2);
  await settle();
  expect(v.shown()).toBe(3);
  v.stop();
});

test("an answer of the old work is dropped, before and after the new work answers", async () => {
  const v = await opened();
  void v.s.load(); void v.s.load(); // two reads of work 1 stay open
  v.props.workId = 2;
  await settle();
  expect(v.reads[3]!.path).toContain("/works/2/");
  v.reads[1]!.ok(2);
  await settle();
  expect(v.shown()).toBe(null);
  v.reads[3]!.ok(20);
  await settle();
  v.reads[2]!.ok(3);
  await settle();
  expect(v.shown()).toBe(20);
  v.stop();
});

test("only the newest read sets the failed state", async () => {
  const v = await opened();
  void v.s.load(); void v.s.load();
  v.reads[1]!.fail();
  await settle();
  expect(v.failed()).toBe(false);
  void v.s.load();
  v.reads[3]!.fail();
  await settle();
  expect(v.failed()).toBe(true);
  v.reads[2]!.ok(3); // older than the failed read, newer than the screen
  await settle();
  expect(v.shown()).toBe(3);
  expect(v.failed()).toBe(true);
  v.stop();
});

test("a read asked before Track all does not put the old frames back", async () => {
  const v = await opened();
  void v.s.load();
  const sent = v.s.track([7]);
  v.reads[2]!.ok(5);
  await sent;
  v.reads[1]!.ok(2);
  await settle();
  expect(v.shown()).toBe(5);
  v.stop();
});
