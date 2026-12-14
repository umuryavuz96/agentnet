// scripts/sync-public.sh against a temp private repo, a bare "public" remote and stub gh and gitleaks on PATH (neither the real
// GitHub nor a gitleaks install is needed). The stub gh merges the pull request into the base in the bare remote.
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// each test runs the script several times over real git repositories: far over 5 s on a busy machine
setDefaultTimeout(60_000);

const SCRIPT = resolve(import.meta.dir, "..", "scripts", "sync-public.sh");
const NAME = "zebracorn"; // the planted private name
const WHO = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@users.noreply.github.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@users.noreply.github.com" };

const GH = `#!/bin/sh
echo "$*" >> "$STUB_LOG"
case "$1 $2" in
  "pr create")
    while [ $# -gt 0 ]; do case "$1" in --base) echo "$2" > "$STUB_DIR/base" ;; --head) echo "$2" > "$STUB_DIR/head" ;; esac; shift; done
    echo https://github.com/o/r/pull/7 ;;
  "pr checks") [ -z "$STUB_CI_FAIL" ] || { echo "test fail"; exit 1; } ;;
  "pr merge")
    base=$(cat "$STUB_DIR/base"); head=$(cat "$STUB_DIR/head"); w=$(mktemp -d "$STUB_DIR/merge.XXXXXX")
    git clone -q -b "$base" "$STUB_REMOTE" "$w" && git -C "$w" -c user.name=t -c user.email=t@users.noreply.github.com merge -q --no-ff -m "Merge pull request #7 from o/$head" "origin/$head" && git -C "$w" push -q origin "$base" ;;
esac
`;
// as gitleaks: a hit is "path:rule:line", and .gitleaksignore of the working folder lists the ones to pass
const GITLEAKS = `#!/bin/sh
rc=0
for hit in $(grep -rn PLANTEDSECRET . | sed -E 's#^\\./([^:]*):([0-9]+):.*#\\1:fake:\\2#'); do
  grep -qxF "$hit" .gitleaksignore 2>/dev/null || rc=1
done
exit $rc
`;

