// The shape of a built-in service entry (index.ts).
import type { Connection, Service, Tool } from "../types";

/** A tool of a built-in service: what `tools/list` says, and whether it only reads. */
export interface BuiltinTool extends Tool { description: string; inputSchema: Record<string, unknown> }
/** An MCP tool result. `isError` marks a failure the agent reads as text. */
export interface McpResult { content: { type: "text"; text: string }[]; isError?: boolean }
export const text = (t: string, isError = false): McpResult => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) });

/** One message somebody sent to the account. `id`: the service's own number of it. `chat`: where it was sent. `from`, `name`: who sent it.
 *  `file`: what came with it (a picture, a voice note, a document): `fetch` keeps it in a file and answers the path (null: it could not be
 *  fetched); called only for a message that is handed over. `reply`: the earlier message this one answers, with the start of its text. */
export interface Inbound { id: string; chat: string; from: string; name: string; at: number; text: string;
  file?: { kind: string; name?: string; fetch: () => Promise<string | null> }; reply?: { id: string; text: string } }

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
  /** The messages people sent to the account since `cursor` (null: all that the service still holds). It waits a while for one, so an
   *  empty answer is normal. `cursor` of the answer is where the next call starts. `files`: the folder a picture is kept in. Throws an
   *  Error with a text for the owner (never the key) when the service refuses. Only one reader may call this for one key. */
  receive?(ctx: { key: string; cursor: number | null; signal: AbortSignal; files: string }): Promise<{ cursor: number | null; messages: Inbound[] }>;
}

