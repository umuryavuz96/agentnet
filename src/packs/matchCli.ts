// Part "match": `agentnet team find|refresh`.
import type { CliCtx } from "./cli";
import type { findPacks, refreshCatalog } from "./match";

const USAGE = `usage: agentnet team find "<task or area>"
       agentnet team refresh`;
/** The text of a stranger on one line: a line break or a terminal code in it shows as a space. */
const safe = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ");

export async function matchCmd(word: "find" | "refresh", args: string[], o: CliCtx): Promise<number> {
  if (args.length !== (word === "find" ? 1 : 0) || args[0]?.trim() === "") { console.error(USAGE); return 2; }
  const call = async <T>(path: string, method = "GET"): Promise<T> => {
    const r = await fetch(`${o.panel}/packs${path}`, { method, headers: o.headers, signal: AbortSignal.timeout(600_000) }), j = await r.json().catch(() => ({})) as any; // a refresh reads each repository of the list
    if (!r.ok) throw new Error(j.detail ?? j.error ?? `the server answered ${r.status}`);
    return j;
  };
  const unread = (errors: { source: string; error: string }[]) => errors.map((e) => `cannot read ${safe(e.source)}: ${safe(e.error)}`);
  try {
    if (word === "refresh") { const r = await call<Awaited<ReturnType<typeof refreshCatalog>>>("/refresh", "POST"); console.log([`${r.read} pack${r.read === 1 ? "" : "s"} read`, ...unread(r.errors)].join("\n")); return 0; }
    const { packs, errors } = await call<ReturnType<typeof findPacks>>(`/find?q=${encodeURIComponent(args[0]!)}`);
    const row = ({ card: c, why }: (typeof packs)[number]) => `${c.name} ${c.version}   ${c.installed ? "installed" : "not installed"}   from ${safe(c.source)}\n  ${safe(c.description)}\n  fits: ${why}`;
    console.log([...(packs.length ? packs.map(row) : ["no pack fits"]), ...unread(errors)].join("\n")); return 0;
  } catch (e) { console.error(`agentnet: ${safe((e as Error).message)}`); return 1; }
}
