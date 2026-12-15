// The release workflow: every version string agrees, the bump writes all of them, and the notes are plain lines.
import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
// @ts-expect-error plain .mjs without types
import { FILES, nextVersion, setVersion, versions } from "../scripts/release-version.mjs";
// @ts-expect-error plain .mjs without types
import { changelogFor, linesFromSubjects, releaseNote } from "../scripts/release-notes.mjs";

const ROOT = join(import.meta.dir, "..");

describe("version sync", () => {
  test("package.json, the desktop app, its lock, the plugin, PLUGIN_VERSION and the manual say the same version", () => {
    const all = versions(ROOT) as { file: string; version: string }[];
    expect(all.map((v) => v.file)).toEqual(["package.json", "desktop/package.json", "desktop/package-lock.json", "plugin/claude/.claude-plugin/plugin.json", "plugin/claude/hooks/register.ts", "plugin/codex/agentnet/.codex-plugin/plugin.json", "plugin/gemini/gemini-extension.json", "plugin/AGENTNET-MANUAL.md", "plugin/claude/AGENTNET-MANUAL.md"]);
    expect(new Set(all.map((v) => v.version)).size).toBe(1);
    expect(all[0].version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test("set writes the new version into every file and nothing else", () => {
    const copy = mkdtempSync(join(tmpdir(), "agentnet-version-"));
    try {
      for (const { file } of FILES as { file: string }[]) { mkdirSync(join(copy, dirname(file)), { recursive: true }); cpSync(join(ROOT, file), join(copy, file)); }
      setVersion(copy, "9.8.7");
      expect((versions(copy) as { version: string }[]).map((v) => v.version)).toEqual(Array(FILES.length).fill("9.8.7"));
      const lock = JSON.parse(readFileSync(join(copy, "desktop/package-lock.json"), "utf8"));
      const before = JSON.parse(readFileSync(join(ROOT, "desktop/package-lock.json"), "utf8"));
      // dependency versions in the lock stay
      expect(lock.packages["node_modules/electron"].version).toBe(before.packages["node_modules/electron"].version);
      expect(readFileSync(join(copy, "package.json"), "utf8").replace("9.8.7", before.version)).toBe(readFileSync(join(ROOT, "package.json"), "utf8"));
    } finally { rmSync(copy, { recursive: true, force: true }); }
  });

  test("next version", () => {
    expect(["patch", "minor", "major", "1.0.0"].map((b) => nextVersion("0.8.2", b))).toEqual(["0.8.3", "0.9.0", "1.0.0", "1.0.0"]);
    expect(() => nextVersion("0.8.2", "0.8.2")).toThrow("not after");
    expect(() => nextVersion("0.8.2", "v1")).toThrow("use patch");
  });
});

describe("release notes", () => {
  test("feat and fix subjects become plain lines; chores, merges, releases, reverts and hashes go", () => {
    const out = linesFromSubjects([
      "fix(chat): dark link chips",
      'Revert "fix(chat): dark link chips"',
      "feat(map): cards keep their place 3ff5ee9",
      "fix: hook rows show at once (#12)",
      "chore(release): 0.8.2",
      "test: isolate home",
      "Merge fix/x: y",
      "agentnet 0.8.2",
    ]);
    expect(out).toBe("**New**\n\n- Cards keep their place.\n\n**Fixes**\n\n- Hook rows show at once.");
    expect(linesFromSubjects(["chore: x"])).toBe("- Maintenance release.");
  });

  test("a hand-written Unreleased section is the text and takes the version as its heading", () => {
    const text = "# Changelog\n\n## Unreleased (0.8.3)\n\n**Hooks**\n\n- Hooks show.\n\n## 0.8.2\n\nOld.\n";
    const { changelog, body } = changelogFor(text, "0.8.3", ["feat: ignored"]);
    expect(body).toBe("**Hooks**\n\n- Hooks show.");
    expect(changelog).toBe("# Changelog\n\n## 0.8.3\n\n**Hooks**\n\n- Hooks show.\n\n## 0.8.2\n\nOld.\n");
    expect(releaseNote("0.8.3", body)).toBe("# agentnet 0.8.3\n\n## Hooks\n\n- Hooks show.\n");
  });

  test("without one, a section from the commits goes above the last version", () => {
    const { changelog } = changelogFor("# Changelog\n\n## 0.8.2\n\nOld.\n", "0.8.3", ["fix: a thing"]);
    expect(changelog).toBe("# Changelog\n\n## 0.8.3\n\n**Fixes**\n\n- A thing.\n\n## 0.8.2\n\nOld.\n");
  });
});
