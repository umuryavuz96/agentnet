// AGENT-990: a file added inside the signed app breaks its seal, and macOS then says "damaged, move it to the Trash".
// Each case signs its own small copy (ad hoc) in a temp folder; no installed app and no real Trash is used.
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { addedByUse } from "../scripts/seal-smoke.js";
import { mend } from "../src/seal.js";

const REPO = join(import.meta.dir, "..", "..");
const root = mkdtempSync(join(tmpdir(), "agentnet-seal-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const valid = (app) => spawnSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]).status === 0;
const sign = (app) => execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", app], { stdio: "ignore" });

let n = 0;
function signedApp() {
  const app = join(root, `case ${++n}`, "agentnet desktop.app"), server = join(app, "Contents", "Resources", "server");
  put(join(app, "Contents", "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>agentnet desktop</string><key>CFBundleIdentifier</key><string>dev.agentnet.seal-test</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`);
  mkdirSync(join(app, "Contents", "MacOS"));
  copyFileSync("/usr/bin/true", join(app, "Contents", "MacOS", "agentnet desktop"));
  chmodSync(join(app, "Contents", "MacOS", "agentnet desktop"), 0o755);
  for (const f of ["scripts/pick-model.sh", "scripts/router-complexity.py", "config"]) cpSync(join(REPO, f), join(server, f), { recursive: true });
  put(join(server, "plugin", ".claude-plugin", "plugin.json"), "{}");
  sign(app);
  return { app, server };
}
/** What Claude Code adds to a --plugin-dir. */
const writeTypes = (server) => { for (const f of ["tsconfig.json", "claude-code/index.d.ts"]) put(join(server, "plugin", ".claude-plugin", "types", f), "x"); };

describe.skipIf(process.platform !== "darwin")("the app's seal", () => {
  test("the model picker, which the server runs from inside the app, adds no file to it", () => {
    const { app, server } = signedApp();
    expect(valid(app)).toBe(true);
    const { PYTHONDONTWRITEBYTECODE: _, PYTHONPYCACHEPREFIX: __, ...env } = process.env;
    const run = spawnSync("bash", [join(server, "scripts", "pick-model.sh"), "--mode-json", "--usage", "0"], { env: { ...env, HOME: root, AGENTNET_HOME: join(root, "home") } });
    expect(run.status).toBe(0);
    expect(readdirSync(join(server, "scripts")).sort()).toEqual(["pick-model.sh", "router-complexity.py"]);
    expect(valid(app)).toBe(true);
  });

  test("the server, its scripts, hooks and CLI, run from a signed copy of the app, leave the seal whole", async () => {
    const { app, server } = signedApp();
    for (const f of ["bin", "src", "scripts", "plugin", "hooks", "config", "assets", "package.json"]) cpSync(join(REPO, f), join(server, f), { recursive: true, filter: (from) => !from.includes("__pycache__") && !from.includes(".claude-plugin/types") });
    mkdirSync(join(server, "node_modules"));
    execFileSync(process.execPath, [join(REPO, "desktop", "scripts", "copy-runtime-deps.js"), REPO, server], { stdio: "ignore" }); // as bundle-server.sh
    sign(app);
    expect(valid(app)).toBe(true);
    expect(await addedByUse(server, process.execPath)).toEqual([]);
    expect(valid(app)).toBe(true); // codesign --verify --deep --strict
  }, 120_000);

  test("files a session added are taken out: the same app is whole again and stays where it is", async () => {
    const { app, server } = signedApp();
    writeTypes(server);
    expect(valid(app)).toBe(false); // what macOS calls damaged
    const { removed, damaged } = await mend(app);
    expect(removed.map((f) => f.slice(realpathSync(server).length + 1)).sort()).toEqual(["plugin/.claude-plugin/types/claude-code/index.d.ts", "plugin/.claude-plugin/types/tsconfig.json"]);
    expect(damaged).toBe("");
    expect(valid(app)).toBe(true);
    expect(readFileSync(join(server, "plugin", ".claude-plugin", "plugin.json"), "utf8")).toBe("{}");
    expect(await mend(app)).toEqual({ removed: [], damaged: "" });
  });

  test("a changed or missing file cannot be mended: it is named and the app is left alone", async () => {
    const { app, server } = signedApp();
    writeFileSync(join(server, "plugin", ".claude-plugin", "plugin.json"), "changed");
    rmSync(join(server, "scripts", "router-complexity.py"));
    const { removed, damaged } = await mend(app);
    expect(removed).toEqual([]);
    expect(damaged).toContain("2 files");
    expect(existsSync(join(app, "Contents", "MacOS", "agentnet desktop"))).toBe(true);
    expect(readFileSync(join(server, "plugin", ".claude-plugin", "plugin.json"), "utf8")).toBe("changed");
  });

  test("an added file outside the server folder is named, not removed", async () => {
    const { app } = signedApp(), extra = join(app, "Contents", "Resources", "extra.txt");
    put(extra, "x");
    expect((await mend(app)).damaged).toContain("1 file");
    expect(existsSync(extra)).toBe(true);
  });

  test("an app with no signature is not called damaged", async () => {
    const { app } = signedApp();
    execFileSync("/usr/bin/codesign", ["--remove-signature", app], { stdio: "ignore" });
    rmSync(join(app, "Contents", "_CodeSignature"), { recursive: true, force: true });
    expect(await mend(app)).toEqual({ removed: [], damaged: "" });
  });
});

test("no code of the app moves anything to the Trash", () => {
  const src = join(import.meta.dir, "..", "src");
  for (const f of readdirSync(src).filter((f) => f.endsWith(".js"))) expect([f, /trashItem|moveItemToTrash|\.Trash/.test(readFileSync(join(src, f), "utf8"))]).toEqual([f, false]);
});
