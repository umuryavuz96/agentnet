# Releasing agentnet

Every merge into `main` is a release, built and signed by `release.yml`. When hosted runners fail, devops runs `scripts/release-manual.sh` (it runs the workflow's own commands on the owner's Mac).

| Branch | What lands there | Workflow |
|---|---|---|
| `develop` | all work, through pull requests | `ci.yml`: typecheck, tests, web check and build, on every pull request and every push to `develop` |
| `main` | a merge of `develop` (a pull request from `develop` into `main`) | `release.yml`: the release |

## What a merge into main does (`.github/workflows/release.yml`)

Two jobs. Nothing is pushed until the signed build exists, so a cancelled or failed build leaves no tag and no release.

**build** (macOS, `concurrency: release-main`, `cancel-in-progress: true`: a newer merge cancels a build that is still running)

1. *Version.* If `HEAD` already carries a release tag, stop (nothing to release). Otherwise the last tag `vX.Y.Z` plus a bump:
   `patch` by default; `minor` or `major` when a commit since the last tag has a `[release:minor]` / `[release:major]`
   line or the merged pull request has the label `release:minor` / `release:major`. A manual run (Actions, Run workflow)
   can give `patch`, `minor`, `major` or an exact `x.y.z`. `scripts/release-version.mjs next` refuses a version that is
   not after the current one.
2. *Bump, notes, commit.* First `scripts/desktop-contract.mjs --check` compares the desktop app and the server with the
   last release, both ways (the bridge, pairing and sign-in, what the notifications read); a break stops the release
   unless `minClientApi` went up, and an older app then shows "update needed". After the bump, `--write` keeps this
   release's contract in `spec/desktop-contract.json` for the next one. `scripts/release-version.mjs set` writes the version into `package.json`,
   `desktop/package.json`, `desktop/package-lock.json` (both places), `plugin/claude/.claude-plugin/plugin.json` and
   `PLUGIN_VERSION` in `plugin/claude/hooks/register.ts` and the first line of `plugin/AGENTNET-MANUAL.md` (`test/release.test.ts` keeps them equal).
   `scripts/release-notes.mjs` turns a hand-written `## Unreleased` section of `CHANGELOG.md` into `## X.Y.Z`, or,
   without one, writes the section from the `feat:` and `fix:` commit subjects since the last tag (plain lines, no
   hashes, reverted commits left out), and writes `docs/releases/X.Y.Z.md`. The runner commits
   `chore(release): X.Y.Z` as `github-actions[bot]`, makes the annotated tag, and keeps both in a git bundle.
3. *Packages.* bun, npm and the Electron downloads come from the Actions cache (keys: `bun.lock`,
   `desktop/package-lock.json`); desktop tests run.
4. *Sign, notarize, staple.* The certificate goes into a temporary keychain; `desktop/scripts/release-build.sh` builds,
   signs, notarizes and staples the app and the dmg and checks them with `codesign`, `stapler` and `spctl`. The keys are
   removed whatever happens.
5. *Hand over.* The dmg, zip, blockmap, `latest-mac.yml` and the bundle are uploaded as the run's `release` artifact.

**publish** (Ubuntu, `concurrency: release-publish`, never cancelled: once it starts, the tag and its release go out
together)

6. *Push.* The release commit goes to `main` and the tag to the repository in one `git push --atomic`. If `main`
   moved on since the build (a newer merge), the push fails and the newer run releases instead.
