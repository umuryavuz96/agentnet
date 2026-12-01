// The first-open checklist's logic, pure and unit tested. The server (src/net/setup.ts) decides each row's state and owns
// every command; this words the rows, keeps their order and says what the one open row and the director start show.
import type { Launch } from "../../adopt";

export type RowId = "clt" | "brew" | "tmux" | "claude" | "signin";
export type RowState = "missing" | "installing" | "done" | "failed";
export interface SetupRow { id: RowId; state: RowState; action: "install" | "terminal" | "manual"; command: string; output: string[]; note?: string; error?: string; startedAt?: number }
export interface SetupView { platform: string; home: string; firstRun: boolean; rows: SetupRow[]; ready: boolean; busy: RowId | null }

const ORDER: RowId[] = ["clt", "brew", "tmux", "claude", "signin"];
export const titleOf = (id: RowId, platform: string): string =>
  ({ clt: platform === "darwin" ? "Command Line Tools" : "Python 3", brew: "Homebrew", tmux: "tmux", claude: "Claude Code", signin: "Sign in to Claude" })[id];
export const whyOf = (id: RowId, platform: string): string =>
  ({
    clt: platform === "darwin" ? "Brings python3 and git. Agent hooks need python3." : "Agent hooks run on python3.",
    brew: "Installs tmux.",
    tmux: "Keeps each agent running in the background.",
    claude: "The AI that does the work in each agent.",
    signin: "Agents work on your Claude account.",
  })[id];

/** A row the page has shown stays listed (the server drops Homebrew once tmux is there): kept as done, in order. */
export function mergeRows(prev: SetupRow[], next: SetupRow[]): SetupRow[] {
  const ids = new Set(next.map((r) => r.id));
  const kept = prev.filter((r) => !ids.has(r.id)).map((r): SetupRow => ({ id: r.id, action: r.action, command: r.command, state: "done", output: [] }));
  return [...next, ...kept].sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
}

/** The one row that can be acted on: the first that is not done. -1 when every row is done. */
export const currentIndex = (rows: SetupRow[]): number => rows.findIndex((r) => r.state !== "done");
export const readyCount = (rows: SetupRow[]): number => rows.filter((r) => r.state === "done").length;
export const allDone = (rows: SetupRow[]): boolean => rows.length > 0 && currentIndex(rows) === -1;

export interface RowButton { label: string; disabled: boolean; primary: boolean }
/** The button in a row's action slot, or none (done, or nothing to press). `busy` is the row the server is installing. */
export function buttonOf(row: SetupRow, locked: boolean, busy: RowId | null, sending: boolean): RowButton | null {
  if (row.state === "done" || row.action === "manual") return null;
  const start = row.id === "signin" ? "Sign in" : "Install";
  if (locked) return { label: start, disabled: true, primary: false };
  const blocked = sending || (!!busy && busy !== row.id);
  if (row.state === "installing") {
    // the macOS dialog and the sign-in window may have been closed by hand: the server lets those be opened again
    const again = !busy && (row.id === "clt" || row.id === "signin");
    return again ? { label: "Open again", disabled: sending, primary: false } : null;
  }
  return { label: row.state === "failed" ? "Retry" : start, disabled: blocked, primary: true };
}

/** The word beside a row's mark. */
export function stateWord(row: SetupRow, locked: boolean): string {
  if (row.state === "done") return "Ready";
  if (row.state === "failed") return "Failed";
  if (row.state === "installing") return row.id === "signin" || (row.id === "clt" && !!row.note) ? "Waiting for you" : "Installing";
  return locked ? "Waiting" : "Missing";
}

export interface Detail { head: string; lines: string[]; bad: boolean; command: string }
/** What the output panel under the list says about the current row. */
export function detailOf(row: SetupRow): Detail {
  const command = row.command, base = { command, bad: false };
  if (row.state === "failed") return { ...base, bad: true, head: row.error ?? "It did not finish.", lines: row.output.length ? row.output : [command] };
  if (row.state === "installing") return { ...base, head: row.note ?? "Installing. This can take a few minutes.", lines: row.output.length ? row.output : [command] };
  const head = row.action === "manual" ? "Run this in a terminal. The row turns green by itself."
    : row.id === "signin" ? "Sign in opens a Terminal window that runs this. Finish there."
    : row.action === "terminal" ? "Install opens a Terminal window that runs this. It asks for your password."
    : "Install runs this command on your machine.";
  return { ...base, head: row.note ?? head, lines: [command] };
}

// ----- the director start -----
const STAGES = ["session", "claude", "trust", "hello"] as const;
export type StageId = (typeof STAGES)[number];
const STAGE_LABEL: Record<StageId, string> = { session: "tmux session started", claude: "Claude Code is starting", trust: "Claude Code questions answered", hello: "Director said hello" };
/** The line a start stopped on says so: "started" beside a red cross would contradict itself. */
const BAD_LABEL: Record<StageId, string> = { session: "tmux session failed", claude: "Claude Code did not start", trust: "Claude Code question not answered", hello: "Director did not say hello" };
export type StageState = "todo" | "now" | "done" | "bad";
export interface Stage { id: StageId; label: string; state: StageState }

/** The four live lines of a start. `up`: the root this start made has said hello. `started`: this page asked for a start. */
export function startStages(launch: Launch | null, up: boolean, started: boolean): Stage[] {
  const l = launch && launch.state !== "idle" ? launch : null;
  const at = l?.stage ? STAGES.indexOf(l.stage) : 0;
  return STAGES.map((id, i): Stage => {
    const state: StageState = up ? "done" : !l && !started ? "todo" : i < at ? "done" : i > at ? "todo" : l?.state === "failed" ? "bad" : "now";
    const label = state === "bad" ? BAD_LABEL[id] : id === "claude" && state === "done" ? "Claude Code started" : STAGE_LABEL[id];
    return { id, label, state };
  });
}

/** The one button that answers a Claude Code question the server recognised; a "pane" dialog lists its own keys instead. */
const ANSWER: Record<string, { id: string; label: string }> = { trust: { id: "yes", label: "Trust this folder and continue" }, mcp: { id: "use", label: "Approve this MCP server" }, "mcp-multi": { id: "approve", label: "Approve MCP servers" } };
export function answersOf(dialog: Launch["dialog"]): { id: string; label: string }[] {
  if (!dialog) return [];
  if (dialog.kind === "pane") return dialog.options.map((o) => ({ id: o.id, label: o.label }));
  const a = ANSWER[dialog.kind];
  return a ? [a] : [];
}

/** The modal opens by itself on a machine whose director never connected, while no root is live. */
export const opensByItself = (view: Pick<SetupView, "firstRun"> | null, rootLive: boolean): boolean => !!view?.firstRun && !rootLive;
