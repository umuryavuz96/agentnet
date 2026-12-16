// After the pasted code agy asks "Enter plan number (1-N, or q to cancel):". The owner's live test failed because we closed stdin after the code:
// "Error: login cancelled: no input was entered." The fake CLI (fixtures/fake-paste-cli.sh) now prints the agy prompt sequence.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOP, rootToken } from "../../../test/helpers";

const { Database } = await import("bun:sqlite");
(await import("../../core/db")).useDatabase(new Database(":memory:")); (await import("../store"))._reset();
const { dir } = await import("../../core/config");
const { buildApp, makeFetch } = await import("../../server");
const { antigravityConnect } = await import("../../runtime/antigravity");
const { claudeConnect } = await import("../../runtime/claude");
const p = await import("./providers");

const FAKE = join(import.meta.dir, "fixtures", "fake-paste-cli.sh");
const tmp = mkdtempSync(join(tmpdir(), "an-plan-")), agyHome = join(tmp, "agy-home");
const saved = { ...process.env };
const f = makeFetch(buildApp());
let root = "";
beforeAll(async () => { root = await rootToken(); mkdirSync(agyHome, { recursive: true }); Object.assign(process.env, { AGENTNET_ANTIGRAVITY_BIN: FAKE, AGENTNET_ANTIGRAVITY_ACCOUNT_HOME: agyHome, FAKE_DIR: tmp }); });
afterEach(() => { p.stopLogins(); p._resetSignIn(); for (const x of [".signed", ".lines", ".picks"]) rmSync(join(tmp, x), { force: true }); delete process.env.FAKE_PLANS; delete process.env.FAKE_BADURL; delete process.env.FAKE_PLANFMT; });
afterAll(() => { for (const k of ["AGENTNET_ANTIGRAVITY_BIN", "AGENTNET_ANTIGRAVITY_ACCOUNT_HOME", "FAKE_DIR", "FAKE_PLANS", "FAKE_BADURL", "FAKE_PLANFMT"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
const panel = async (path: string, body: unknown) => {
  const r = await f(new Request(`http://x/v1/panel/connections/providers/antigravity/${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${root}` }, body: JSON.stringify(body) }), LOOP);
  const t = await r.text(); return { status: r.status, text: t, json: t.startsWith("{") ? JSON.parse(t) : null };
};
const wait = async (ok: () => boolean) => { for (let i = 0; i < 150 && !ok(); i++) await Bun.sleep(30); };
const view = async () => (await p.listProviders()).find((x) => x.kind === "antigravity")!;
const picks = () => (existsSync(join(tmp, ".picks")) ? readFileSync(join(tmp, ".picks"), "utf8").trim().split("\n") : []);
const logText = () => { const x = join(dir("logs"), "agentnet.jsonl"); return existsSync(x) ? readFileSync(x, "utf8") : ""; };

test("one plan: the server answers 1 by itself and the sign-in ends connected (stdin was closed at c556d8d5: login cancelled)", async () => {
  process.env.FAKE_PLANS = "1";
  await p.startProvider("antigravity", { method: "paste-code" });
  await p.sendCode("antigravity", { code: "good-code" });
  await wait(() => existsSync(join(tmp, ".signed")));
  expect(picks()).toEqual(["1"]);
  let v = await view();
  for (let i = 0; i < 100 && v.login?.state === "waiting"; i++) { await Bun.sleep(30); v = await view(); }
  expect(v.status.connected).toBe(true);
  expect(v.login?.state ?? "done").toBe("done");
  expect(logText()).toContain('"provider choice auto"');
});

test("three plans: the row gets the choices, a pick through the panel route signs in, one write per prompt", async () => {
  process.env.FAKE_PLANS = "3";
  await p.startProvider("antigravity", { method: "paste-code" });
  await p.sendCode("antigravity", { code: "good-code" });
  let v = await view();
  for (let i = 0; i < 150 && v.login?.state !== "waiting-choice"; i++) { await Bun.sleep(30); v = await view(); }
  expect(v.login?.state).toBe("waiting-choice");
  expect(v.login?.choices).toEqual([{ n: 1, label: "Plan 1" }, { n: 2, label: "Plan 2" }, { n: 3, label: "Plan 3" }]);
  expect((await panel("choice", { n: 4 })).status).toBe(422);
  expect((await panel("choice", { n: 0 })).status).toBe(422);
  expect((await panel("choice", { n: "2" })).status).toBe(422);
  expect(picks()).toEqual([]);
  const ok = await panel("choice", { n: 2 });
  expect(ok.status).toBe(200);
  expect(ok.text).not.toContain("Plan 2");
  await wait(() => existsSync(join(tmp, ".signed")));
  expect(picks()).toEqual(["2"]);
  expect((await panel("choice", { n: 1 })).status).toBe(409); // no prompt waits now
  expect((await view()).status.connected).toBe(true);
});

test("the log holds no code and no choice label", async () => {
  process.env.FAKE_PLANS = "3";
  const n = logText().length;
  await p.startProvider("antigravity", { method: "paste-code" });
  await p.sendCode("antigravity", { code: "good-code" });
  await Bun.sleep(400);
  await panel("choice", { n: 3 });
  await wait(() => existsSync(join(tmp, ".signed"))); await Bun.sleep(200);
  const added = logText().slice(n);
  expect(added).not.toContain("Plan 3"); expect(added).not.toContain("good-code");
  expect(added).toContain('"provider choice sent"');
});

test("an invalid callback URL line becomes the reason in the row", async () => {
  process.env.FAKE_BADURL = "1";
  await p.startProvider("antigravity", { method: "paste-code" });
  await p.sendCode("antigravity", { code: "whatever" });
  let v = await view();
  for (let i = 0; i < 150 && v.login?.state !== "failed"; i++) { await Bun.sleep(30); v = await view(); }
  expect(v.login?.state).toBe("failed");
  expect(v.login?.reason).toContain("Invalid callback URL");
});

test("the prompt rule is data of the provider, not a branch of providers.ts; claude's list is modelled too", () => {
  const src = readFileSync(join(import.meta.dir, "providers.ts"), "utf8");
  expect(/antigravity|agy\b|claude/i.test(src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""))).toBe(false);
  const pr = antigravityConnect.paste!.prompts!;
  expect(pr.choice.exec("Enter plan number (1-3, or q to cancel): ")![1]).toBe("3");
  expect(pr.choices("Select a plan:\n  1. Free\n  2) Pro (best)\n  3. Ultra\nEnter plan number (1-3, or q to cancel): ")).toEqual([{ n: 1, label: "Free" }, { n: 2, label: "Pro (best)" }, { n: 3, label: "Ultra" }]);
  expect(pr.refused.test('Invalid selection "9". Enter a number between 1 and 3, or q to cancel.')).toBe(true);
  const cl = claudeConnect.paste!.prompts!;
  expect(cl.refused.test("That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt.")).toBe(true);
  expect(cl.choice.test("Paste code here > ")).toBe(false); // claude has no numbered prompt after the code
});

test("N comes from the prompt alone: no plan line parses, one plan still writes 1", async () => {
  Object.assign(process.env, { FAKE_PLANS: "1", FAKE_PLANFMT: "odd" });
  await p.startProvider("antigravity", { method: "paste-code" });
  await p.sendCode("antigravity", { code: "good-code" });
  await wait(() => existsSync(join(tmp, ".signed")));
  expect(picks()).toEqual(["1"]);
  expect((await view()).status.connected).toBe(true);
});

test("N comes from the prompt alone: no plan line parses, three plans still show buttons Plan 1..Plan 3", async () => {
  Object.assign(process.env, { FAKE_PLANS: "3", FAKE_PLANFMT: "odd" });
  await p.startProvider("antigravity", { method: "paste-code" });
  await p.sendCode("antigravity", { code: "good-code" });
  let v = await view();
  for (let i = 0; i < 150 && v.login?.state !== "waiting-choice"; i++) { await Bun.sleep(30); v = await view(); }
  expect(v.login?.choices).toEqual([{ n: 1, label: "Plan 1" }, { n: 2, label: "Plan 2" }, { n: 3, label: "Plan 3" }]);
  expect((await panel("choice", { n: 3 })).status).toBe(200);
  await wait(() => existsSync(join(tmp, ".signed")));
  expect(picks()).toEqual(["3"]);
});

test("a partial parse (2 of 3 plan lines parse) still shows all 3 buttons, named Plan 1..Plan 3; a pick of 3 signs in", async () => {
  Object.assign(process.env, { FAKE_PLANS: "3", FAKE_PLANFMT: "partial" });
  await p.startProvider("antigravity", { method: "paste-code" });
  await p.sendCode("antigravity", { code: "good-code" });
  let v = await view();
  for (let i = 0; i < 150 && v.login?.state !== "waiting-choice"; i++) { await Bun.sleep(30); v = await view(); }
  expect(v.login?.choices).toEqual([{ n: 1, label: "Plan 1" }, { n: 2, label: "Plan 2" }, { n: 3, label: "Plan 3" }]);
  expect(v.login?.noun).toBe("Plan");
  expect((await panel("choice", { n: 3 })).status).toBe(200);
  await wait(() => existsSync(join(tmp, ".signed")));
  expect(picks()).toEqual(["3"]);
  expect((await view()).status.connected).toBe(true);
});
