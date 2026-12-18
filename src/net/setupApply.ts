// AGENT-1262: the one place where a setup reaches a runtime that is not the default one. The core builds the SetupBundle (setupBundle.ts), the
// runtime's prepareConfig makes its folder, then applySetup writes the setup into it. The default kind never comes here: buildEnv writes its folder.
import { DEFAULT_PROVIDER, providerOf, type Runtime } from "../runtime";
import type { ConfigSetup, Prepared } from "../runtime/types";
import type { SetupBundle, SetupCaps, SetupReport } from "../runtime/setup";
import { logEvent } from "../core/logger";
import { db } from "../core/db";
import { bundleOf } from "./setupBundle";

export interface SetupOut { report: SetupReport; caps: SetupCaps; keys: string[]; bundle: SetupBundle; def: string | null; at: number }
const last = new Map<string, SetupOut>();
/** What the last start of this agent did with its setup, for the spawn answer. Undefined: it had none. */
export const setupReportOf = (name: string): Pick<SetupOut, "report" | "caps" | "keys"> | undefined => {
  const out = last.get(name);
  return out ? { report: out.report, caps: out.caps, keys: out.keys } : undefined;
};
/** Internal setup data for the runtime adapter; never return it in an API response. */
export const setupViewOf = (name: string): SetupOut | undefined => last.get(name);

export function recordSetup(name: string, bundle: SetupBundle, report: SetupReport, caps: SetupCaps, envDef?: string | null): SetupOut {
  let def: string | null = null;
  try { def = JSON.parse(envDef ?? "{}").def ?? null; } catch { /* no definition */ }
  const out = { report, caps, keys: bundle.keys, bundle, def, at: Date.now() };
  last.set(name, out);
  return out;
}

/** `rt.prepareConfig`, and for an agent of another kind with a setup of its own: the bundle goes in with it and `applySetup` runs after it. */
export async function prepareWithSetup(row: { id: string; name: string; env_def?: string | null }, project: string, rt: Runtime, setup: ConfigSetup): Promise<{ p: Prepared; setup?: SetupOut }> {
  if (!row.env_def || providerOf(row.id) === DEFAULT_PROVIDER) return { p: await rt.prepareConfig(row.name, setup) };
  const bundle = bundleOf(row, project, { kind: rt.kind }); if (!bundle) return { p: await rt.prepareConfig(row.name, setup) };
  const p = await rt.prepareConfig(row.name, { ...setup, setup: bundle }), report = await rt.applySetup(row.name, bundle), out = recordSetup(row.name, bundle, report, rt.setup, row.env_def);
  logEvent("info", "agentnet: setup applied", { agent: row.name, kind: rt.kind, dropped: report.dropped, files: report.files.length });
  return { p, setup: out };
}

/** The env_def of an agent row; null when it has none or the table is not there (a unit test with no database). */
export function envDefOf(id: string): string | null {
  try { return (db().query("SELECT env_def FROM agents WHERE id = ?").get(id) as { env_def: string | null } | null)?.env_def ?? null; } catch { return null; }
}
