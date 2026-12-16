// AGENT-1262: one setup for every provider. The neutral shapes: what the server resolved from a setup.json (SetupBundle), what a runtime can carry of it
// (SetupCaps, one level per part) and what it did (SetupReport). Nothing here names a provider. Design: design-provider-neutral-setup.md, section 3.2.

export const SETUP_PARTS = ["skills", "mcpServers", "plugins", "rules", "permissions", "hooks"] as const;
export type SetupPart = (typeof SETUP_PARTS)[number];
export type SetupLevel = "full" | "partial" | "none";
/** What a runtime can carry. The page and the spawn report read this, never a provider name. A part that is not `full` has a note. */
export type SetupCaps = Record<SetupPart, SetupLevel> & {
  notes?: Partial<Record<SetupPart, string>>;
  /** What this CLI still shows beyond the bundle and cannot shut (design 12.5: project-level sources; built-ins). One line each; "not verified" says so. */
  visible?: string[];
};

/** One MCP server as library/servers.json holds it, without the fields that are only for agentnet's pages. */
export interface McpEntry {
  type?: "stdio" | "http"; command?: string; args?: string[]; env?: Record<string, string>;
  url?: string; headers?: Record<string, string>; headersHelper?: string;
}
export interface HookHandler { type: string; command?: string; timeout?: number /* seconds */ }
/** Hooks in the shape of setup.json: event name, then groups with an optional matcher. */
export type SetupHooks = Record<string, { matcher?: string; hooks: HookHandler[] }[]>;

export interface SetupBundle {
  agent: string; project: string; work: string;
  /** name -> folder of the skill */
  skills: Record<string, string>;
  mcpServers: Record<string, McpEntry>;
  /** names of the variables the servers read; a value is never in the bundle */
  keys: string[];
  /** parts a writer takes out of plugin folders (B1-B3 fill it; B0 leaves it empty) */
  lifted: { skills: Record<string, string>; mcpServers: Record<string, McpEntry>; hooks: SetupHooks };
  /** the text a rules file gets, and the files it comes from */
  rules: { text: string; files: string[] };
  permissions: { allow: string[]; ask: string[]; deny: string[]; defaultMode?: string };
  hooks: SetupHooks;
  /** parts that no runtime can carry (plugin commands, agents; hooks that are not a command) */
  droppedAtBuild: string[];
}

/** What a runtime did with a bundle: shown in the spawn report and on the agent page. */
export interface SetupReport { applied: Record<SetupPart, string[]>; dropped: { part: SetupPart; item: string; why: string }[]; files: string[];
  /** what the CLI shows beyond the bundle and cannot shut (design 12.5); the agent card lists it */ visible: string[] }

export const emptyApplied = (): SetupReport["applied"] => ({ skills: [], mcpServers: [], plugins: [], rules: [], permissions: [], hooks: [] });

/** The items of one part of a bundle, by name. */
export function itemsOf(b: SetupBundle, part: SetupPart): string[] {
  switch (part) {
    case "skills": return Object.keys(b.skills);
    case "mcpServers": return Object.keys(b.mcpServers);
    case "plugins": return b.droppedAtBuild.filter((x) => x.startsWith("plugin "));
    case "rules": return b.rules.files.length ? b.rules.files : b.rules.text ? ["rules"] : [];
    case "permissions": return ["allow", "ask", "deny"].flatMap((k) => (b.permissions[k as "allow" | "ask" | "deny"] as string[]).map((r) => `${k} ${r}`));
    case "hooks": return Object.entries(b.hooks).flatMap(([e, gs]) => gs.map((g) => (g.matcher ? `${e} ${g.matcher}` : e)));
  }
}

