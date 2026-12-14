// The sync's private-name scan (scripts/sync-public.sh) over the tracked files, at merge time: a test runs before a merge, the sync
// only hours later. The names list (scripts/release-private.txt) is untracked: where it is missing (the public repo, CI) this skips.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "..");
// a worktree has no copy of the untracked list: read the main checkout's, found through the git common dir
const common = Bun.spawnSync(["git", "-C", REPO, "rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout.toString().trim();
const NAMES = process.env.AGENTNET_PRIVATE_NAMES
  || [join(REPO, "scripts", "release-private.txt"), common && join(common, "..", "scripts", "release-private.txt")].find((f) => f && existsSync(f)) || "";
const have = !!NAMES && existsSync(NAMES);

test.skipIf(!have)("no tracked file that the public repo gets holds a private name, in its text or its path", () => {
  const patterns = readFileSync(NAMES, "utf8").split("\n").filter((l) => l.trim() && !/^\s*#/.test(l));
  const ex = readFileSync(join(REPO, "scripts", "release-exclude.txt"), "utf8").split("\n").filter((l) => l.trim() && !l.startsWith("#"))
    .flatMap((l) => [`:(exclude,glob)${l}`, `:(exclude,glob)${l}/**`]);
  const args = patterns.flatMap((p) => ["-e", p]);
  const text = Bun.spawnSync(["git", "-C", REPO, "grep", "-lIE", ...args, "--", ".", ":(exclude)LICENSE", ...ex]).stdout.toString().trim();
  const files = Bun.spawnSync(["git", "-C", REPO, "ls-files", "--", ".", ...ex]).stdout.toString().split("\n");
  const paths = files.filter((f) => patterns.some((p) => new RegExp(p).test(f)));
  // only the file names show: the names themselves stay out of the test output
  expect({ text: text ? text.split("\n") : [], paths }).toEqual({ text: [], paths: [] });
});
