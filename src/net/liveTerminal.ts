// A terminal patch runs in wire order. A question suspends the rest until the pane confirms the change.
import { db } from "../core/db";
import { logEvent } from "../core/logger";
import type { LiveQuestion } from "../runtime/types";
import { addPermit, clearPermit, pollPermit, permitError } from "./permits";
import { setLiveMode, typeLive, type Refusal } from "./agentRestart";
import { emit, flush } from "./store";

type Key = "model" | "effort" | "mode";
type Step = { key: Key; line: string; value: string };
export interface LiveTermDeps {
  type?: (name: string, key: "model" | "effort", line: string) => ReturnType<typeof typeLive>;
  mode?: (name: string, mode: string) => ReturnType<typeof setLiveMode>;
  askWaitMs?: number;
}
const ASK_WAIT_MS = 10 * 60_000;
const COL = { model: "model", effort: "effort", mode: "permission_mode" } as const;
/** The session took the change: the row and the live card show it now, not only after the next turn. */
const take = (id: string, s: Step) => {
  db().run(`UPDATE agents SET ${COL[s.key]} = ? WHERE id = ?`, [s.value, id]);
  emit({ agent: id, type: "SettingsChanged", data: { [s.key]: s.value }, source: "service", ts: Date.now() }); flush();
};
type Ran = { ok: true; asked?: Key } | Refusal;

export async function runLive(name: string, id: string, steps: Step[], d: LiveTermDeps): Promise<Ran> {
  for (const [i, s] of steps.entries()) {
    const r: { ok: true; asked?: LiveQuestion } | Refusal = s.key === "mode" ? await (d.mode ?? setLiveMode)(name, s.value) : await (d.type ?? typeLive)(name, s.key, s.line);
    if (!r.ok) return r;
    if (r.asked) {
      void watch(name, id, s, r.asked, steps.slice(i + 1), d).catch(e => {
        logEvent("warn", "agentnet: live question failed", { agent: name, error: String(e) });
        permitError(name, `Could not verify the ${s.key} change.`);
      });
      return { ok: true, asked: s.key };
    }
    take(id, s);
  }
  return { ok: true };
}

async function watch(name: string, id: string, s: Step, q: LiveQuestion, rest: Step[], d: LiveTermDeps) {
  const permit = addPermit(name, { tool: `/${s.key}`, terminal: true }, Date.now(), q.dialog);
  const result = await pollPermit(name, permit.id, d.askWaitMs ?? ASK_WAIT_MS);
  if (result.state === "pending") {
    clearPermit(name, permit.id);
    const closed = q.cancel();
    permitError(name, `The ${s.key} question timed out. ${closed ? "The switch was cancelled." : "Check the session."}`);
    return;
  }
  if (result.state !== "answered" || result.decision.behavior !== "allow") return;
  if (!await q.confirmed()) return permitError(name, `The session did not show the requested ${s.key} change.`);
  take(id, s);
  if (rest.length) {
    const next = await runLive(name, id, rest, d);
    if (!next.ok) permitError(name, next.detail);
  }
}
