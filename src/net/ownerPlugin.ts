// Owner chat goes through the agentnet plugin, and only through it: the owner's chat text rides to the agent's plugin on its
// long-poll (`owner` in the /poll answer). The plugin submits it with $.prompt.submit({ asUser: true }), so the model reads the
// owner's own words, not a "plugin sent a message" delivery. Mid-turn, Claude Code holds it until the turn ends.
// Only a plugin that said hello with caps "owner-chat" (Claude Code 2.1.286+) takes items; for any other they stay queued.
// A server restart forgets the caps and the queue: the plugin says hello again when its poll reconnects.
// At most once: an item leaves the queue when a poll answer carries it (an aborted poll takes nothing).
// Stop and Send now go the same way: a plugin that said "owner-abort" gets `abort` in the /poll answer and ends the turn with
// $.turn.abort. Claude Code then runs the prompts it holds. An Escape would drop them, and every later one until someone types.
// While the agent's turn runs the service holds the owner's items itself (the chat's queue above the composer): a prompt the
// plugin has submitted waits in Claude Code's own queue and cannot be taken back, a held one can (ownerCancel). A held item
// leaves when the turn ends, in the order sent, or at once by Send now (ownerRelease).
// The queue outlives a service restart (ownerPersist): every change is written to the owner_queue table, and the first use after
// a start reads it back. A held prompt lost to a restart vanished from the page on Send now (BRIEF-queue-lost-message-2026-12-03).
// The nonces the plugin took are kept a day (owner_taken), so after a restart "taken" and "never had it" still differ.
import { polledLately } from "./liveness";

export interface OwnerItem { nonce: string | null; text: string; at: number; /** Send now: leave the hold at once, whatever the turn does */ go?: boolean }
const queue = new Map<string, OwnerItem[]>(); // agent name -> items
const capable = new Set<string>();             // agent names whose plugin said hello with caps "owner-chat"
const abortable = new Set<string>();           // agent names whose plugin said hello with caps "owner-abort"
const steers = new Set<string>();              // agent names whose host said "owner-steer": Send now goes into the running turn, no new turn answers it
const cuts = new Map<string, { turn: string; at: number; keep: boolean }>(); // agent name -> a turn to end, not yet fetched
const lastCut = new Map<string, number>();
const taken = new Map<string, Map<string, number>>(); // agent name -> nonce -> when the plugin took it
/** How long a taken nonce is remembered. */
export const TAKEN_TTL = 24 * 3600_000;

