// The shape of a built-in service entry (index.ts).
import type { Connection, Service, Tool } from "../types";

/** A tool of a built-in service: what `tools/list` says, and whether it only reads. */
export interface BuiltinTool extends Tool { description: string; inputSchema: Record<string, unknown> }
/** An MCP tool result. `isError` marks a failure the agent reads as text. */
export interface McpResult { content: { type: "text"; text: string }[]; isError?: boolean }
export const text = (t: string, isError = false): McpResult => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) });

export interface Builtin {
  id: string; label: string; about: string;
  /** the maker's web address: the row draws the site's own icon from it (web logoOf) */
  home?: string;
  auth: "key";
  /** the form of a default place (`chat` of the connection), when the service has one */
  place?: RegExp;
  /** Test a key at the service. Throws an Error with a text for the owner (never the key) when it is refused. `label`: the account's name. */
  checkKey(key: string): Promise<{ label: string }>;
  tools: BuiltinTool[];
  /** Run a tool. Never throws for a refusal of the service: it answers an error result. Its text never holds the key. */
  call(name: string, args: Record<string, unknown>, ctx: { key: string; conn: Connection }): Promise<McpResult>;
}

