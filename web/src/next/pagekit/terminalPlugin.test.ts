import { describe, expect, test } from "bun:test";
import "vue"; // loaded first: it would take the stand-in document below for a real one

const g = globalThis as unknown as Record<string, unknown>;
const added = Object.entries({ location: { href: "http://agentnet.test/", hash: "", pathname: "/" }, document: { hidden: false, addEventListener() {} } }).filter(([key]) => !(key in g));
for (const [key, value] of added) g[key] = value;
const tpm = await import("./terminalPlugin");
for (const [key] of added) delete g[key];

const st = (state: string, o: object = {}) => ({ state, installed: state !== "not-installed" && state !== "no-claude", installedVersion: "0.8.2", appVersion: "0.8.3", marketplacePath: null, appPath: "/app", ...o }) as import("./terminalPlugin").PluginStatus;

describe("words", () => {
  test("pill and button per state", () => {
    expect(tpm.pill(st("not-installed"))).toEqual({ text: "Not installed", tone: "neutral" });
    expect(tpm.pill(st("current", { installedVersion: "0.8.3" }))).toEqual({ text: "Installed v0.8.3", tone: "ok" });
    expect(tpm.pill(st("update"))).toEqual({ text: "v0.8.2, app has v0.8.3", tone: "warn" });
    expect(tpm.mainButton(st("not-installed"))).toEqual({ label: "Use agentnet in terminal sessions", disabled: false });
    expect(tpm.mainButton(st("update"))).toEqual({ label: "Update", disabled: false });
    expect(tpm.mainButton(st("current"))).toEqual({ label: "Up to date", disabled: true });
    expect(tpm.mainButton(st("no-claude")).disabled).toBe(true);
    expect(tpm.mainButton(null).disabled).toBe(true);
    expect(tpm.hint(st("no-claude"))).toContain("Install Claude Code first");
  });
});

describe("calls", () => {
  test("load reads the panel route; install and uninstall POST to it and keep the answer", async () => {
    const real = globalThis.fetch, seen: string[] = [];
    let state = "not-installed";
    globalThis.fetch = (async (path: string, init: RequestInit = {}) => {
      seen.push(`${init.method ?? "GET"} ${path}`);
      if (init.method === "POST") state = path.endsWith("/uninstall") ? "not-installed" : "current";
      return new Response(JSON.stringify(st(state)), { status: 200 });
    }) as unknown as typeof fetch;
    try {
      await tpm.load(); expect(tpm.tp.status?.state).toBe("not-installed");
      await tpm.run("install"); expect(tpm.tp.status?.state).toBe("current");
      await tpm.run("uninstall"); expect(tpm.tp.status?.state).toBe("not-installed");
    } finally { globalThis.fetch = real; }
    expect(seen).toEqual(["GET /v1/panel/plugin-install", "POST /v1/panel/plugin-install", "POST /v1/panel/plugin-install/uninstall"]);
    expect(tpm.tp.busy).toBe(false);
  });
  test("a refusal shows its words, nothing else changes", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ detail: "Claude Code is not installed on this machine." }), { status: 409 })) as unknown as typeof fetch;
    try { await tpm.run("install"); } finally { globalThis.fetch = real; }
    expect(tpm.tp.error).toContain("not installed");
    expect(tpm.tp.busy).toBe(false);
  });
});
