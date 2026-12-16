// Shared interface of protocol adapters: a process the server drives over stdio (Codex app-server, an ACP agent). The core reads Caps.protocol, never a provider name.
export type ProtocolKind = "app-server" | "acp";                       // Caps.protocol: the core reads this field, never a provider name
/** A turn that ended at the provider's usage or spend limit: the provider's own words and the reset (ms) when it gives one. Each adapter says how it knows. */
export interface UsageLimit { text: string; resetsAt?: number }
export type ProtocolEvent =
  | { type: "turnStarted"; turn: string }
  | { type: "turnEnded"; turn: string; reason: "done" | "interrupted" | "error"; detail?: string; limit?: UsageLimit }
  | { type: "message"; role: "agent" | "thought"; text: string }      // chunks are joined by the adapter
  | { type: "toolCall"; id: string; title: string; status: "pending" | "running" | "done" | "failed"; input?: unknown; output?: string }
  | { type: "permissionAsk"; id: string; tool: string; detail: string; options: { id: string; label: string; allow: boolean }[] }
  | { type: "usage"; input: number; output: number }
  | { type: "settingsApplied" }                                       // a turn/start carried the values of setSettings
  | { type: "exit"; code: number | null };
export interface ProtocolAgent {
  start(o: { cwd: string; env: Record<string, string>; resume: string | null; mcp: { name: string; command: string; args: string[]; env: Record<string, string> }[] }): Promise<{ session: string }>;
  deliver(text: string): Promise<void>;           // only when idle: Codex turn/start, agy session/prompt. The server queue calls it on turnEnded.
  steer(text: string): Promise<void>;             // Send now, mid-turn: Codex turn/steer, agy a second session/prompt
  interrupt(): Promise<void>;                     // Stop: Codex turn/interrupt, agy session/cancel. The queue stays.
  answer(permissionId: string, optionId: string): Promise<void>;   // the owner's card answer; no answer is never an allow
  on(cb: (e: ProtocolEvent) => void): () => void;
  /** Optional: values for the next turn (the wire of Runtime.liveWire). Earlier values stay until a new one replaces them. */
  setSettings?(wire: Record<string, string>): void;
  idle(): boolean;
  stop(): Promise<void>;                          // ends the process
}
