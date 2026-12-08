// A design change the attached agent did not make reaches it as one message (design page 10, S17 "design changed since"): the
// owner pasted, tracked or removed a frame, a link the owner said Yes to gave frames, or a source gave a new version of a frame.
// Changes inside one burst are one message per agent. The agent's own op link is no news to it: the actor is skipped.
import { db } from "../../core/db";
import { ADMIN, byName, enqueueMessage } from "../routes";
import { flush } from "../store";
import { markingOf, type Marking } from "./marking";
import { frameView, pictureById } from "./pictures";

/** How long changes gather before the message goes. */
export const DESIGN_BURST_MS = 3_000;

/** "marked": marking of the frame's boxes ended (its `marking` field says how). */
export type FrameWhat = "added" | "changed" | "tracked" | "suggested" | "removed" | "marked";
interface Note { id: number; name: string; what: FrameWhat; changed?: number; gone?: number; added?: number }
const pending = new Map<number, { notes: (Note & { actor: string | null })[]; timer: ReturnType<typeof setTimeout> }>();

/** Notes a change of frames on a work. `actor` is the agent id that made it, or null for the owner or a source. */
export function noteFrames(workId: number, pids: readonly number[], what: FrameWhat, actor: string | null = null) {
  const notes: (Note & { actor: string | null })[] = [];
  for (const pid of pids) {
    const p = pictureById(pid);
    if (!p || p.workId !== workId) continue;
    const ch = what === "changed" ? frameView(workId, pid)?.change : null;
    notes.push({ id: p.id, name: p.name, what, ...(ch ? { changed: ch.changed, gone: ch.gone, added: ch.added } : {}), actor });
  }
  if (!notes.length) return;
  let p = pending.get(workId);
  if (!p) { p = { notes: [], timer: setTimeout(() => sendNotes(workId), DESIGN_BURST_MS) }; pending.set(workId, p); }
  for (const n of notes) { const i = p.notes.findIndex((x) => x.id === n.id); if (i >= 0) p.notes[i] = n; else p.notes.push(n); }
}

function sendNotes(workId: number) {
  const p = pending.get(workId);
  if (!p) return;
  clearTimeout(p.timer);
  pending.delete(workId);
  const chats = db().query("SELECT DISTINCT agent_id, agent FROM work_chats WHERE work_id = ?").all(workId) as { agent_id: string; agent: string }[];
  for (const c of chats) {
    const frames = p.notes.filter((x) => x.actor !== c.agent_id).map(({ actor: _a, ...x }) => ({ ...x, marking: markingOf(x.id) })), n = frames.length, to = n ? byName(c.agent) : null;
    const text = `[design-change] ${JSON.stringify({ work: workId, frames })}\nThe design of work ${workId} changed (${n} frame${n === 1 ? "" : "s"}). Read it with work_draft op get {id: ${workId}}.${markingLine(frames)}`;
    if (to) enqueueMessage(ADMIN, to, text, "info", null, `work ${workId}: ${frames.every((f) => f.what === "marked") ? "boxes " + (frames.some((f) => f.marking === "failed") ? "failed" : "ready") : "design changed"}`);
  }
  flush();
}

/** What the agent must know about boxes that are not final: frames still being marked have boxes [] for now. */
function markingLine(frames: { id: number; what: FrameWhat; marking: Marking }[]): string {
  const ids = (m: Marking, f: (x: { what: FrameWhat }) => boolean = () => true) => frames.filter((x) => x.marking === m && f(x)).map((x) => x.id).join(", ");
  const still = ids("marking"), failed = ids("failed"), ready = ids("marked", (x) => x.what === "marked");
  return [
    still && ` Frame ${still} is still being marked: its boxes are [] until a second message says the boxes are ready.`,
    failed && ` Marking failed for frame ${failed}: it has no boxes; the owner can press Mark again.`,
    ready && ` Marking ended: the boxes are ready for frame ${ready}.`,
  ].filter(Boolean).join("");
}

/** The agent an ask of the owner goes to: the one that attached to the work last and is still there. */
export function attachedAgent(workId: number): string | null {
  const chats = db().query("SELECT agent FROM work_chats WHERE work_id = ? ORDER BY at DESC, rowid DESC").all(workId) as { agent: string }[];
  return chats.find((c) => byName(c.agent))?.agent ?? null;
}

/** "Capture the app screen": one message to that agent. Null when no agent is attached. */
export function askCapture(workId: number, frame: { number: number; name: string }): string | null {
  const agent = attachedAgent(workId), to = agent ? byName(agent) : null;
  if (!to) return null;
  enqueueMessage(ADMIN, to, `Capture the app screen for frame ${String(frame.number).padStart(2, "0")} ${frame.name} and link it to this work.`, "info", null, `work ${workId}: capture the app screen`);
  flush();
  return agent;
}

/** Sends every gathered change now (tests, and a clean stop). */
export function flushDesignNotes() { for (const id of [...pending.keys()]) sendNotes(id); }
