// G1035 G1/G2: the transcript folder of a working dir is keyed on the real folder, the same rule as hasConversation.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectDir } from "./claude";
import { transcriptSlug } from "./claudeStart";

test("projectDir of a symlinked work folder is the folder of its real target", () => {
  const s = realpathSync(mkdtempSync(join(tmpdir(), "an-pd-"))); mkdirSync(join(s, "repo")); symlinkSync("repo", join(s, "work"));
  expect(projectDir(join(s, "work"))).toBe(projectDir(join(s, "repo")));
  expect(projectDir(join(s, "work")).endsWith(transcriptSlug(join(s, "repo")))).toBe(true);
});
