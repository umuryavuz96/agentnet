// Part "flows": `agentnet team run|runs|stop`.
import { resolve } from "node:path";
import type { CliCtx } from "./cli";
import type { FlowRun, FlowRunStep } from "./types";

const USAGE = `usage: agentnet team run <pack>[/<flow>] "<task>" --project DIR [--goal G<n>]
       agentnet team runs [<id>]
       agentnet team stop <id>`;
const line = (r: FlowRun) => `run ${r.id}  ${r.pack}/${r.flow}  ${r.state}  step ${r.step}${r.round ? `, fix round ${r.round}` : ""}  G${r.goal_id}  ${r.task.replace(/\s+/g, " ").slice(0, 80)}`;

export async function flowCmd(word: "run" | "runs" | "stop", args: string[], o: CliCtx): Promise<number> {
  const usage = () => { console.error(USAGE); return 2; };
  const call = async (path: string, method = "GET", body?: unknown): Promise<any> => {
    const r = await fetch(`${o.panel}/flows${path}`, { method, headers: o.headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30_000) }), j = await r.json().catch(() => ({})) as any;
    if (!r.ok) throw new Error(j.detail ?? j.error ?? `the server answered ${r.status}`);
    return j;
  };
  try {
    if (word === "run") {
      const flags: Record<string, string | undefined> = {}, rest: string[] = [];
      for (let i = 0; i < args.length; i++) if (args[i] === "--project" || args[i] === "--goal") flags[args[i]!] = args[++i]; else rest.push(args[i]!);
      const [name, task] = rest, goal = flags["--goal"], m = /^G?(\d+)$/i.exec(goal ?? "");
      if (!name || !task || rest.length > 2 || !flags["--project"] || ("--goal" in flags && !m)) return usage();
      const [pack, flow] = name.split("/"), { run } = await call("", "POST", { pack, ...(flow ? { flow } : {}), task, project: resolve(flags["--project"]), ...(m ? { goal_id: Number(m[1]) } : {}) });
      console.log(line(run)); return 0;
    }
    const id = args[0]; if (id === undefined ? word === "stop" : !/^\d{1,15}$/.test(id)) return usage();
    if (word === "stop") { console.log(line((await call(`/${id}/stop`, "POST")).run)); return 0; }
    if (id === undefined) { const { runs } = await call("") as { runs: FlowRun[] }; console.log(runs.length ? runs.map(line).join("\n") : "no runs"); return 0; }
    const { run, steps } = await call(`/${id}`) as { run: FlowRun; steps: FlowRunStep[] };
    console.log([line(run), ...(run.result ? [`  ${run.result}`] : []), ...steps.map((s) => `  ${s.n}. ${s.step}${s.round ? `, fix round ${s.round}` : ""}: ${s.state}${s.agent ? `  ${s.agent}` : ""}`)].join("\n")); return 0;
  } catch (e) { console.error(`agentnet: ${(e as Error).message}`); return 1; }
}
