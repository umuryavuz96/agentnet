// One image through `codex exec` (AGENT-1303). The agents' own config turns the built-in image tool off (codexConfig.ts); this run
// uses the shared account folder, where the tool is still on, in a new temp folder with the workspace-write sandbox.
// It reads no login file. The folder of the account and the program come from codexConfig.ts, never from a fixed path.
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { accountHome, codexBinary } from "./codexConfig";
import type { ImageRequest, ImageResult } from "./types";

const PICTURE = /\.(png|jpe?g|webp)$/i;
export const NO_TOOL = "NO IMAGE TOOL";
/** The words sent to codex: use the image tool and put the file in the working folder. The reply NO IMAGE TOOL is the refusal. */
export const imagePrompt = (prompt: string, refs = 0): string => `Use your image generation tool to make one image of the following${refs ? ` (use the ${refs} attached image${refs > 1 ? "s" : ""} as reference: edit or combine ${refs > 1 ? "them" : "it"} as asked)` : ""}. Then save that image file in the current folder (copy it there if the tool saved it elsewhere). If you have no image generation tool, reply with exactly: ${NO_TOOL}\n\nImage: ${prompt}`;
/** Every picture under `dir`, newest first. */
function pictures(dir: string): string[] {
  const out: { f: string; t: number }[] = [];
  const walk = (d: string) => { for (const n of readdirSync(d, { withFileTypes: true })) { const f = join(d, n.name); if (n.isDirectory()) walk(f); else if (PICTURE.test(n.name)) out.push({ f, t: statSync(f).mtimeMs }); } };
  try { walk(dir); } catch { /* the folder is gone */ }
  return out.sort((a, b) => b.t - a.t).map((x) => x.f);
}
export interface ImageDeps { bin?: string; home?: string }

export async function codexGenerateImage(req: ImageRequest, deps: unknown = {}): Promise<ImageResult> {
  const d = deps as ImageDeps, work = mkdtempSync(join(tmpdir(), "agentnet-image-"));
  try {
    const proc = Bun.spawn([d.bin ?? codexBinary(), "exec", "-s", "workspace-write", "--skip-git-repo-check", "-C", work, imagePrompt(req.prompt, req.images?.length ?? 0), ...(req.images?.length ? ["-i", ...req.images] : [])], { cwd: work, env: { ...process.env, CODEX_HOME: d.home ?? accountHome() }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; proc.kill(); }, req.timeoutMs);
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    await proc.exited; clearTimeout(timer);
    if (timedOut) return { ok: false, code: "timeout", reason: "the image took too long and was stopped" };
    const said = `${out}\n${err}`;
    const file = pictures(work)[0];
    if (file) return { ok: true, bytes: new Uint8Array(readFileSync(file)), ext: extname(file).toLowerCase() };
    if (/usage limit|quota|rate limit/i.test(said)) return { ok: false, code: "quota", reason: "the image quota is reached; try again later" };
    if (out.split("\n").some((l) => l.trim() === NO_TOOL)) return { ok: false, code: "no-tool", reason: "codex has no image tool on this account" };
    return { ok: false, code: "failed", reason: "codex made no image file" };
  } catch (e) {
    return { ok: false, code: "failed", reason: `codex did not run: ${(e as Error).message.slice(0, 120)}` };
  } finally { rmSync(work, { recursive: true, force: true }); }
}
