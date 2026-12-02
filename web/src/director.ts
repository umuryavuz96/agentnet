// Who the director is, as the stream says (src/net/roles.ts on the service): the row marked `director`, else the name the
// service sent on hello (what the panel writes as). No side effects, so pure modules and their tests can read it; net.ts fills it.
import { reactive } from "vue";
import type { AgentRow } from "./net";

export const directorState = reactive({ hello: "", agents: {} as Record<string, AgentRow> });

/** The director's name: the row marked `director` (a live one first), else the name from hello. */
export function directorName(): string {
  const d = Object.values(directorState.agents).filter((a) => a.director);
  return (d.find((a) => a.life !== "gone" && a.life !== "failed") ?? d[0])?.name ?? directorState.hello;
}
/** Is this name the director's? For places that hold only a name (a message's from or to, a chat window). */
export const isDirectorName = (n: string | null | undefined): boolean => !!n && n === directorName();
