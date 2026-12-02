// How the agent globe moves from one state to the next: by size, from its centre. The slot keeps its size; only the
// globe drawn in it grows or shrinks (transform), so nothing beside it moves. One rule gives every case: a globe that
// gets smaller only shrinks; a globe that gets bigger first collapses into its centre and then expands as the working
// globe; a globe that is born (its card forms) has nothing to collapse, so it only expands, to the working globe too.
// What came out of the centre as the working globe then only shrinks, if its agent is not working.
import type { GlobeState } from "./globe";

/** The globe's drawn size per state, as a share of its slot: working > idle > dead. */
export const SCALE: Record<GlobeState, number> = { running: 1, idle: 0.85, stopped: 0.7 };

export type Beat = "shrink" | "collapse" | "expand";
/** Each beat's length and curve is a house motion token (tokens.css `--an-dur-*`, `--an-ease-*`). The shrink and the
 *  collapse do not overshoot, so a shrink never grows back; the expand is the house spring. */
export const TOKEN = { shrink: "pop", collapse: "page", expand: "spring" } as const satisfies Record<Beat, string>;
/** Reduce Motion: the old globe fades out as the new one fades in, at their own sizes; nothing scales. The tokens are
 *  0 there, so this length is its own: the house length of a state change. */
export const FADE_MS = 150;

/** One beat: the globe moves to `scale` drawn as `look`. */
export interface Phase { beat: Beat; scale: number; look: GlobeState }

/** The beats from the globe drawn as `from` to the state `to`; `from` null is a globe that is born (nothing drawn yet).
 *  A stopped agent is not born, and a globe already in its state does not move: both give no beat. */
export function transition(from: GlobeState | null, to: GlobeState): Phase[] {
  if (from === to || (from === null && to === "stopped")) return [];
  if (from !== null && SCALE[to] < SCALE[from]) return [settle(to)];
  // out of the centre it is always the working globe; an agent that is not working shrinks from there
  const arrive: Phase[] = [{ beat: "expand", scale: SCALE.running, look: "running" }, ...(to === "running" ? [] : [settle(to)])];
  return from === null ? arrive : [{ beat: "collapse", scale: 0, look: from }, ...arrive];
}

/** The globe goes to the state's size from where it is: a shrink, and a change of mind half way (back to the state
 *  still drawn). */
export function settle(to: GlobeState): Phase { return { beat: "shrink", scale: SCALE[to], look: to }; }
