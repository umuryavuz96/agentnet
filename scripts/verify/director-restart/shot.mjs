// Headless 1920 shots of the page while the director restarts on a scratch home (run.sh DR_HOOK). Usage: shot.mjs <url> <outdir>
// Signs in with `agentnet login` of the scratch home, presses Restart fresh in the page, writes the handoff, and shoots the Starting banner.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url) // PLAYWRIGHT_FROM: any file next to a node_modules that holds playwright;
const { chromium } = require("playwright");
const [url, out = "/tmp/dr-shots"] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const link = execFileSync(process.env.BUN_BIN ?? "bun", ["run", `${process.env.DR_REPO}/src/cli.ts`, "login"], { encoding: "utf8", env: { ...process.env, AGENTNET_URL: url } }).match(/https?:\/\/\S+/)?.[0];
const b = await chromium.launch({ headless: true, channel: "chrome" });
const p = await (await b.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
await p.goto(link ?? url); await p.waitForTimeout(4000);
await p.screenshot({ path: `${out}/0-home-1920.png` });
await p.locator("text=root").first().click();
await p.waitForTimeout(2500);
await p.getByLabel("Director actions").click();
await p.waitForTimeout(600);
await p.getByText("Restart", { exact: false }).last().click();
await p.waitForTimeout(800);
await p.screenshot({ path: `${out}/1-dialog-1920.png` });
await p.getByRole("button", { name: "Restart fresh" }).click(); // the dialog's confirm
const t0 = Date.now();
await p.waitForTimeout(3200);
await p.screenshot({ path: `${out}/2-starting-3s-1920.png` });
// the director writes its handoff (the stand-in never does): the watcher of the folder of this run must act within seconds of it
const state = () => p.evaluate(async () => (await (await fetch("v1/panel/director")).json()).restart ?? null);
const first = await state(); console.log("restart state at +3 s:", first?.state, "handoff:", first?.handoff ? "named" : "none");
if (first?.handoff) writeFileSync(first.handoff, "# handoff written by the scratch run\nopen job: none\n");
const wrote = Date.now();
await p.waitForTimeout(1500);
await p.screenshot({ path: `${out}/3-after-handoff-1920.png` });
for (let i = 0; i < 40 && (await state())?.state !== "done"; i++) await p.waitForTimeout(500);
console.log(`restart state: ${(await state())?.state}, ${((Date.now() - wrote) / 1000).toFixed(1)} s after the handoff was written`);
await p.waitForTimeout(1500);
await p.screenshot({ path: `${out}/4-done-1920.png` });
console.log("banners:", await p.evaluate(() => [...document.querySelectorAll(".bn")].map((e) => e.textContent).join(" || ")));
await b.close();
