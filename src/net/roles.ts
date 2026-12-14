// Roles are row properties, never names (docs/audits/general-not-patches-2026-12-02.md, R1). A row says what it is:
// director (the owner's main session, which may reach and assign anyone), protected (never stopped, restarted or
// despawned from outside), singleton (a ghost row of its name is replaced on re-join), standing (never auto-finished)
// and scan (the read-only setup scan, which gets the adopt tools). Code asks these, never compares an agent name.
import { db } from "../core/db";
import { resolveRuntime, runtimeOfName, type Runtime } from "../runtime";
import { all, ensureSchema, type Snapshot } from "./store";

/** The name the director is given at start, and the name of the ADMIN pseudo-row. A default only: nothing decides by it. */
export const DIRECTOR_NAME = "root";
/** The name the setup scan session joins with (director.ts scan mode). */
export const SCAN_AGENT = "setup-scan";

export interface Roles { director: boolean; protected: boolean; singleton: boolean; standing: boolean; scan: boolean }
type Flag = boolean | number | null | undefined;
export interface HasRoles { director?: Flag; protected?: Flag; singleton?: Flag; scan?: Flag; lead?: Flag }

const DEFAULTS: Record<string, Partial<Roles>> = {
  [DIRECTOR_NAME]: { director: true, protected: true, singleton: true, standing: true },
  [SCAN_AGENT]: { singleton: true, standing: true, scan: true },
};
/** The roles a new row starts with: what the caller asked for, plus the defaults of the director's and the scan's start names.
 *  A director is always protected, singleton and standing. The only place a name maps to a role. */
export function rolesAtStart(name: string, asked: Partial<Roles> = {}): Roles {
  const d = { ...DEFAULTS[name], ...Object.fromEntries(Object.entries(asked).filter(([, v]) => v)) }, dir = !!d.director;
  return { director: dir, protected: dir || !!d.protected, singleton: dir || !!d.singleton, standing: dir || !!d.standing, scan: !!d.scan };
}

export const isDirector = (a: HasRoles | null | undefined): boolean => !!a?.director;
export const isProtected = (a: HasRoles | null | undefined): boolean => !!a?.protected;
export const isSingleton = (a: HasRoles | null | undefined): boolean => !!a?.singleton;
export const isScan = (a: HasRoles | null | undefined): boolean => !!a?.scan;
/** Comes back by itself when its process dies, and never sleeps: standing staff, and an agent with its own channel. The director has its own start (director.ts). */
export const stays = (a: { director?: Flag; standing?: Flag; channel?: string | null } | null | undefined): boolean => !!a && !a.director && (!!a.standing || !!a.channel);
/** A product lead or a lead copy (lead-layer spec 2): it spawns and grades members for the work its open job holds. */
export const isLead = (a: HasRoles | null | undefined): boolean => !!a?.lead;

/** The director's fold: the live one first, else the last one seen. Null when no director ever joined. */
export function director(rows: Snapshot[] = all()): Snapshot | null {
  const d = rows.filter(isDirector);
  return d.find((s) => s.life === "live") ?? d.sort((a, b) => b.spawnedAt - a.spawnedAt)[0] ?? null;
}
/** The director's live row in the agents table (not archived), or null. */
export const directorRow = <T>(): T | null => (ensureSchema(), db().query("SELECT * FROM agents WHERE director = 1 AND archived_at IS NULL ORDER BY gen DESC LIMIT 1").get() as T | null);

/** The name messages for the director go to: its row's name, else the start name (the ADMIN pseudo-row answers to it). */
export const directorName = (): string => directorRow<{ name: string }>()?.name ?? DIRECTOR_NAME;

/** The adapter that runs the director: its row's, else the default one (also when there is no database yet). */
export const directorRuntime = (): Runtime => { try { return runtimeOfName(directorName()); } catch { return resolveRuntime({}); } };

/** May `from` give `to` work (a task message that becomes an ask, a because for step_add)? Its boss may, and the director may. */
export const canAssign = (from: { name: string } & HasRoles, to: { boss?: string | null }): boolean => isDirector(from) || (!!to.boss && from.name === to.boss);

/** Why this row may not be stopped, restarted or despawned from outside, or null. */
export const guardProtected = (a: ({ name: string } & HasRoles) | null | undefined, verb: string): string | null =>
  a && isProtected(a) ? `${a.name} cannot be ${verb}` : null;