export const NOT_WRITTEN = "writer not built yet (AGENT-1262 B1/B2/B3)";
/** The report of a runtime whose writer is not built: every part is dropped, with the note, so the gap shows. Writes nothing. */
export function unwrittenReport(b: SetupBundle, visible: string[] = []): SetupReport {
  return { applied: emptyApplied(), dropped: SETUP_PARTS.map((part) => ({ part, item: itemsOf(b, part).join(", ") || "(none)", why: NOT_WRITTEN })), files: [], visible };
}

const BUILTINS = "built-in tools and slash commands (no CLI switch)";
const fullCaps = (): SetupCaps => ({ skills: "full", mcpServers: "full", plugins: "full", rules: "full", permissions: "full", hooks: "full",
  visible: [
    "16 built-in skills and 5 built-in plugins", BUILTINS,
  ] });
/** The default runtime: buildEnv writes its whole setup, so every part is full and applySetup has nothing to do. */
export const CLAUDE_SETUP: { setup: SetupCaps; applySetup: (agent: string, bundle: SetupBundle) => SetupReport } = {
  setup: fullCaps(), applySetup: () => ({ applied: emptyApplied(), dropped: [], files: [], visible: fullCaps().visible! }),
};
/** A runtime with a level table and no writer yet (B1-B3 replace `applySetup`). */
export const unwritten = (setup: SetupCaps): { setup: SetupCaps; applySetup: (agent: string, bundle: SetupBundle) => SetupReport } => ({ setup, applySetup: (_a, b) => unwrittenReport(b, setup.visible) });

// The honest level tables (design section 3.3). The writers that make them true are B1 (Codex), B2 (Gemini), B3 (agy).
export const CODEX_SETUP: SetupCaps = {
  skills: "full", mcpServers: "full", plugins: "partial", rules: "full", permissions: "partial", hooks: "full",
  notes: { plugins: "skills, MCP servers and hooks are lifted; slash commands, agents and output styles are dropped", permissions: "best effort via a shell hook" },
  visible: ["start-folder skills added after the start: each skill found at start is shut by path, a later one shows", "/etc/codex config and skills, if present", "start-folder skills shut by path still list, with enabled=false", "codex_apps, the built-in apps connector, in the app-server MCP status", "cloud-managed or admin config of the account, if any: not verified"],
};
export const GEMINI_SETUP: SetupCaps = {
  skills: "full", mcpServers: "full", plugins: "partial", rules: "full", permissions: "partial", hooks: "full",
  notes: { plugins: "skills, MCP servers and hooks are lifted; slash commands, agents and output styles are dropped", permissions: "shell and MCP rules map; path and domain rules are not verified" },
  visible: ["start-folder .gemini and .agents skills, settings and extensions: not verified how to shut (B2 checks)", "built-in skills and built-in tools"],
};
export const AGY_SETUP: SetupCaps = {
  skills: "full", mcpServers: "full", plugins: "partial", rules: "full", permissions: "partial", hooks: "partial",
  notes: { plugins: "skills, MCP servers and hooks are lifted; slash commands, agents and output styles are dropped", permissions: "command, file, URL and MCP rules map", hooks: "no SessionEnd, PreCompact or Notification; UserPromptSubmit is approximate" },
  visible: ["workspace .agents/skills, .agents/hooks.json and mcp_config.json: not verified how to shut (B3 checks)", "built-in tools"],
};
export const API_SETUP: SetupCaps = {
  skills: "none", mcpServers: "none", plugins: "none", rules: "none", permissions: "none", hooks: "none",
  notes: Object.fromEntries(SETUP_PARTS.map((p) => [p, "the API runtime has no files to write"])),
};

/** One line for the spawn plan: what this kind carries of a setup, and each part that is not full with its note. */
export function setupLine(c: SetupCaps): string {
  const not = SETUP_PARTS.filter((p) => c[p] !== "full").map((p) => `${p} ${c[p]}${c.notes?.[p] ? ` (${c.notes[p]})` : ""}`);
  return `setup: ${not.length ? `not full: ${not.join("; ")}` : "every part full"}`;
}