// ---------- persistence: off until the routes mount (importing this module never touches a database) ----------
/** Where the queue is kept between starts (ownerQueueStore.ts). This module stays free of the database. */
export interface OwnerStore { load(): { queue: { agent: string; item: OwnerItem }[]; taken: { agent: string; nonce: string; at: number }[] }; save(name: string, items: OwnerItem[]): void; took(name: string, nonce: string, at: number): void }
let store: OwnerStore | null = null, loaded = false;
/** Keep the queue in a store. The chat routes set one; tests of the pure queue run without. */
export function ownerPersist(s: OwnerStore | null) { store = s; loaded = false; }
function ensure() {
  if (!store || loaded) return;
  loaded = true;
  const got = store.load();
  for (const r of got.queue) queue.set(r.agent, [...(queue.get(r.agent) ?? []), r.item]);
  for (const r of got.taken) (taken.get(r.agent) ?? taken.set(r.agent, new Map()).get(r.agent)!).set(r.nonce, r.at);
}
const save = (name: string) => store?.save(name, queue.get(name) ?? []);
function tookAll(name: string, items: OwnerItem[], now = Date.now()) {
  const m = taken.get(name) ?? taken.set(name, new Map()).get(name)!;
  for (const i of items) if (i.nonce) { m.set(i.nonce, now); store?.took(name, i.nonce, now); }
}
/** Did the plugin take this nonce (within TAKEN_TTL)? */
export const ownerTook = (name: string, nonce: string, now = Date.now()) => { ensure(); const at = taken.get(name)?.get(nonce); return at !== undefined && now - at < TAKEN_TTL; };
/** Is this nonce in the queue at all (held, released, or waiting for a plugin)? */
export const ownerQueued = (name: string, nonce: string) => { ensure(); return (queue.get(name) ?? []).some((i) => i.nonce === nonce); };
/** Every agent with something in the queue, oldest first per agent (a page re-reads them after a restart). */
export const ownerItems = (name: string): OwnerItem[] => { ensure(); return [...(queue.get(name) ?? [])]; };
/** A cut not fetched this long is dropped: it must not end a later turn. */
export const CUT_TTL = 10_000;
/** Send now twice within this is one click: the second would end the turn that answers the message. */
export const CUT_GAP = 3_000;
/** After Send now's row is taken the rest stay held until the turn that answers it has run; this long at most if none starts. */
export const GO_TURN_WAIT = 60_000;
let waker: (name: string) => void = () => {};
let onTake: (name: string, items: OwnerItem[]) => void = () => {};
/** Told of every item handed to the plugin (the chat's send list dates it again, so a long hold is still matched to its line). */
export const setOwnerOnTake = (fn: (name: string, items: OwnerItem[]) => void) => { const was = onTake; onTake = fn; return was; };
let busyOf: (name: string) => boolean = () => false;
/** Does this agent's turn run now? Set by the chat routes, which know the agent's row. */
export const setOwnerBusy = (fn: (name: string) => boolean) => { const was = busyOf; busyOf = fn; return was; };
let turnsOf: (name: string) => number = () => 0;
/** How many turns this agent has begun. Set by the chat routes, which know the agent's row. */
export const setOwnerTurns = (fn: (name: string) => number) => { const was = turnsOf; turnsOf = fn; return was; };
// Send now ends the turn, and the agent is idle for a moment before the turn that answers the sent row begins. The other held rows
// must not leave in that moment (live 2026-12-03: they went to Claude Code's own queue, out of the page and past Cancel).
const goTook = new Map<string, { turns: number; at: number }>(); // agent name -> turn count and time when a Send now row was taken
/** Does a turn run, or is the turn that answers a Send now still to come? */
function busy(name: string, now = Date.now()) {
  if (busyOf(name)) return true;
  const g = goTook.get(name);
  if (g && turnsOf(name) === g.turns && now - g.at < GO_TURN_WAIT) return true;
  goTook.delete(name);
  return false;
}

