// The start check with the real Electron: a copy of src/ whose main.js is a small stand-in.
import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startCheck } from "../scripts/start-check.js";

// in plain Node: the path of its binary. The repository's tests also run without desktop/'s packages: skip then.
let electron;
try { electron = require("electron"); } catch { /* not installed */ }
const src = join(import.meta.dir, "..", "src");
const dirs = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const run = (main, options = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "agentnet-start-test-"));
  dirs.push(dir);
  // laid out like the repository: desktop/src beside src/core/defaults.json, which the server's address is read from
  const app = join(dir, "desktop");
  cpSync(src, join(app, "src"), { recursive: true });
  cpSync(join(import.meta.dir, "..", "..", "src", "core", "defaults.json"), join(dir, "src", "core", "defaults.json"));
  writeFileSync(join(app, "src", "main.js"), main);
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "start-check-test", main: "src/start.js" }));
  return startCheck(electron, { args: [app], seconds: 30, ...options });
};

/** A main process that serves one page on the run's port and loads it. */
const serving = (status) => `
  const { app, BrowserWindow } = require("electron");
  const http = require("node:http");
  app.whenReady().then(() => {
    http.createServer((_q, res) => res.writeHead(${status}).end("<p>app</p>")).listen(Number(process.env.AGENTNET_PORT), "127.0.0.1", () => {
      new BrowserWindow({ show: false }).loadURL("http://127.0.0.1:" + process.env.AGENTNET_PORT + "/");
    });
  });
`;
const failed = async (main, why, options) => {
  const r = await run(main, options);
  expect(r.ok).toBe(false);
  expect(r.output + r.why).toContain(why);
  return r;
};

describe.skipIf(!electron)("start check", () => {
  test("the server's page in a window is a healthy start", async () => {
    expect(await run(serving(200))).toMatchObject({ ok: true, why: "" });
  }, 60_000);

  // exit 1 well inside the time limit: a blocking dialog would end in "no healthy start"
  test("a throw in the main process ends with the error", async () => {
    const r = await failed(`throw new Error("boom at start");`, "boom at start");
    expect(r.why).toBe("it ended with 1");
  }, 60_000);

  test("a main.js that does not parse ends with the error", async () => {
    const r = await failed(`<<<<<<< HEAD\nconst a = 1;\n>>>>>>> other\n`, "SyntaxError");
    expect(r.why).toBe("it ended with 1");
  }, 60_000);

  test("an unhandled rejection ends with the error", async () => {
    const r = await failed(`require("electron").app.whenReady().then(() => { throw new Error("late boom"); });`, "late boom");
    expect(r.why).toBe("it ended with 1");
  }, 60_000);

  test("an error page is not a healthy start", async () => {
    await failed(serving(500), "HTTP 500");
  }, 60_000);

  test("the app's page that says the server is down ends with its reason", async () => {
    await failed(`
      const { app, BrowserWindow } = require("electron");
      app.whenReady().then(() => new BrowserWindow({ show: false }).loadFile(require("node:path").join(__dirname, "offline.html"), { query: { state: "down", detail: "port taken" } }));
    `, "port taken");
  }, 60_000);

  test("a quit without a loaded window is not a healthy start", async () => {
    await failed(`require("electron").app.quit();`, "quit before its window loaded");
  }, 60_000);

  test("a start that never loads a window runs into the time limit", async () => {
    await failed(`setInterval(() => {}, 1000); require("electron").app.on("window-all-closed", () => {});`, "no healthy start within 5 s", { seconds: 5 });
  }, 60_000);
});
