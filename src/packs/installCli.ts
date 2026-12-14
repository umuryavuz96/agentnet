// Part "install": `agentnet team add|list|remove`. `add` shows the owner what a pack brings, and only a typed "y" installs it.
import { homedir } from "node:os";
import { resolve } from "node:path";
import type { CliCtx } from "./cli";
import type { Pack, PackCard, PackFault } from "./types";

const USAGE = `usage: agentnet team add <git url | folder>
       agentnet team list
       agentnet team remove <name>`;
/** Where the answers come from. `ask` gives the typed line; null = no answer. */
export interface Terminal { tty: boolean; ask: (question: string) => string | null }
const terminal = (): Terminal => ({ tty: !!process.stdin.isTTY && !!process.stdout.isTTY, ask: (q) => prompt(q) });

/** The text of a stranger on one line: a line break or a terminal code in it shows as text, so it cannot draw a line of its own. */
export const safe = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => (c === "\n" ? "\\n" : `\\u{${c.codePointAt(0)!.toString(16)}}`));
/** The events of a hook in plain words; another event keeps its name. */
const WHEN: Record<string, string> = { SessionStart: "when the agent starts", UserPromptSubmit: "at each message to the agent", PreToolUse: "before each tool call", PostToolUse: "after each tool call", PermissionRequest: "at each question for a permission", Stop: "at the end of each turn", SessionEnd: "when the agent ends" };
/** Files of a skill that are only text or a picture. Each other file counts as a script, also one that we do not know. */
const DATA = /\.(md|txt|json|ya?ml|csv|png|jpe?g|gif|webp|svg)$/i;
const TRUST = "The agents of this pack follow the text of its author, and its programs can read every file that you can read. Install it only when you trust the author.";

interface Checked { pack: Omit<Pack, "dir">; missing: string[]; installed: string | null; commit: string | null; refused: string | null }
type Row = PackCard & { brings: Pack["brings"]; hooks_ok: boolean; changed: boolean; missing: string[]; commit: string | null };
const from = (source: string, commit: string | null) => `from ${safe(source)}${commit ? ` (${commit.slice(0, 7)})` : ""}`;

/** Everything that the pack can start, and everything that it needs. */
function list({ pack: p, missing, installed, commit }: Checked, source: string): string {
  const out = [`${p.name} ${p.version}   ${from(source, commit)}`, `  ${safe(p.description)}`, ...(installed ? [`  It replaces version ${installed}, which is installed.`] : [])];
  let head = ""; const row = (h: string, text: string) => { out.push(`  ${(h === head ? "" : h).padEnd(10)}${text}`); head = h; };
  const item = (h: string, kind: string, name: string, text: string) => row(h, `${kind.padEnd(8)}${name.padEnd(10)} ${text}`), under = (h: string, text: string) => row(h, `${" ".repeat(19)}${text}`);
  row("agents", p.types.map((t) => t.name).join(", ")); row("flows", p.flows.map((f) => f.name).join(", "));
  for (const s of p.brings.servers) { item("brings", "server", s.name, `runs: ${safe(s.runs)}`); if (s.note) under("brings", `note: ${safe(s.note)}`); }
  for (const s of p.brings.skills) {
    const scripts = s.files.filter((f) => !DATA.test(f)), n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
    item("brings", "skill", s.name, `${n(s.files.length, "file")}${scripts.length ? ` (${n(scripts.length, "script")}: ${scripts.map(safe).join(", ")})` : ""}`); under("brings", `files: ${s.files.map(safe).join(", ")}`);
  }
  for (const h of p.brings.hooks) item("brings", "hook", h.type, `${WHEN[h.event] ?? `at ${h.event}`} runs: ${safe(h.command.replace("$LIBRARY/", ""))}`);
  if (head === "flows") row("brings", "no server, no skill and no hook");
  const needs = (["servers", "skills", "programs"] as const).flatMap((k) => p.needs[k].map((n) => [k.slice(0, -1), n] as const));
  for (const [kind, n] of needs) item("needs", kind, n, !missing.includes(`${kind} ${n}`) ? "here" : `MISSING: ${kind === "program" ? "install it" : "add it to your library"} before you run the team`);
  return out.join("\n");
}

export async function installCmd(word: "add" | "list" | "remove", args: string[], o: CliCtx, t: Terminal = terminal()): Promise<number> {
  const call = async (path: string, method = "GET", body?: unknown): Promise<any> => {
    const r = await fetch(`${o.panel}/packs${path}`, { method, headers: o.headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(150_000) }), j = await r.json().catch(() => ({})) as any; // git has 60 s for each of its calls
    if (!r.ok) throw new Error([safe(j.detail ?? j.error ?? `the server answered ${r.status}`), ...((j.faults ?? []) as PackFault[]).map((f) => `  ${safe(f.file)}: ${safe(f.error)}`)].join("\n"));
    return j;
  };
  const yes = (q: string) => /^y(es)?$/i.test((t.ask(`${q} [y/N]`) ?? "").trim());
  if (args.length !== (word === "list" ? 0 : 1) || args[0]?.startsWith("-")) { console.error(USAGE); return 2; }
  try {
    if (word === "list") {
      const { packs } = await call("") as { packs: Row[] };
      console.log(packs.map((p) => [`${p.name} ${p.version}   ${from(p.source, p.commit)}${p.brings.hooks.length ? `   hooks ${p.hooks_ok ? "on" : "off"}` : ""}`, ...(p.changed ? ["  changed after the install: it does not start. Install it again"] : []), ...(p.missing.length ? [`  missing: ${p.missing.join(", ")}`] : [])].join("\n")).join("\n") || "no packs"); return 0;
    }
    if (word === "remove") { await call(`/${encodeURIComponent(args[0]!)}`, "DELETE"); console.log(`${args[0]} is removed`); return 0; }
    // The server has another working folder, so a folder goes with its full path.
    const source = /^(\/|~\/|\.{1,2}(\/|$))/.test(args[0]!) ? resolve(args[0]!.replace(/^~(?=\/)/, homedir())) : args[0]!, c = await call("/check", "POST", { source }) as Checked, hooks = c.pack.brings.hooks.length > 0;
    console.log(list(c, source));
    if (c.refused) throw new Error(safe(c.refused));
    console.log(`\n${TRUST}\n`);
    if (!t.tty) { console.error("agentnet: nothing is installed. The owner has to answer in a terminal: run the same command there"); return 1; }
    if (!yes("Install this pack?")) { console.log("nothing is installed"); return 1; }
    const on = hooks && yes("Let its hooks run? They start by themselves, without a question each time.");
    await call("", "POST", { source, digest: c.pack.digest, hooks: on });
    console.log(`${c.pack.name} ${c.pack.version} is installed${hooks ? `, and its hooks are ${on ? "on" : "off"}` : ""}.${c.missing.length ? ` Still missing: ${c.missing.join(", ")}.` : ""}`); return 0;
  } catch (e) { console.error(`agentnet: ${(e as Error).message}`); return 1; }
}
