// A fake release setup in a temp dir: a bare origin, a seed clone that publishes releases, and a work clone that is the
// "install" under test. The work clone starts on v0.3.0; newer tags exist only on origin until fetched.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };

export function sh(cwd: string, ...args: string[]): string {
  const p = Bun.spawnSync(["git", ...args], { cwd, env: ENV, stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr.toString()}`);
  return p.stdout.toString().trim();
}

export interface Fixture {
  dir: string; origin: string; seed: string; work: string; home: string;
  /** Commit a release on the seed repo and push it: bumps package.json, adds a CHANGELOG section, tags vX.Y.Z. */
  release(version: string, note?: string): string;
}

const CHANGELOG_HEAD = "# Changelog\n\n";

const pkg = (v: string) => JSON.stringify({ name: "agentnet", version: v, repository: { type: "git", url: "git+https://github.com/umuryavuz96/agentnet.git" } }, null, 2) + "\n";

/** release() for one seed clone; `state.log` holds the CHANGELOG sections so far. */
const releaser = (seed: string, state: { log: string }): Fixture["release"] => (version, note = `Release ${version}.`) => {
  state.log = `## ${version}\n\n${note}\n\n` + state.log;
  writeFileSync(join(seed, "package.json"), pkg(version));
  writeFileSync(join(seed, "CHANGELOG.md"), CHANGELOG_HEAD + state.log);
  sh(seed, "add", "-A");
  sh(seed, "commit", "-m", `release ${version}`);
  const c = sh(seed, "rev-parse", "HEAD");
  sh(seed, "tag", `v${version}`);
  sh(seed, "push", "origin", "main", "--tags");
  return c;
};

const paths = (dir: string) => ({ dir, origin: join(dir, "origin.git"), seed: join(dir, "seed"), work: join(dir, "work"), home: join(dir, "home") });

/** The git setup: about 27 processes, so it runs once per test process and every fixture is a copy of it. */
function buildTemplate(): { dir: string; log: string } {
  const { dir, origin, seed, work, home } = paths(mkdtempSync(join(tmpdir(), "an-upd-tpl-")));
  mkdirSync(home);
  sh(dir, "init", "--bare", "-b", "main", origin);
  sh(dir, "init", "-b", "main", seed);
  sh(seed, "remote", "add", "origin", origin);
  mkdirSync(join(seed, "web"));
  writeFileSync(join(seed, ".gitignore"), "node_modules/\nweb/dist/\nweb/dist.*/\n");
  writeFileSync(join(seed, "bun.lock"), "{}\n");
  writeFileSync(join(seed, "web", "vite.config.ts"), "export default {};\n");
  const state = { log: "" }, release = releaser(seed, state);
  release("0.3.0");
  sh(dir, "clone", "-b", "main", origin, work);
  // After the clone, publish the rest. The work clone has not seen them.
  release("0.3.1");
  sh(seed, "tag", "v0.4.0-rc1"); // an rc tag on the 0.3.1 commit: must be ignored
  sh(seed, "tag", "nightly");
  release("0.4.0");
  sh(seed, "push", "origin", "--tags");
  // The old web build, untracked like the real web/dist.
  mkdirSync(join(work, "web", "dist"), { recursive: true });
  writeFileSync(join(work, "web", "dist", "index.html"), "old build");
  return { dir, log: state.log };
}

let template: ReturnType<typeof buildTemplate> | undefined;

export function makeFixture(): Fixture {
  template ??= buildTemplate();
  const f = paths(mkdtempSync(join(tmpdir(), "an-upd-")));
  cpSync(template.dir, f.dir, { recursive: true });
  // The two clones hold the absolute path of their origin: point it at this copy.
  for (const repo of [f.seed, f.work]) {
    const config = join(repo, ".git", "config");
    writeFileSync(config, readFileSync(config, "utf8").replaceAll(template.dir, f.dir));
  }
  return { ...f, release: releaser(f.seed, { log: template.log }) };
}
