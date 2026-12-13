# Project sort

A project holds the top goals that belong to one repo. The sort puts each top goal in a project. Use `scripts/project-sort.ts` to run it once over a database copy. The server also runs the sort by itself in two cases: when a folder is added to a project, and on the first job link of a top goal.

## What the sort does

- It looks at the top goals only. A goal under another goal, a project, a dropped goal and a merged goal stay as they are.
- It reads the folders of a goal: the folders of its linked agents and tracked works. A worktree or a subfolder counts as its top folder.
- It moves the goal into a project when every folder of the goal maps to that one project.
- It leaves the goal alone, and says why, when it has no folder, when its folders are temp, scratch, archive or home folders, when a folder is in no project, when its folders map to more than one project, or when the tree rule refuses the move (depth 3).

## A goal placed by a person is never moved

A person can move a goal with `agentnet project move G<n> G<p>|none`, or in the Works panel. That move is stored with the name of the person. The sort skips every goal that has such a move. This holds also for a move to none.

## A move keeps the time of the goal

A move does not change `updated_at` of the goal. That field is the last activity of the goal. The move itself is a row in `project_moves` and an event of the work.

## Run it

Without `--live` the script refuses the live file. Pass a copy with `--db`.

```
sqlite3 <live.db> ".backup <copy.db>"
bun scripts/project-sort.ts --db <copy.db> --propose
bun scripts/project-sort.ts --db <copy.db> --projects '[{"name":"shop","folders":["/work/shop"]}]'
bun scripts/project-sort.ts --db <copy.db> --undo
```

- `--propose` makes one project for each top folder that has tracked works or agents, then sorts.
- `--projects` takes your list in place of the proposal: a JSON list of `{name, folders, text?}`, or a path to a file with it.
- The output is JSON: `projects` (name, folders, goals moved in), `skipped_folders` with the reason, `moved`, `stayed`, and up to 10 examples of each with its reason.

## Undo

`--undo` puts every goal back on top when its newest move is by the sort and the goal still sits in that project. It deletes the sort rows of those goals. It deletes nothing else: projects, folders and the moves of a person stay. A goal that a person moved after the sort is not touched.

## Run it on the live database: `--live`

`--live` takes the place of `--db`. The script names the live file itself: `AGENTNET_LIVE_DB`, else `~/.local/share/agentnet/data/agentnet.db`. `--live` with `--db` is a usage error. `--db <live file>` is still refused.

```
bun scripts/project-sort.ts --live --propose
bun scripts/project-sort.ts --live --projects '[{"name":"shop","folders":["/work/shop"]}]'
bun scripts/project-sort.ts --live --undo
```

- `--live --propose` only reads. It prints the proposed folders and writes nothing.
- Before any write the script makes a backup with `VACUUM INTO` (the way `src/net/migrate.ts` does): `<home>/backups/project-sort-<time>-<id>/agentnet.db`. The script prints the path.
- It checks the backup: `PRAGMA integrity_check` must say `ok`, and the row counts of `owner_goals`, `project_folders` and `project_moves` must equal the live counts. A failed check stops the script with nothing written.
- The sort or the undo runs in one transaction (`BEGIN IMMEDIATE`, busy timeout 5 s). An error rolls back: the file stays as before.
- The log side files go to a temp folder, never the live home.
- The output has `backup`, the moved or undone counts, and `restart`. The service reads goals and projects from the database on each request and keeps no copy, so no restart is needed. An open page shows the change after its next refresh.
- To go back after a bad sort: run `--live --undo`, or restore the backup file.
