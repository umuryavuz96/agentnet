// `agentnet team <word>`: each word belongs to one part, and the part has its own file. This file is shared and frozen.
import { resolve } from "node:path";
import type { Context } from "hono";
import { problem } from "../core/http";

/** `panel`: the address of the panel API (`${panel}/packs`). `headers`: JSON plus the token of the caller. */
export interface CliCtx { panel: string; headers: Record<string, string> }
export const later = (): number => { console.error("agentnet: this part of team packs is not built yet"); return 1; };
/** The answer of a path whose part is not built yet. */
export const notBuilt = (c: Context) => problem(c, 501, "Not built", "this part of team packs is not built yet");

const USAGE = `usage: agentnet team check <folder>                    does this folder hold a good pack? reads only
       agentnet team add <git url | folder>              show what a pack brings and needs, ask, then install it
       agentnet team list | remove <name>
       agentnet team run <pack>[/<flow>] "<task>" --project DIR [--goal G<n>]
       agentnet team runs [<id>] | stop <id>
       agentnet team find "<task or area>" | refresh     packs that fit; refresh reads the list of pack repositories again`;

export async function teamCmd(args: string[], o: CliCtx): Promise<number> {
  const [word, ...rest] = args;
  switch (word) {
    case "check": return check(rest[0]);
    case "add": case "list": case "remove": return (await import("./installCli")).installCmd(word, rest, o);
    case "run": case "runs": case "stop": return (await import("./flowCli")).flowCmd(word, rest, o);
    case "find": case "refresh": return (await import("./matchCli")).matchCmd(word, rest, o);
    default: console.error(USAGE); return 2;
  }
}

/** For the author of a pack: the same check as the install, with no service and no network. */
async function check(dir: string | undefined): Promise<number> {
  if (!dir) { console.error(USAGE); return 2; }
  const c = (await import("./load")).checkPack(resolve(dir));
  if (!c.ok) { console.error(`agentnet: this pack is refused:\n${c.faults.map((f) => `  ${f.file}: ${f.error}`).join("\n")}`); return 1; }
  const p = c.pack; console.log(`${p.name} ${p.version} is a good pack: ${p.types.length} agent types, ${p.flows.length} flow${p.flows.length > 1 ? "s" : ""} (${p.flows.map((f) => f.name).join(", ")})`);
  for (const s of p.brings.servers) if (s.note) console.log(`  server ${s.name}: ${s.note}`);
  return 0;
}
