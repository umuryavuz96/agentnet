# Service loop: cache first, reader worker second

## Goal
No "loop blocked" line over 300 ms from `hooks.ts`, `hook-templates.ts` or `store.ts` in a 10-minute live window. `/v1/health` p95 under 50 ms during a spawn burst. No visible change in the app.

## Root cause (measured)
Log window 17:44-19:13Z: 380 "loop blocked" lines over 300 ms (max 7853 ms). `shots/g716/baseline-blocked.txt`.

| File | Sampled time |
|---|---|
| `net/hooks.ts` | 84 s |
| `net/hook-templates.ts` | 27 s |
| `net/tmuxBin.ts` | 18 s |
| `net/store.ts` | 7 s |
| `net/lines.ts` | 5 s |
| `net/trails.ts` | 4 s |

- `mapHookOf` (`net/activity.ts`) calls `knownHooks()` many times per agent, on each wake of the `/agentnet/hooks-live` stream.
- `knownHooks()` calls `listHooks()`. `listHooks()` parses and validates `config/hook-templates.json` two times per hook, and reads the whole hook log per hook.
- Micro benchmark on real files, 200 runs: `listHooks()` p50 4.1-4.9 ms now, 0.61-0.67 ms with the two caches of tasks A and B.

## Decision
Phase 1: tasks A-D. Phase 2 (worker): only if the phase 1 live check fails, or if the lead says to build it now.
A worker does not remove repeated work. It also forces the synchronous callers (`mapHookOf`, `nameOf`, `triageState`) to become async.

## Phase 1

**A. `net/hook-templates.ts` `templates()`**: cache the result. Key: `FILE()`, `mtimeMs`, `size`, `installDir()`. A failed `statSync` returns `[]` and clears the cache.

**B. `net/hooks.ts` `readLog(file)`**: cache the parsed lines. `Map` by full path, value `{ mtimeMs, size, lines }`. A failed `statSync` returns `[]` and deletes the entry. No caller mutates the array: check `triageState` (`director.ts`).

**C. One hook list per stream pass.** In `net/activity.ts` add:
```ts
export function hooksOnce(load: (p: string | null) => KnownHook[] = knownHooks) // returns (p) => KnownHook[], loads each project one time
```
In `net/ownerChat.ts`, route `/agentnet/hooks-live`: make `const hooks = hooksOnce()` inside the `while` body. Pass it to each `mapHookOf` call of that pass. Do not keep it between passes.

**D. `net/store.ts` `onBoard()`**: one statement.
```ts
const want = new Map((db().query("SELECT id, desired FROM agents").all() as { id: string; desired: Desired }[]).map((r) => [r.id, r.desired]));
```
Call `ensureSchema()` first. Keep the rule of `isRemoved`: no row means the life of the snapshot decides. One shared function takes the `desired` value, so the rule exists one time. `flush()` keeps `desiredOf`.

### Failing tests first
1. `templates()` returns the same array on an unchanged file, and the new content after a write.
2. `readHookLog()` returns the same array on an unchanged log, and the new line after an append.
3. `hooksOnce(counter)` calls the loader one time per project.
4. `onBoard()` gives the same list as before for retired, running and no-row agents, and runs one `agents` statement.

### Checks
- `bun test src/net/hooks.test.ts src/net/activity.test.ts src/net/store.test.ts` (add the files that exist) and the typecheck of `package.json`.

## Phase 2: reader worker (design)
- Scope: pure reads that have no synchronous caller. First candidates: trail search (`net/trails.ts` `search`) and transcript history (`net/ownerChat.ts` `historyPage`). Move a site only if the live window shows it.
- Stays on the main thread: all SQLite writes, in-memory state, routes. The worker opens SQLite with `readonly: true`.
- One worker, no pool. `net/reader-worker.ts` (worker) and `net/reader.ts` (main).
- Messages: `{ id, op, args }` to the worker, `{ id, ok, value, error, heapBytes }` back. Plain data only. No shared memory.
- `read(op, args)`: on error, exit or 2 s timeout, log one `warn` line "reader worker failed", run the same function on the main thread, and answer.
- Restart on the next call after a death, at most one time per 5 s.
- Memory cap: the worker reports its heap (`bun:jsc` `heapStats()`). Over 200 MB, terminate it and start a new one. Start it with `smol: true`.
- Start: `new Worker(new URL("./reader-worker.ts", import.meta.url))`. The service runs from source (`bun run src/server.ts`). Not checked: the release build.
- Tests first: the worker answer equals the direct read; a terminated worker restarts and the call still answers.

## Out of scope
`tmuxBin.ts` (process spawn wait, not a read). `lines.ts` `readLine` (small files; measure again after phase 1).

## Measurement (before and after, same commands)
From `shots/g716/`:
1. `python3 -I health.py 600 health-<tag>.txt` while agents spawn. Record `date`, `uptime`, `sysctl vm.swapusage`, live commit.
2. `python3 -I blocked.py <from-UTC> <to-UTC> ~/.local/share/agentnet/logs/agentnet.jsonl.1 ~/.local/share/agentnet/logs/agentnet.jsonl`

### Baseline (live 36c615fd)
Live code 36c615fd (pid started 20:12:14 local; main moved to 7fdd20e4 later with no restart). Spawns inside: at 20:14 and 20:15.
Load 15.6 to 15.5 (1 min), swap used 4267M to 4765M.

| Window | blocked over 300 ms | max | slow block over 300 ms | `/health` p50 / p95 / max |
|---|---|---|---|---|
| 17:44-19:13Z (log only) | 380 | 7853 ms | 46 (max 903) | not measured |
| 19:13:30-19:23:40Z | 84 | 2150 ms | 7 (max 1067) | 1.4 / 316 / 4240 ms (1364 polls) |

In the 10-minute window `hooks.ts` + `hook-templates.ts` hold 28 s of sampled time. Next: `tmuxBin.ts` 4.7 s, `chatImages.ts` 2.1 s.
