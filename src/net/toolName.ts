// What a tool's own name says: the MCP server and tool it went through, and the kind of work it is. Pure: the server's
// feed (feed.ts) and the page's permission card (web/src/next/chat/toolText.ts permitCall) both read a call through it.
export type ToolKind = "read" | "image" | "search" | "web" | "agent" | "edit" | "command" | "browser" | "other";
/** The MCP server and tool a call went through. */
export interface StepMcp { server: string; tool: string }
const IMG_FILE = /\.(png|jpe?g|gif|webp)$/i;
/** The kind of work a tool call is: the page colours the step's tile by it (the state shows on the rail node instead). */
export function toolKind(name: string, input: Record<string, unknown>): ToolKind {
  if (name === "Read") return typeof input.file_path === "string" && IMG_FILE.test(input.file_path) ? "image" : "read";
  if (name === "Edit" || name === "MultiEdit" || name === "Write" || name === "NotebookEdit") return "edit";
  if (name === "Grep" || name === "Glob") return "search";
  if (name === "WebFetch" || name === "WebSearch") return "web";
  if (name === "Agent" || name === "Task") return "agent";
  if (name === "Bash") return "command";
  if (/^mcp__(claude-in-chrome|playwright|.*browser.*)__/i.test(name)) return "browser";
  return "other";
}
/** `mcp__server__tool` in its parts, the server without its plugin or claude.ai prefix; null for any other tool. */
export function mcpOf(name: string): StepMcp | null {
  const m = name.match(/^mcp__(.+?)__(.+)$/);
  if (!m) return null;
  return { server: m[1]!.replace(/^plugin_[^_]+_/, "").replace(/^claude_ai_/, ""), tool: m[2]!.replace(/_mcp$/, "") };
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);
const base = (p: string) => p.split("/").filter(Boolean).pop() ?? p;
export function stepTitle(name: string, input: Record<string, unknown>): string {
  const s = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : "");
  switch (name) {
    case "Bash": {
      const c = s("command");
      if (/\b(bun|npm|pnpm|yarn) (run )?(test|check)\b|\b(vitest|pytest|jest)\b|\bbun test\b/.test(c)) return "Running tests";
      if (/\b(build|vite build|web:build)\b/.test(c)) return "Building";
      // the agent's own words first; "git" is said only of a command that starts as one, not of a word inside it
      return clip(s("description"), 80) || (/^\s*git (commit|add|diff|status|log)\b/.test(c) ? "Using git" : "Running a command");
    }
    case "Read": return `Reading ${base(s("file_path"))}`;
    case "Edit": case "MultiEdit": return `Editing ${base(s("file_path"))}`;
    case "Write": return `Writing ${base(s("file_path"))}`;
    case "Grep": case "Glob": return "Searching the code";
    case "WebFetch": return "Reading a web page";
    case "WebSearch": return "Searching the web";
    case "Agent": case "Task": return `Sub-agent · ${clip(s("description"), 50) || "task"}`;
    case "Skill": return `Skill · ${s("skill")}`;
    case "ToolSearch": return "Loading tools";
    case "TodoWrite": case "TaskCreate": case "TaskUpdate": return "Updating the task list";
  }
  const m = mcpOf(name);
  if (!m) return name;
  return `${m.server === "claude-in-chrome" ? "Chrome" : m.server} · ${m.tool}`;
}

/** A call as the chat reads it: its connector (agentnet's own tools are not one), its words and its kind. One reading for
 *  a step of the feed and for the permission card that asks about the same call. */
export function callOf(name: string, input: Record<string, unknown>): { mcp?: StepMcp; title: string; tool: ToolKind } {
  const mcp = mcpOf(name);
  return { ...(mcp && mcp.server !== "agentnet" ? { mcp } : {}), title: stepTitle(name, input), tool: toolKind(name, input) };
}
