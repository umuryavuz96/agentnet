// The agent mark draws the maker's logo of the agent's provider, a hue circle when it has none, and dims a stopped agent. Rendered, not read as source.
import { describe, expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
plugin({
  name: "vue-ssr-agent-mark",
  setup(b) {
    b.onLoad({ filter: /\.vue$/ }, ({ path }) => {
      const { descriptor } = parse(readFileSync(path, "utf8"), { filename: path });
      const c = compileScript(descriptor, { id: "t", inlineTemplate: true, templateOptions: { ssr: true, ssrCssVars: [] } });
      return { contents: c.content, loader: "ts" };
    });
  },
});
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
(globalThis as { document?: unknown }).document ??= { hidden: false, addEventListener() {}, removeEventListener() {} }; // net.ts listens to visibility
const { net } = await import("../../net");
const AgentMark = (await import("./AgentMark.vue")).default;
const mark = { viewBox: "0 0 24 24", paths: [{ d: "M0 0h24v24H0z", fill: "#123456" }] };
const row = (name: string, o: object) => ({ id: name, name, life: "live", state: "idle", ...o }) as never;
const html = (props: object) => renderToString(createSSRApp({ render: () => h(AgentMark, props) }));

describe("agent mark", () => {
  test("a row with a mark draws the maker's svg, not the circle", async () => {
    net.agents = { a: row("web-dev-1", { providerMark: mark }) } as never;
    const out = await html({ name: "web-dev-1", size: 20 });
    expect(out).toContain("<svg");
    expect(out).toContain("#123456");
    expect(out).not.toContain("am-dot");
    expect(out).toContain("width:20px");
  });
  test("an unknown name, and a row with no mark, draw the hue circle at the same size", async () => {
    net.agents = { a: row("web-dev-2", { providerMark: null }) } as never;
    for (const name of ["nobody-1", "web-dev-2"]) {
      const out = await html({ name, size: 18 });
      expect(out).toContain("am-dot");
      expect(out).toContain("--h:");
      expect(out).toContain("<circle");
      expect(out).not.toContain("#123456");
      expect(out).toContain("width:18px");
    }
  });
  test("a stopped agent is dimmed; a live one is not", async () => {
    net.agents = { a: row("web-dev-3", { providerMark: mark, life: "gone" }), b: row("web-dev-4", { providerMark: mark }) } as never;
    expect(await html({ name: "web-dev-3" })).toContain('class="am stopped"');
    expect(await html({ name: "web-dev-4" })).not.toContain("stopped");
    expect(await html({ name: "web-dev-4", state: "stopped" })).toContain('class="am stopped"');
  });
  test("a row that reads Stopped (asleepAt set, presence stopped) is dimmed; an asleep one is not", async () => {
    net.agents = {
      a: row("web-dev-5", { providerMark: mark, asleepAt: 1, presence: { state: "stopped" } }),
      b: row("web-dev-6", { providerMark: mark, asleepAt: 1, presence: { state: "asleep" } }),
    } as never;
    expect(await html({ name: "web-dev-5" })).toContain('class="am stopped"');
    expect(await html({ name: "web-dev-6" })).not.toContain("stopped");
  });
  test("a row that isStopped stays dimmed when the caller passes state idle or running", async () => {
    net.agents = { a: row("web-dev-7", { providerMark: mark, asleepAt: 1, presence: { state: "stopped" } }) } as never;
    expect(await html({ name: "web-dev-7", state: "idle" })).toContain('class="am stopped"');
    expect(await html({ name: "web-dev-7", state: "running" })).toContain('class="am stopped"');
  });
});
