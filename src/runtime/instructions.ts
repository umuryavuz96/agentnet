// How each CLI names the agentnet tools and where it reads its instruction file. The text itself comes from src/core/instructions.ts.
// Codex: server `agentnet`, tool `x` (not verified in a live run).
import type { InstructionStyle } from "../core/instructions";

export const INSTRUCTION_STYLES = {
  /** Codex reads $CODEX_HOME/AGENTS.md and stops at 32 KiB. */
  codex: { tool: (id: string) => `agentnet/${id}`, search: false, maxBytes: 32 * 1024 - 1024 },
} satisfies Record<string, InstructionStyle>;
export const INSTRUCTION_FILES = { codex: "AGENTS.md" } as const;
