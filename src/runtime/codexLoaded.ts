import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { providerDir } from "../core/layout";
import type { SetupOut } from "../net/setupApply";
import type { LoadedRow } from "../net/loaded";
import type { Named } from "../net/agentEnv";
import { INSTRUCTIONS_FILE, OLD_FILE } from "./codexInstructions";

/** Codex uses at most one nonempty instruction file per folder. */
export function codexProjectFiles(work: string): string[] {
  const end = resolve(work), dirs: string[] = [];
  let d = end;
  for (;;) {
    dirs.unshift(d);
    if (existsSync(join(d, ".git"))) break;
    const up = dirname(d);
    if (up === d) { dirs.splice(0, dirs.length, end); break; }
    d = up;
  }
  return dirs.flatMap((dir) => {
    const file = ["AGENTS.override.md", "AGENTS.md", "CLAUDE.md"].map((n) => join(dir, n)).find((p) => { try { return statSync(p).isFile() && statSync(p).size > 0; } catch { return false; } });
    return file ? [file] : [];
  });
}

/** A setup report says what the writer applied. It does not confirm what Codex loaded. */
export function codexLoadedView(name: string, project: string, setup?: SetupOut) {
  const config = providerDir(name, "codex"), work = setup?.bundle.work ?? project, named = setup?.bundle.named ?? [];
  const rows: LoadedRow[] = named.map((n) => ({ ...n, defined: true, loaded: null, state: "loading is not confirmed" }));
  const add = (kind: Named["kind"], item: string, from: Named["from"]) => {
    if (!rows.some((r) => r.kind === kind && r.name === item)) rows.push({ kind, name: item, from, defined: true, loaded: null, state: "loading is not confirmed" });
  };
  if (setup) {
    for (const n of Object.keys(setup.bundle.mcpServers)) add("server", n, "type");
    for (const n of Object.keys(setup.bundle.skills)) add("skill", n, "type");
    for (const n of setup.bundle.rules.files) add("rule", n, "type");
    for (const [kind, rules] of Object.entries(setup.bundle.permissions)) if (Array.isArray(rules)) for (const n of rules) add("permission", `${kind} ${n}`, "type");
    for (const n of Object.keys(setup.bundle.hooks)) add("hook", n, "type");
    const kinds = { mcpServers: "server", skills: "skill", plugins: "plugin", rules: "rule", permissions: "permission", hooks: "hook" } as const;
    for (const drop of setup.report.dropped) {
      const kind = kinds[drop.part], item = drop.part === "mcpServers" ? drop.item.replace(/^mcp /, "") : drop.item;
      const existing = rows.find((r) => r.kind === kind && r.name === item);
      if (existing) { existing.loaded = false; existing.state = drop.why; }
      else rows.push({ kind, name: item, from: "type", defined: true, loaded: false, state: drop.why });
    }
  }
  for (const file of work ? codexProjectFiles(work) : []) add("rule", file, "repo");
  for (const file of [join(config, INSTRUCTIONS_FILE), join(config, OLD_FILE)]) if (existsSync(file)) add("rule", file, "agentnet");
  return { provider: "Codex", setup: setup?.def ?? null, config, work, project, rows, at: setup?.at ?? null };
}
