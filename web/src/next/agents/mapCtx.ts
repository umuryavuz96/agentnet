// What the map hands to every card and team header deep in its tree.
import type { InjectionKey } from "vue";
import type { AgentRow } from "../../net";

export interface MapCtx {
  /** The row of a name on the map; undefined for the director while it is not running. */
  agent: (name: string) => AgentRow | undefined;
  isSelected: (a: AgentRow) => boolean;
  isTeam: (id: string) => boolean;
  click: (a: AgentRow, e: MouseEvent) => void;
  open: (a: AgentRow) => void;
  menu: (a: AgentRow, e: MouseEvent) => void;
  team: (id: string) => void;
}
export const mapKey: InjectionKey<MapCtx> = Symbol("map");