export const setOwnerWaker = (fn: (name: string) => void) => { const was = waker; waker = fn; return was; };
/** A hello that can take owner chat wakes the poll for what waited. */
export const setOwnerCapable = (name: string, on: boolean) => { ensure(); if (!on) { capable.delete(name); return; } capable.add(name); if (ownerHas(name)) waker(name); };
export const ownerCapable = (name: string) => capable.has(name);
/** A retry (same nonce) replaces the item that still waits, so it arrives once. */
export function ownerPush(name: string, item: OwnerItem) { ensure(); queue.set(name, [...(queue.get(name) ?? []).filter((i) => !item.nonce || i.nonce !== item.nonce), item]); save(name); waker(name); }
/** The items the plugin may take now: all of them between turns, only Send now's during one. */
const open = (name: string, now = Date.now()) => { ensure(); const l = queue.get(name) ?? []; return busy(name, now) && !steers.has(name) ? l.filter((i) => i.go) : l; }; // a host that steers takes every item into the running turn: nothing waits for its end
export const ownerHas = (name: string) => open(name).length > 0;
/** Items held back for the running turn: the queue above the composer. */
export const ownerHeld = (name: string): OwnerItem[] => (ensure(), busy(name) && !steers.has(name) ? (queue.get(name) ?? []).filter((i) => !i.go) : []);
/** Is this nonce held back (not yet handed to the plugin)? */
/** Handed to a host that steers while its turn runs: the words enter at the turn's next step, and cannot be taken back. */
export const ownerEnters = (name: string): boolean => (ensure(), steers.has(name) && busy(name));
export const ownerIsHeld = (name: string, nonce: string) => ownerHeld(name).some((i) => i.nonce === nonce);
/** Take a held item out for good: the agent never gets it. False = it is not held (gone to the plugin already). */
export function ownerCancel(name: string, nonce: string): boolean {
  const l = queue.get(name) ?? [];
  if (!ownerIsHeld(name, nonce)) return false;
  queue.set(name, l.filter((i) => i.nonce !== nonce)); save(name);
  return true;
}
/** Take an item the service itself queued (a scheduled run) back, held or not. False = the plugin has it already. */
export function ownerWithdraw(name: string, nonce: string): boolean {
  if (!ownerQueued(name, nonce)) return false;
  queue.set(name, (queue.get(name) ?? []).filter((i) => i.nonce !== nonce)); save(name);
  return true;
}
/** Send now for one held item: it goes to the plugin on the next poll, ahead of the turn's end. False = not held. */
export function ownerRelease(name: string, nonce: string): boolean {
  if (!ownerIsHeld(name, nonce)) return false;
  queue.set(name, (queue.get(name) ?? []).map((i) => (i.nonce === nonce ? { ...i, go: true } : i))); save(name);
  waker(name);
  return true;
}
/** Is there something the agent's plugin can take now? */
export const ownerReady = (name: string) => capable.has(name) && (ownerHas(name) || cuts.has(name));
export const setOwnerAbortable = (name: string, on: boolean) => { if (on) abortable.add(name); else abortable.delete(name); };
export const ownerAbortable = (name: string) => abortable.has(name);
/** A protocol host (protocolHost.ts) steers Send now into the running turn: no turn starts for it, so the rest wait only for that turn's end. */
export const setOwnerSteers = (name: string, on: boolean) => { if (on) steers.add(name); else steers.delete(name); };
/** Ask the agent's plugin to end the running turn. `turn` = the turn the owner saw ("" = whatever runs).
 *  `keep`: a command that runs in the turn goes on in the background (Send now); without it the command ends with the turn (Stop).
 *  False = this plugin cannot do it (an older one, or it is not polling). */
export function cutTurn(name: string, id: string, turn: string, now = Date.now(), keep = false): boolean {
  if (!capable.has(name) || !abortable.has(name) || !polledLately(id, now)) return false;
  cuts.set(name, { turn, at: now, keep }); lastCut.set(name, now); waker(name);
  return true;
}
export const cutLately = (name: string, now = Date.now()) => now - (lastCut.get(name) ?? -Infinity) < CUT_GAP;
/** Does the cut that waits end the turn's commands too? Read before ownerTakeCut takes it. */
export const cutEndsCommands = (name: string) => cuts.get(name)?.keep === false;
export function ownerTakeCut(name: string, now = Date.now()): string | null { const c = cuts.get(name); cuts.delete(name); return c && now - c.at < CUT_TTL ? c.turn : null; }
export function ownerTake(name: string, now = Date.now()): OwnerItem[] {
  if (!capable.has(name)) return [];
  const take = open(name, now), l = queue.get(name) ?? [];
  if (!take.length) return take;
  if (take.length < l.length && !steers.has(name)) goTook.set(name, { turns: turnsOf(name), at: now }); // Send now's rows: the rest wait for the answer
  if (take.length === l.length) queue.delete(name); else queue.set(name, l.filter((i) => !take.includes(i)));
  save(name); tookAll(name, take); onTake(name, take);
  return take;
}
/** Tests only. */
export function ownerReset() { ownerForget(); }
/** A service restart, as far as memory goes: everything above is forgotten, the database keeps the queue. Tests only. */
export function ownerForget() { goTook.clear(); queue.clear(); capable.clear(); abortable.clear(); steers.clear(); cuts.clear(); lastCut.clear(); taken.clear(); loaded = false; }
