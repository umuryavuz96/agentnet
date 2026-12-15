// The local layer (G539): machine-only instructions in $AGENTNET_HOME/local/*.md. Pure: register.ts reads the files, this shapes the text.
// scripts/spawn-agent.sh does the same for a spawned agent's instructions file (keep the two in step; test/local-layer.test.ts checks both).
export interface LocalWho { kind: string; roles: string[]; brains: string[] }
export interface LocalFile { name: string; text: string }
export const LOCAL_HEAD = "# Local setup (this machine only)";
const list = (v: string) => v.replace(/^\[|\]$/g, "").split(",").map((x) => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean);

/** A file may start with `---` frontmatter holding `roles:` and `brains:` lists; the rest is its body. */
export function parseLocal(text: string): { roles: string[]; brains: string[]; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const out = { roles: [] as string[], brains: [] as string[], body: (m ? text.slice(m[0].length) : text).trim() };
  for (const line of (m?.[1] ?? "").split("\n")) {
    const k = /^(roles|brains):\s*(.*)$/.exec(line.trim());
    if (k) out[k[1] as "roles" | "brains"] = list(k[2]!);
  }
  return out;
}

/** The section for one session: files in name order; a file with a list shows only to a matching role (or kind) or brain. Empty when nothing matches. */
export function localText(files: LocalFile[], who: LocalWho): string {
  const have = (want: string[], mine: string[]) => !want.length || want.some((w) => mine.includes(w));
  const parts = files.filter((f) => f.name.endsWith(".md")).sort((a, b) => (a.name < b.name ? -1 : 1)).map((f) => parseLocal(f.text))
    .filter((p) => p.body && have(p.roles, [who.kind, ...who.roles]) && have(p.brains, who.brains)).map((p) => p.body);
  return parts.length ? `${LOCAL_HEAD}\n\n${parts.join("\n\n")}` : "";
}
