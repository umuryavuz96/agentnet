# The proof setting (AGENT-1147, 1149)

The owner chooses which proof an agent delivers. The choice follows what the agent builds, not a fixed rule in code.

## Shape

```json
"proof": { "kinds": ["shot", "test"], "at": "job", "taste": "dark theme shots at 1920 and 390" }
```

- `kinds`: one or more of these. A kind matches step_done evidence lines:

| kind | what it is | matches |
|---|---|---|
| `shot` | screenshots | `shot:` with a picture file (png, jpg, jpeg, webp, gif) that is on disk |
| `video` | a screen recording | `shot:` or `file:` with mp4, webm or mov, on disk |
| `report` | a PDF report | `file:` with `.pdf`, on disk |
| `page` | a built file or page | `file:` (any other file) on disk, or an `http(s)://` address |
| `test` | a test result | `check:` that the server reads as a pass |

- `at`: `job` (default) or `step`. `job`: the done report needs each kind once in the job. `step`: every step_done also needs one of the kinds.
- `taste`: one free line (200 characters or fewer). The agent gets it at start. The server does not check it.

## Where it lives

The first one that has `proof` wins. There is no merge of parts.

1. The agent: a stored setting on the agent row (`agents.proof`). The owner sets it, or the agent sets its own.
2. A standing agent's file: `agents/<name>/setup.json`.
3. The identity: `types/<type>/setup.json`. The type is the agent's folder type (`typeOfAgent`).
4. The base: `base/setup.json`.
5. Nothing: the agent works as before.

The setup files take `proof` as a normal field, so the existing setup pages and their PATCH routes write it.

## How the agent is told

`GET /agents/:name/handover` puts a proof block in `lines`. The launcher appends `lines` to the boot prompt. The block names the kinds, the evidence line for each kind, the `at` rule, the taste line and how to say a missing tool.

## The close check

- `step_done` with `at: step`: refused when no line matches a chosen kind and no `missing:` line names one.
- `report` with state `done`: refused when a chosen kind has no matching line in the job's closed steps and no `missing:` line.
- The refusal names the kinds that are missing and the line to write for each. It uses the existing `refuse` path, so it counts as a refusal in the grade.

## A missing tool

The agent writes `missing: <kind> <why>`, for example `missing: shot this machine has no screen`. This is a new evidence kind. The server accepts it in place of that kind and shows it on the step. It is never "verified", so the auto grade does not count it as proof. The tool is said, not hidden.

## API

- `GET /v1/agent/proof`: the agent's own setting and its source (`agent`, `standing`, `identity`, `base`, `none`).
- `PUT /v1/agent/proof` `{proof}` or `{proof: null}`: the agent sets or clears its own.
- `GET /v1/panel/agents/{name}/proof`, `PUT` the same body: the owner (root) for one agent.
- Identity and base: the existing `PATCH /v1/panel/identities/{id}/setup` and `PATCH /v1/panel/base/setup` with a `proof` field.

## Today's fixed checks and this setting

- `stepGate` and `reportGate` (ownerAsks.ts): a step of an owner goal needs a verified commit, check, shot or file. They stay. They ask "is there proof". The setting asks "is it the chosen proof". Both run.
- `verifyEvidence` (evidence.ts): unchanged. The setting reads its `ok` result.
- The auto grade (finish.ts): unchanged. `missing:` lines are not verified proof.
- The UI gate and the verifier rule live in the owner's rule files, not in code. An owner who wants them sets `proof` on the UI identities.