7. *GitHub Release.* A draft with the release note, then the dmg, zip and blockmap, then `latest-mac.yml` last (the
   app's updater never sees a feed that names a missing file), then the draft is published.
8. *Back to develop.* `main` is merged into `develop` so the next release starts from the bumped versions. If that
   merge conflicts, the run warns and someone merges by hand.

The desktop app then sees the release within 15 minutes, or at once when it comes to the front
(`desktop/src/updater.js`), downloads it in the background and shows **Restart to update**.

## Secrets

All six exist on the public repository (`gh secret list`, 2026-12-02): `MAC_CERT_P12_BASE64`, `MAC_CERT_PASSWORD`,
`APPLE_TEAM_ID`, `APPLE_API_KEY_P8_BASE64`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`. The workflow pushes with the
built-in `GITHUB_TOKEN` (`contents: write`); a push made with it starts no other workflow, so the release commit does
not release again. If `main` gets branch protection, allow GitHub Actions to push to it.

## The private repository

The private repository has no remote. `scripts/sync-public.sh` brings its `main` to the public `develop`, one public
commit for each private first-parent commit of `main`, with the same subject and the trailer
`Private-Commit: <full private sha>`. A private commit with no public change makes no public commit.

```
scripts/sync-public.sh [--push] [--skip-tests] [--from <sha>]
```

- **Start.** After the newest `Private-Commit` trailer on public `develop` that `main` contains. `--from <sha>` names the
  last synced private commit instead (needed once, while `develop` has no trailer).
- **Public changes.** A commit made on `develop` itself (`chore(release)`, an outside pull request) must be in private
  `main` first. Each file version it made must exist in the history of `main`, or `main`'s tip must hold the change (its
  patch reverses cleanly onto `main`), and a file it deleted must be gone from `main`. Else nothing is pushed and the paths are named. Backport the change into private `main`, then run again.
- **Copy.** Each commit's tree, minus the paths in `scripts/release-exclude.txt`, deletions included, on a branch
  `sync/<date>-<main sha>` of the public clone (`~/projects/agentnet-public`, cloned on first use).
- **Gates.** gitleaks and a grep for the private names in `scripts/release-private.txt` (git-ignored, one regex per
  line) on every tree (contents and paths) and subject. gitleaks uses one config for every tree: `.gitleaks.toml` of the checkout
  that runs the script, not the copied tree's own. Add an allowance there only for a reviewed fake value: one exact value
  and its path, never a rule or a whole file. It then passes on any line. A `.gitleaksignore` of that checkout is also
  used (pins by line number); none is needed now. Typecheck, tests and web check once, on the last tree. The run stops at the first
  failure with one line and pushes nothing.
- **Old names.** When old commits still hold a name that `main` no longer has, set
  `AGENTNET_BACKLOG_REPLACE="old=new;old2=new2"` for that one run: plain text is replaced in each copied tree and subject
  before the gates. The gates do not change. Do not set it for unattended runs.
- **Push.** Only with `--push`: it pushes the branch, opens a pull request into `develop` (never `main`), waits for its
  checks and merges it with a **merge commit**, so the public SHAs stay. When a check fails, the pull request stays open
  and no second one is opened for the same `main` commit. Without `--push` nothing leaves the machine.

## One-time setup (not done yet)

1. Create `develop` from `main` on the public repository.
2. Set `develop` as the default branch, so pull requests go there.
3. Optional: protect `main` (pull requests only, ci must pass) and allow GitHub Actions to push to it.

## Manual release (hosted runners failed)

`scripts/release-manual.sh [bump|x.y.z] [--publish]` clones public `main` clean, does the version, notes, release commit and
tag as `release.yml` does, runs the desktop tests, builds, signs with the Developer ID Application identity in the login
keychain, notarizes and staples (App Store Connect key from `~/.env`: `ASC_KEY_PATH`, `ASC_KEY_ID`, `ASC_ISSUER_ID`), and
checks the four asset names, `latest-mac.yml`'s version, `codesign --verify --deep --strict` and `spctl` on the dmg's app.
Without `--publish` it stops with the files copied to `~/projects/agentnet-release-out`. With `--publish` it pushes `main`
and the tag together, makes the GitHub Release (draft, files, `latest-mac.yml` last, then public) and merges `main` back
into `develop`. Use `--publish` only with the owner's or root's go. After it, backport `chore(release)` into private main.
