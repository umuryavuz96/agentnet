// AGENT-1303: the codex exec run behind Runtime.generateImage, on a fake codex. No real codex, no login.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexGenerateImage, imagePrompt } from "./codexImage";
import { codexRuntime } from "./codex";

const FAKE = join(import.meta.dir, "..", "..", "test", "fixtures", "codex", "fake-codex-image.ts");
const base = mkdtempSync(join(tmpdir(), "codex-img-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));
const run = (mode: string, timeoutMs = 20_000) => {
  const log = join(base, `${mode}.log`); process.env.FAKE_IMAGE_MODE = mode; process.env.FAKE_CODEX_LOG = log;
  return codexGenerateImage({ prompt: "a red kite", timeoutMs }, { bin: FAKE, home: join(base, "account") }).then((r) => ({ r, log }));
};

describe("codexGenerateImage", () => {
  test("gives the bytes of the image; runs exec in workspace-write in a temp folder, with the account folder as CODEX_HOME", async () => {
    const { r, log } = await run("ok");
    expect(r).toMatchObject({ ok: true, ext: ".png" });
    expect(r.ok && [...r.bytes.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
    const seen = JSON.parse(readFileSync(log, "utf8").trim());
    expect(seen.args.slice(0, 3)).toEqual(["exec", "-s", "workspace-write"]);
    expect(seen.args.at(-1)).toBe(imagePrompt("a red kite"));
    expect(seen.codexHome).toBe(join(base, "account"));
    expect(seen.cwd).toContain("agentnet-image-");
  });
  test("says no image tool when codex answers NO IMAGE TOOL", async () => { expect((await run("none")).r).toMatchObject({ ok: false, code: "no-tool" }); });
  test("says quota when codex reports its usage limit", async () => { expect((await run("quota")).r).toMatchObject({ ok: false, code: "quota" }); });
  test("says failed when codex writes no image file", async () => { expect((await run("nofile")).r).toMatchObject({ ok: false, code: "failed" }); });
  test("stops a slow run and says timeout", async () => {
    const t0 = Date.now(), { r } = await run("slow", 400);
    expect(r).toMatchObject({ ok: false, code: "timeout" }); expect(Date.now() - t0).toBeLessThan(5000);
  });
  test("a missing program is a plain failure, never a throw", async () => {
    expect(await codexGenerateImage({ prompt: "x", timeoutMs: 1000 }, { bin: join(base, "none"), home: base })).toMatchObject({ ok: false, code: "failed" });
  });
  test("the Codex runtime has the hook", () => { expect(typeof codexRuntime().generateImage).toBe("function"); });
});
