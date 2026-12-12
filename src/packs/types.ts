// Team packs: the shapes that the parts of src/packs give each other. The contract, with the reasons: docs/plans/team-packs-2026-12-12.md.
// A pack is one folder or one git repository. Its text and code come from strangers: load.ts refuses what the contract does not name.

/** An agent type of a pack: types/<type>/{brain.md, setup.json, rules.md}, the same format as a type of the user. */
export interface PackType {
  name: string;
  /** Its name outside the pack, `<pack>/<type>`: the brain name of a spawn. It can never hide a brain of the user. */
  id: string;
  description: string; builds: boolean; checks_result: boolean;
  /** names from the setup: in the library of the pack, else in the library of the user */
  servers: string[]; skills: string[];
  /** the full path of its setup.json, or null when it has none */
  setup: string | null;
}

/** A step that checks: a failed report sends the work back to step `back_to`, at most `rounds` times. */
export interface FlowCheck { back_to: string; rounds: number }
export interface FlowStep {
  id: string; /** a type of this pack */ type: string;
  /** the work of the step, one or more sentences */ does: string;
  /** what it reads: "task" or the ids of earlier steps */ takes: string[];
  /** what its report must hold; the report is the output of the step */ gives: string;
  check?: FlowCheck;
}
export interface Flow { name: string; description: string; /** in the order they run, one after the other */ steps: FlowStep[] }

/** What the pack names but does not bring: it must be on this machine. */
export interface PackNeeds { servers: string[]; skills: string[]; programs: string[] }
/** What the pack brings and the owner has to see before the install: every command that it can start. */
export interface PackBrings {
  /** `runs`: the command line, or the address of a remote server. `note`: what the owner has to know about it */
  servers: { name: string; runs: string; note?: string }[];
  skills: { name: string; files: string[] }[];
  hooks: { type: string; event: string; command: string; file: string }[];
}

/** A pack that passed the check. */
export interface Pack {
  dir: string; name: string; version: string; description: string;
  /** tasks this team is good at, one short line each: what the match reads */
  good_at: string[];
  /** the text of team.md under its fields */
  text: string;
  types: PackType[]; flows: Flow[]; needs: PackNeeds; brings: PackBrings;
  /** sha256 over every file of the pack: what the owner accepted */
  digest: string;
}
/** One reason why a pack is refused. `file` is relative to the pack. */
export interface PackFault { file: string; error: string }
export type PackCheck = { ok: true; pack: Pack } | { ok: false; faults: PackFault[] };

/** $AGENTNET_HOME/packs/<name>.json, next to the folder <name>/ and never in it: what the owner accepted. */
export interface PackRecord { name: string; version: string; source: string; /** null: a folder */ commit: string | null; digest: string; hooks_ok: boolean; accepted_at: number }
/** An installed pack. `changed`: its files are not the accepted ones any more, so it must not be used. */
export interface Installed extends Pack { record: PackRecord; changed: boolean }

/** A pack fetched to a temporary folder; `done` removes that folder. */
export interface Fetched { dir: string; commit: string | null; done: () => void }

/** A pack as a list or a search shows it; installed or only known from the list of pack repositories. */
export interface PackCard {
  name: string; version: string; description: string; good_at: string[]; flows: string[]; needs: PackNeeds;
  source: string; installed: boolean;
}
/** The answer of the match. `why`: the words that decided it, one line for a person. */
export interface TeamPick { pack: string; flow: string; score: number; why: string }

export type RunState = "running" | "done" | "failed" | "stopped";
export interface FlowRun {
  id: number; pack: string; version: string; flow: string; task: string; project: string; goal_id: number | null;
  state: RunState; /** the id of the step that runs, or ran last */ step: string; /** 0 = the first pass, 1 = the first fix round */ round: number;
  started_at: number; ended_at: number | null; /** one line: the end and its reason */ result: string | null;
}
export interface FlowRunStep {
  run_id: number; n: number; step: string; round: number; agent: string | null; agent_id: string | null; job_id: number | null;
  state: "starting" | "running" | "done" | "failed"; /** the report of the step */ output: string | null; started_at: number; ended_at: number | null;
}
