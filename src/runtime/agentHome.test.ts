import { afterEach, describe, expect, test } from "bun:test";
import { lstatSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureAgentHome, HOME_LINKS } from "./agentHome";

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "ah-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe("ensureAgentHome", () => {
  test("links the short list that exists and nothing else", () => {
    const real = tmp(), home = join(tmp(), "h");
    writeFileSync(join(real, ".gitconfig"), "[user]\n");
    mkdirSync(join(real, ".ssh")); mkdirSync(join(real, ".config/gh"), { recursive: true });
    mkdirSync(join(real, ".agents/skills/owner-skill"), { recursive: true }); mkdirSync(join(real, ".codex")); mkdirSync(join(real, ".gemini"));
    const made = ensureAgentHome(home, { realHome: real });
    expect(made.sort()).toEqual([".config/gh", ".gitconfig", ".ssh"]);
    expect(readlinkSync(join(home, ".gitconfig"))).toBe(join(real, ".gitconfig"));
    expect(readlinkSync(join(home, ".config/gh"))).toBe(join(real, ".config/gh"));
    for (const shut of [".agents", ".codex", ".gemini", ".claude"]) expect(existsSync(join(home, shut))).toBe(false);
  });
  test("a second call keeps the links; a wrong link is fixed; a real entry stays", () => {
    const real = tmp(), home = join(tmp(), "h");
    writeFileSync(join(real, ".gitconfig"), "x"); mkdirSync(join(real, ".ssh"));
    ensureAgentHome(home, { realHome: real });
    rmSync(join(home, ".gitconfig")); symlinkSync("/nowhere", join(home, ".gitconfig"));
    rmSync(join(home, ".ssh")); mkdirSync(join(home, ".ssh")); writeFileSync(join(home, ".ssh", "own"), "1");
    ensureAgentHome(home, { realHome: real });
    expect(readlinkSync(join(home, ".gitconfig"))).toBe(join(real, ".gitconfig"));
    expect(lstatSync(join(home, ".ssh")).isSymbolicLink()).toBe(false);
    expect(existsSync(join(home, ".ssh", "own"))).toBe(true);
  });
  test("extra paths link; a path outside HOME is refused; the real HOME as home links nothing", () => {
    const real = tmp(), home = join(tmp(), "h");
    mkdirSync(join(real, ".foo"));
    expect(ensureAgentHome(home, { realHome: real, extra: [".foo"] })).toEqual([".foo"]);
    expect(() => ensureAgentHome(home, { realHome: real, extra: ["../x"] })).toThrow();
    expect(ensureAgentHome(real, { realHome: real })).toEqual([]);
  });
  test("the list holds no provider home or skill folder", () => {
    for (const p of HOME_LINKS) expect(p).not.toMatch(/codex|gemini|claude|agents|antigravity/);
  });
});
