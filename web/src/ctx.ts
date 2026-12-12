// Context use against the window an agent really runs with. Pure, so tests import it without the page state.
import { fmtTokens } from "./next/chat/ctxMap";
/** Context use against the window the agent really runs with: its compact window when it has one, else the model window. */
export function ctxView(r: { context: { tokens: number; window: number; pct: number; parts?: { id: string; name: string; tokens: number }[] } | null; compactWindow?: number | null } | null | undefined): { pct: number; tokens: number; window: number; model: number; compact: boolean; parts: { id: string; name: string; tokens: number }[] } | null {
  const c = r?.context; if (!c) return null;
  const w = r!.compactWindow && r!.compactWindow > 0 ? r!.compactWindow : c.window;
  return { pct: w > 0 ? (c.tokens / w) * 100 : c.pct, tokens: c.tokens, window: w, model: c.window, compact: w !== c.window, parts: c.parts ?? [] };
}
/** "Context 14% of 300k": the one line about an agent's context, for the composer's ring, the chat tab and the chat header. */
export const ctxLabel = (v: ReturnType<typeof ctxView>) => (v ? `Context ${Math.round(v.pct)}% of ${fmtTokens(v.window)}` : "Context not measured yet");
