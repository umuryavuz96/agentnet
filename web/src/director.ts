// Who the director is, as the stream says (src/net/roles.ts on the service): the row marked `director`, else the name the
// service sent on hello (what the panel writes as). No side effects, so pure modules and their tests can read it; net.ts fills it.
import { reactive } from "vue";
import { startFailedOld } from "./startFailed";
import type { AgentRow } from "./net";

export const directorState = reactive({ hello: "", agents: {} as Record<string, AgentRow> });

/** The director's name: the row marked `director` (a live one first), else the name from hello. */
export function directorName(): string {
  const d = Object.values(directorState.agents).filter((a) => a.director);
  return (d.find((a) => a.life !== "gone" && a.life !== "failed") ?? d[0])?.name ?? directorState.hello;
}
/** Is this name the director's? For places that hold only a name (a message's from or to, a chat window). */
export const isDirectorName = (n: string | null | undefined): boolean => !!n && n === directorName();

/** Its start was refused for a sign-in: it waits for the owner, so it stays on the map, in its group in Cards, and keeps its need in the chat. */
export const waitsToStart = (a: { life?: string; needs?: readonly unknown[] } | null | undefined): boolean => a?.life === "failed" && !!a.needs?.length;
/** Rows the 2D map draws: the live and the starting ones (a new agent shows at once), one that waits for a sign-in to start, plus the director's row in any life, the same row the Home tree shows. */
export const mapShows = (a: { life?: string; name: string; needs?: readonly unknown[]; startFailed?: string | null; spawnedAt?: number; lifeSince?: number }, dir: string = directorName(), rows: readonly { name: string }[] = [], now: number = Date.now()): boolean =>
  a.life === "live" || a.life === "starting" || waitsToStart(a) || (!!a.startFailed && !startFailedOld(a, rows, now)) || a.name === dir;

/** What the director card does when Open gets a reply code. A stopped director is never resumed by Open: the card offers Resume or Start fresh. */
export const rootOpenAction = (code: string | undefined): "offer" | "move" | "none" => code === "NOT_RUNNING" ? "offer" : code === "NOT_IN_TMUX" ? "move" : "none";
