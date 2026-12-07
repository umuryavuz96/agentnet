import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { GH_BIN, GH_DUMMY } from "./gh-guard";

const ROOT = resolve(import.meta.dir, "..");
const STUB = join(GH_BIN, "gh");
const text = (b: Uint8Array) => new TextDecoder().decode(b).trim();

describe("no test reaches the owner's gh login", () => {
  test("Bun.spawnSync and Bun.spawn run the stub, also with the caller's own env", async () => {
    for (const env of [undefined, { PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", HOME: process.env.HOME! }]) {
      const s = Bun.spawnSync(["gh", "auth", "status"], env ? { env, stderr: "pipe" } : { stderr: "pipe" });
      expect(s.exitCode).toBe(1);
      expect(text(s.stderr)).toContain("blocked in tests");
      const p = Bun.spawn({ cmd: ["gh", "api", "-X", "POST", "x"], ...(env ? { env } : {}), stderr: "pipe" });
      expect(await new Response(p.stderr).text()).toContain("blocked in tests");
      expect(await p.exited).toBe(1);
    }
  });
  test("a shell, Bun.$ and child_process find the stub and the dummy tokens", async () => {
    const sh = text(Bun.spawnSync(["sh", "-c", "command -v gh; echo $GH_TOKEN; echo $GITHUB_TOKEN; ls -A \"$GH_CONFIG_DIR\" | wc -l"]).stdout).split("\n").map((x) => x.trim());
    expect(sh).toEqual([STUB, GH_DUMMY, GH_DUMMY, "0"]);
    // `which` is built into the Bun shell; `command` is not, and Linux has no program of that name
    expect((await Bun.$`which gh`.text()).trim()).toBe(STUB);
    expect(execFileSync("sh", ["-c", "command -v gh"]).toString().trim()).toBe(STUB);
  });
  test("no real gh runner can be selected for a review", async () => {
    const reviews = await import("../src/net/works/reviews") as Record<string, unknown>;
    expect(Object.keys(reviews).filter((k) => /gh|runner|dryRun/i.test(k))).toEqual([]);
    expect(readFileSync(join(ROOT, "src/net/works/reviews.ts"), "utf8")).not.toMatch(/spawn|\bgh\b|child_process/);
  });
  // bun reads bunfig.toml only in the folder it runs in
  test("every folder above a test file has a bunfig.toml that loads the preload", () => {
    const missing = new Set<string>();
    for (const file of new Bun.Glob("**/*.{test,spec}.{ts,tsx,js,mjs}").scanSync({ cwd: ROOT })) {
      if (file.includes("node_modules")) continue;
      for (let d = dirname(join(ROOT, file)); d !== ROOT; d = dirname(d)) {
        const f = join(d, "bunfig.toml");
        if (!existsSync(f) || !readFileSync(f, "utf8").includes(`preload = ["${relative(d, join(ROOT, "test/preload.ts")).replace(/^(?!\.)/, "./")}"]`)) missing.add(relative(ROOT, d));
      }
    }
    expect([...missing].sort()).toEqual([]);
  });
});