function git(cwd: string, ...args: string[]) {
  const p = Bun.spawnSync(["git", "-C", cwd, ...args], { env: { ...process.env, ...WHO } });
  if (p.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr.toString()}`);
  return p.stdout.toString().trim();
}
function put(repo: string, file: string, text: string) {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), text);
}
function commit(repo: string, subject: string, files: Record<string, string>) {
  for (const [f, text] of Object.entries(files)) put(repo, f, text);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", subject);
  return git(repo, "rev-parse", "HEAD");
}

function setup({ develop = true, stubGitleaks = true } = {}) {
  const t = realpathSync(mkdtempSync(join(tmpdir(), "an-sync-")));
  const priv = join(t, "private"), remote = join(t, "public.git"), pub = join(t, "public"), bin = join(t, "bin"), log = join(t, "gh.log");
  for (const d of [priv, remote, bin]) mkdirSync(d);
  for (const [n, body] of [["gh", GH], ...(stubGitleaks ? [["gitleaks", GITLEAKS] as const] : [])] as const) { writeFileSync(join(bin, n), body); chmodSync(join(bin, n), 0o755); }
  writeFileSync(log, "");

  git(priv, "init", "-q", "-b", "main");
  mkdirSync(join(priv, "scripts"));
  copyFileSync(SCRIPT, join(priv, "scripts", "sync-public.sh"));
  chmodSync(join(priv, "scripts", "sync-public.sh"), 0o755);
  const base = commit(priv, "base", {
    "package.json": JSON.stringify({ repository: { url: "git+https://github.com/o/r.git" } }),
    "scripts/release-version.mjs": "",
    "scripts/release-exclude.txt": "docs/internal\n",
    ".gitignore": "scripts/release-private.txt\n",
    "a.txt": "one\n",
  });
  put(priv, "scripts/release-private.txt", `${NAME}\n`);

  // the public repository starts with the tree of the base commit
  git(remote, "init", "-q", "--bare", "-b", "main");
  git(t, "clone", "-q", remote, pub);
  git(priv, "archive", "-o", join(t, "base.tar"), base);
  Bun.spawnSync(["tar", "-xf", join(t, "base.tar"), "-C", pub]);
  git(pub, "checkout", "-q", "-b", "main");
  commit(pub, "initial", {});
  git(pub, "push", "-q", "origin", "main");
  if (develop) git(pub, "push", "-q", "origin", "main:develop");

  const run = (args: string[], extra: Record<string, string> = {}) => {
    // test/gh-guard.ts puts its blocking gh first on PATH: the stub goes in front of it inside the child
    const p = Bun.spawnSync(["bash", "-c", 'PATH="$STUB_BIN:$PATH" exec bash "$@"', "sync", join(priv, "scripts", "sync-public.sh"), "--skip-tests", ...args], {
      env: { ...process.env, STUB_BIN: bin, TMPDIR: t, AGENTNET_PUBLIC_DIR: pub, AGENTNET_PRIVATE_NAMES: join(priv, "scripts", "release-private.txt"), STUB_LOG: log, STUB_DIR: t, STUB_REMOTE: remote, ...extra },
    });
    return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
  };
  const refs = () => git(remote, "for-each-ref", "--format=%(refname) %(objectname)");
  const gh = () => (existsSync(log) ? readFileSync(log, "utf8") : "");
  /** subject and private sha of each synced commit on a public ref, oldest first */
  const synced = (ref = "develop") => git(remote, "log", "--reverse", "--topo-order", "--format=%s|%(trailers:key=Private-Commit,valueonly,separator=%x2C)", ref)
    .split("\n").map((l) => l.split("|") as [string, string]).filter(([, sha]) => sha);
    /** a commit made on the public develop itself, as the release workflow does */
  const direct = (files: Record<string, string>, remove: string[] = []) => {
    git(pub, "fetch", "-q", "origin");
    git(pub, "checkout", "-q", "-B", "direct", "origin/develop");
    for (const f of remove) git(pub, "rm", "-q", f);
    commit(pub, "chore(release): 1.0.1", files);
    git(pub, "push", "-q", "origin", "direct:develop");
  };
  return { t, priv, remote, base, run, refs, gh, synced, direct };
}

describe("sync-public.sh", () => {
  test("one public commit per changed first-parent commit of main, with the Private-Commit trailer, merged into develop", () => {
    const s = setup();
    const one = commit(s.priv, "feat: first", { "a.txt": "two\n" });
    commit(s.priv, "docs: internal only", { "docs/internal/x.md": "x\n" }); // excluded: no public commit
    git(s.priv, "checkout", "-q", "-b", "side");
    commit(s.priv, "wip on the side", { "b.txt": "b\n" });
    git(s.priv, "checkout", "-q", "main");
    git(s.priv, "merge", "-q", "--no-ff", "-m", "Merge side", "side");
    const merge = git(s.priv, "rev-parse", "main");
    git(s.priv, "checkout", "-q", "-b", "elsewhere"); // the source is main, not HEAD
    commit(s.priv, "not on main", { "c.txt": "c\n" });

    const r = s.run(["--push", "--from", s.base]);
    expect(r.out).not.toContain("FAILED");
    expect(r.code).toBe(0);
    expect(s.synced()).toEqual([["feat: first", one], ["Merge side", merge]]);
    expect(git(s.remote, "show", "develop:a.txt")).toBe("two");
    expect(git(s.remote, "ls-tree", "-r", "--name-only", "develop")).not.toContain("docs/internal");
    expect(git(s.remote, "ls-tree", "-r", "--name-only", "develop")).not.toContain("c.txt");
    expect(s.gh()).toContain("--base develop");
    expect(s.gh()).toContain("pr merge");
    expect(s.gh()).toContain("--merge");
  });

  test("a second run has nothing to do, without --from", () => {
    const s = setup();
    commit(s.priv, "feat: first", { "a.txt": "two\n" });
    expect(s.run(["--push", "--from", s.base]).code).toBe(0);
    const refs = s.refs(), calls = s.gh();
    const r = s.run(["--push"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("nothing to sync");
    expect(s.refs()).toBe(refs);
    expect(s.gh().replace(/^auth status\n/gm, "")).toBe(calls.replace(/^auth status\n/gm, ""));
  });

  test("a later run starts after the newest trailer", () => {
    const s = setup();
    const one = commit(s.priv, "feat: first", { "a.txt": "two\n" });
    expect(s.run(["--push", "--from", s.base]).code).toBe(0);
    const two = commit(s.priv, "feat: second", { "a.txt": "three\n" });
    expect(s.run(["--push"]).code).toBe(0);
    expect(s.synced()).toEqual([["feat: first", one], ["feat: second", two]]);
  });

  test("without a trailer and without --from it fails", () => {
    const s = setup();
    commit(s.priv, "feat: first", { "a.txt": "two\n" });
    const refs = s.refs();
    const r = s.run(["--push"]);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("--from");
    expect(s.refs()).toBe(refs);
  });

  test("a dry run pushes nothing and lists the commits and the deleted files", () => {
    const s = setup();
    git(s.priv, "rm", "-q", "a.txt");
    commit(s.priv, "chore: drop a", {});
    const refs = s.refs();
    const r = s.run(["--from", s.base]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("chore: drop a");
    expect(r.out).toMatch(/D\s+a\.txt/);
    expect(s.refs()).toBe(refs);
    expect(s.gh()).toBe("");
  });

  for (const [what, files, subject, why] of [
    ["a private name in a subject", { "b.txt": "b\n" }, `feat: for ${NAME}`, "private names"],
    ["a secret in a file of a middle commit", { "b.txt": "PLANTEDSECRET\n" }, "feat: middle", "secrets"],
    ["a secret in a subject", { "b.txt": "b\n" }, "feat: PLANTEDSECRET", "secrets"],
  ] as const) {
    test(`${what} pushes nothing`, () => {
      const s = setup();
      commit(s.priv, "feat: first", { "a.txt": "two\n" });
      commit(s.priv, subject, files);
      commit(s.priv, "feat: clean again", { "b.txt": "clean\n" });
      const refs = s.refs();
      const r = s.run(["--push", "--from", s.base]);
      expect(r.code).not.toBe(0);
      expect(r.out).toContain(`sync: FAILED at ${why}`);
      expect(s.refs()).toBe(refs);
      expect(s.gh()).not.toContain("pr create");
    });
  }

  test("a private name in a file of a middle commit folds into the next clean commit: no public tree holds it", () => {
    const s = setup();
    commit(s.priv, "feat: first", { "a.txt": "two\n" });
    const dirty = commit(s.priv, "feat: middle", { "b.txt": `hello ${NAME}\n` });
    const clean = commit(s.priv, "feat: clean again", { "b.txt": "clean\n" });
    const r = s.run(["--push", "--from", s.base]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`${dirty.slice(0, 7)}`); expect(r.out).toContain(`folded into the next clean commit`);
    expect(s.synced().map(([subject]) => subject)).toEqual(["feat: first", "feat: clean again"]);
    expect(s.synced().at(-1)![1]).toBe(clean);
    for (const c of git(s.remote, "rev-list", "develop").split("\n").filter(Boolean))
      expect([c, Bun.spawnSync(["git", "-C", s.remote, "grep", "-l", NAME, c]).stdout.toString()]).toEqual([c, ""]);
  });

  test("a private name in main's tip pushes nothing", () => {
    const s = setup();
    commit(s.priv, "feat: first", { "a.txt": "two\n" });
    commit(s.priv, "feat: tip", { "b.txt": `hello ${NAME}\n` });
    const refs = s.refs();
    const r = s.run(["--push", "--from", s.base]);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("sync: FAILED at private names");
    expect(s.refs()).toBe(refs);
    expect(s.gh()).not.toContain("pr create");
  });

  test("the base is never main: without develop on the public repository it fails", () => {
    const s = setup({ develop: false });
    commit(s.priv, "feat: first", { "a.txt": "two\n" });
    const refs = s.refs();
    const r = s.run(["--push", "--from", s.base]);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("develop");
    expect(s.refs()).toBe(refs);
    expect(s.gh()).not.toContain("pr create");
  });

  test("a failing check on the pull request leaves it open and merges nothing, and the next run opens no second one", () => {
    const s = setup();
    commit(s.priv, "feat: first", { "a.txt": "two\n" });
    const develop = git(s.remote, "rev-parse", "develop");
    const r = s.run(["--push", "--from", s.base], { STUB_CI_FAIL: "1" });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("sync: FAILED at");
    expect(s.gh()).toContain("pr create");
    expect(s.gh()).not.toContain("pr merge");
    expect(git(s.remote, "rev-parse", "develop")).toBe(develop);
    const again = s.run(["--push", "--from", s.base]);
    expect(again.code).not.toBe(0);
    expect(again.out).toContain("already on the public repository");
    expect(s.gh().match(/pr create/g)).toHaveLength(1);
  });

  test("a public-only change that main does not have blocks the push and names the path", () => {
    const s = setup();
    commit(s.priv, "feat: first", { "a.txt": "two\n" });
    expect(s.run(["--push", "--from", s.base]).code).toBe(0);
    s.direct({ "VERSION": "1.0.1\n" });
    commit(s.priv, "feat: second", { "a.txt": "three\n" });
    const refs = s.refs();
    const r = s.run(["--push"]);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("sync: FAILED at public changes");
    expect(r.out).toContain("VERSION");
    expect(s.refs()).toBe(refs);
  });

  test("a public-only change that main backported passes, also after main edits the file again", () => {
    const s = setup();
    commit(s.priv, "feat: first", { "a.txt": "two\n" });
    expect(s.run(["--push", "--from", s.base]).code).toBe(0);
    s.direct({ "VERSION": "1.0.1\n" });
    commit(s.priv, "chore: backport the release", { "VERSION": "1.0.1\n" });
    commit(s.priv, "chore: edit it again", { "VERSION": "1.0.2-dev\n" });
    const r = s.run(["--push"]);
    expect(r.out).not.toContain("FAILED");
    expect(r.code).toBe(0);
    expect(git(s.remote, "show", "develop:VERSION")).toBe("1.0.2-dev");
  });

  const lines = (first: string, a = "a", h = "h") => `${first}\n${a}\nb\nc\nd\ne\nf\ng\n${h}\n`;

  test("a release made on develop that main ported with other changes in the same file passes", () => {
    const s = setup();
    commit(s.priv, "feat: first", { "notes.txt": lines("v1.0.0") });
    expect(s.run(["--push", "--from", s.base]).code).toBe(0);
    s.direct({ "notes.txt": lines("v1.0.1") });
    commit(s.priv, "chore: port the release", { "notes.txt": lines("v1.0.1", "a", "h private") });
    const r = s.run(["--push"]);
    expect(r.out).not.toContain("FAILED");
    expect(r.code).toBe(0);
  });

  test("a public-only change whose lines main's tip lacks still blocks, also when main has other edits in the file", () => {
    const s = setup();
    commit(s.priv, "feat: first", { "notes.txt": lines("v1.0.0") });
    expect(s.run(["--push", "--from", s.base]).code).toBe(0);
    s.direct({ "notes.txt": lines("v1.0.0", "a public") });
    commit(s.priv, "feat: other edit", { "notes.txt": lines("v1.0.0", "a", "h private") });
    const refs = s.refs();
    const r = s.run(["--push"]);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("sync: FAILED at public changes");
    expect(r.out).toContain("notes.txt");
    expect(s.refs()).toBe(refs);
  });

  test("a public-only deletion blocks while main still has the file, and passes once main drops it", () => {
    const s = setup();
    s.direct({}, ["a.txt"]);
    commit(s.priv, "feat: first", { "b.txt": "b\n" });
    const r = s.run(["--push", "--from", s.base]);
    expect(r.out).toContain("sync: FAILED at public changes");
    expect(r.out).toContain("a.txt");
    git(s.priv, "rm", "-q", "a.txt");
    commit(s.priv, "chore: drop a", {});
    expect(s.run(["--push", "--from", s.base]).code).toBe(0);
  });

  test("the ignore list of the running checkout decides for every tree", () => {
    const s = setup();
    commit(s.priv, "feat: fixture", { "t.txt": "PLANTEDSECRET\n" }); // no tree lists it
    commit(s.priv, "feat: more", { "a.txt": "two\n" });
    put(s.priv, ".gitleaksignore", "t.txt:fake:1\n");
    const r = s.run(["--push", "--from", s.base]);
    expect(r.out).not.toContain("FAILED");
    expect(r.code).toBe(0);
    expect(git(s.remote, "ls-tree", "-r", "--name-only", "develop")).not.toContain(".gitleaksignore");
  });

  test("with a listed fixture, a new secret on another line still blocks", () => {
    const s = setup();
    commit(s.priv, "feat: fixture", { "t.txt": "PLANTEDSECRET\n" });
    commit(s.priv, "feat: new one", { "t.txt": "PLANTEDSECRET\nPLANTEDSECRET\n" });
    put(s.priv, ".gitleaksignore", "t.txt:fake:1\n");
    const refs = s.refs();
    const r = s.run(["--push", "--from", s.base]);
    expect(r.out).toContain("sync: FAILED at secrets");
    expect(s.refs()).toBe(refs);
  });

  test("the ignore list inside a copied tree does not pass a hit", () => {
    const s = setup();
    commit(s.priv, "feat: self listed", { "t.txt": "PLANTEDSECRET\n", ".gitleaksignore": "t.txt:fake:1\n" });
    put(s.priv, ".gitleaksignore", "");
    const refs = s.refs();
    const r = s.run(["--push", "--from", s.base]);
    expect(r.out).toContain("sync: FAILED at secrets");
    expect(s.refs()).toBe(refs);
  });

  test("AGENTNET_BACKLOG_REPLACE replaces a name in each tree and subject before the gates; without it the run stops", () => {
    const s = setup();
    commit(s.priv, `feat: for ${NAME}`, { "b.txt": `hello ${NAME}\nthe old one\n` });
    commit(s.priv, "feat: renamed", { "b.txt": "hello example-app\nthe old one\n" });
    const refs = s.refs();
    const without = s.run(["--push", "--from", s.base]);
    expect(without.out).toContain("sync: FAILED at private names");
    expect(s.refs()).toBe(refs);

    const r = s.run(["--push", "--from", s.base], { AGENTNET_BACKLOG_REPLACE: `${NAME}=example-app;old one=new one` });
    expect(r.out).not.toContain("FAILED");
    expect(r.code).toBe(0);
    const revs = git(s.remote, "rev-list", "develop").split("\n");
    for (const rev of revs) expect(Bun.spawnSync(["git", "-C", s.remote, "grep", "-q", "-i", NAME, rev]).exitCode).toBe(1); // 1 = no match
    expect(git(s.remote, "log", "-p", "--format=%B", "develop")).not.toContain(NAME);
    expect(s.synced().map(([subject]) => subject)).toContain("feat: for example-app");
    expect(git(s.remote, "show", "develop:b.txt")).toContain("new one");
  });

  for (const [what, file] of [["a file name", `docs/${NAME}.md`], ["a folder name", `${NAME}-app/readme.md`]] as const) {
    test(`a private name in ${what} pushes nothing`, () => {
      const s = setup();
      commit(s.priv, "feat: clean text", { [file]: "nothing here\n" });
      const refs = s.refs();
      const r = s.run(["--push", "--from", s.base]);
      expect(r.out).toContain("sync: FAILED at private names");
      expect(s.refs()).toBe(refs);
      expect(s.gh()).not.toContain("pr create");
    });
  }
});

// the repository's own .gitleaks.toml with the real gitleaks (skipped without one). The fake values are joined here, so that
// the scan of this file does not see them.
describe.skipIf(!Bun.which("gitleaks"))("sync-public.sh with .gitleaks.toml", () => {
  const ALLOWED = "src/net/linkCards.test.ts";
  const FAKE = "abcdef" + "123456"; // allowed in ALLOWED only
  const line = (value: string) => `why: ["Forbidden to${"ken"}=${value}"]\n`;
  function real() {
    const s = setup({ stubGitleaks: false });
    const config = resolve(import.meta.dir, "..", ".gitleaks.toml");
    if (existsSync(config)) copyFileSync(config, join(s.priv, ".gitleaks.toml"));
    return s;
  }
  const blocked = (s: ReturnType<typeof setup>) => {
    const refs = s.refs();
    const r = s.run(["--push", "--from", s.base]);
    expect(r.out).toContain("sync: FAILED at secrets");
    expect(s.refs()).toBe(refs);
  };

  test("an allowed fake value passes on each line it moves to", () => {
    const s = real();
    commit(s.priv, "test: fixture", { [ALLOWED]: line(FAKE) });
    commit(s.priv, "test: fixture moves", { [ALLOWED]: "\n\n\n" + line(FAKE) });
    const r = s.run(["--push", "--from", s.base]);
    expect(r.out).not.toContain("FAILED");
    expect(r.code).toBe(0);
  });

  test("the same value in another file blocks", () => {
    const s = real();
    commit(s.priv, "test: fixture elsewhere", { "src/net/other.test.ts": line(FAKE) });
    blocked(s);
  });

  test("another made-up key in an allowed file blocks", () => {
    const s = real();
    commit(s.priv, "test: new key", { [ALLOWED]: line(FAKE) + line("q7Rm2Kx9" + "Lp4Tz8Wb") });
    blocked(s);
  });

  test("the config inside a copied tree does not pass a hit", () => {
    const s = real();
    const open = '[extend]\nuseDefault = true\n[[allowlists]]\npaths = ["t[.]txt"]\n';
    commit(s.priv, "test: self allowed", { "t.txt": line(FAKE), ".gitleaks.toml": open });
    put(s.priv, ".gitleaks.toml", "[extend]\nuseDefault = true\n");
    blocked(s);
  });
});

describe("sync-public.sh lock", () => {
  const lockOf = (s: ReturnType<typeof setup>) => join(git(s.priv, "rev-parse", "--path-format=absolute", "--git-common-dir"), "sync-public.lock");
  const holdLock = (s: ReturnType<typeof setup>, pid: number) => {
    mkdirSync(lockOf(s));
    writeFileSync(join(lockOf(s), "pid"), String(pid));
  };

  test("a second run while a live pid holds the lock prints one lock line, exits 0 and leaves the lock", () => {
    const s = setup();
    const holder = Bun.spawn(["sleep", "60"]);
    try {
      holdLock(s, holder.pid);
      const r = s.run(["--from", s.base]);
      expect(r.code).toBe(0);
      const lines = r.out.trim().split("\n");
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("lock held by pid");
      expect(existsSync(lockOf(s))).toBe(true);
      expect(readFileSync(join(lockOf(s), "pid"), "utf8")).toBe(String(holder.pid));
      expect(s.gh()).toBe("");
    } finally {
      holder.kill();
    }
  });

  test("a lock whose pid is gone is taken over, and released after the run", async () => {
    const s = setup();
    commit(s.priv, "feat: first", { "a.txt": "two\n" });
    const dead = Bun.spawn(["true"]);
    await dead.exited;
    holdLock(s, dead.pid);
    const r = s.run(["--from", s.base]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("dry run OK");
    expect(existsSync(lockOf(s))).toBe(false);
  });

  test("a run that fails releases the lock it took", () => {
    const s = setup();
    commit(s.priv, "feat: first", { "a.txt": "two\n" });
    const r = s.run(["--from", "0".repeat(40)]);
    expect(r.code).toBe(1);
    expect(existsSync(lockOf(s))).toBe(false);
  });
});

// without targetRules, gitleaks 8.30 skips every file "paths" names: the whole file would pass
test(".gitleaks.toml: each allowance is anchored values of one rule in one anchored file", () => {
  const config = Bun.TOML.parse(readFileSync(resolve(import.meta.dir, "..", ".gitleaks.toml"), "utf8")) as { allowlists: Record<string, string | string[]>[] };
  const anchored = (list: unknown) => (list as string[]).every((r) => r.startsWith("^") && r.endsWith("$"));
  for (const a of config.allowlists) {
    expect(Object.keys(a).sort()).toEqual(["condition", "paths", "regexes", "targetRules"]);
    expect(a.condition).toBe("AND");
    expect([a.targetRules.length, a.paths.length]).toEqual([1, 1]);
    expect(anchored(a.paths) && anchored(a.regexes)).toBe(true);
  }
});
