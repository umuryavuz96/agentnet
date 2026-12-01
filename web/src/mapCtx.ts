// What the 2D map hands its nodes and lines. Every member is read through a computed in the node or line that needs it, so
// a change re-renders only the parts whose own values changed (Vue Flow's and React Flow's rule: a node component reads
// its own data, never the whole graph).
import type { ComputedRef, InjectionKey, Ref } from "vue";
import type { AgentRow } from "./net";
import type { CrewState } from "./crewTree";

export interface Person { id: string; name: string; row: AgentRow; state: CrewState; lead: boolean; boss: string | null; team: string }
export interface Region { id: string; title: string; goal: string; list: Person[] }
export interface Quiet { id: string; name: string; done: boolean }
export interface Line { key: string; up: string; d: string; sel: boolean; hot: boolean; th: number | null; q: boolean }
export interface Port { k: string; x: number; y: number; sel: boolean; hot: boolean; th: number | null }
export interface Flight { from: string; to: string; kind: string; id: number | null }

export interface MapCtx {
  selected: () => string | null | undefined;
  hadRoot: () => boolean | undefined;
  last: () => { dir: string | null; at: number } | null | undefined;
  byId: ComputedRef<Map<string, Person>>;
  root: ComputedRef<Person | null>;
  regionOf: ComputedRef<Map<string, Region>>;
  quietOf: (id: string) => Quiet[];
  boxOf: (id: string) => { width: string; height: string } | undefined;
  hueOf: (team: string) => number;
  hotId: ComputedRef<string | null>;
  hotKeys: ComputedRef<Set<string>>;
  hotRg: ComputedRef<string | null>;
  pick: (id: string) => void;
  pickTeam: (id: string) => void;
  details: (id: string) => void;
  resume: () => void;
  fresh: () => void;
  onHover: (id: string, on: boolean, el: HTMLElement) => void;
  onRgHover: (id: string, on: boolean) => void;
  // lines
  paths: ComputedRef<Line[]>;
  ports: ComputedRef<Port[]>;
  ghosts: Ref<{ key: string; d: string; th: number | null }[]>;
  flight: Ref<Flight | null>;
  beamD: ComputedRef<string | null>;
  beamCol: ComputedRef<string>;
  beamEls: { tailA: SVGPathElement | null; tailB: SVGPathElement | null; grad: SVGLinearGradientElement | null };
}
export const MAP: InjectionKey<MapCtx> = Symbol("fiber-map");

/** Keeps the previous value when the new one says the same, so nothing downstream runs again. */
export function same<T>(prev: T | undefined, next: T): T {
  return prev !== undefined && JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
}
