/** How the cards and inspectors word the `claude --permission-mode` an agent was spawned with. */
const TEXT: Record<string, string> = { default: "Default", acceptEdits: "Accept edits", plan: "Plan", auto: "Auto", bypassPermissions: "Bypass: runs every command without asking" };
/** Unset: spawn passed no flag, so Claude's own settings decide. */
export const modeText = (m: string | null | undefined): string => (m ? TEXT[m] ?? m : "Claude's own setting");
export const isBypass = (m: string | null | undefined): boolean => m === "bypassPermissions";
/** The modes in the order a picker shows them (the keys of TEXT: one source). */
export const MODES = Object.keys(TEXT);
/** What a mode does, in one plain sentence, for a picker's hint. */
const HINT: Record<string, string> = {
  default: "Asks before a tool that is not allowed.",
  acceptEdits: "Changes files without asking; asks before other tools.",
  plan: "Reads and plans only; changes nothing.",
  auto: "A check decides; asks only when the check refuses.",
  bypassPermissions: "Asks for nothing. Every command runs at once.",
};
export const modeHint = (m: string | null | undefined): string => (m ? HINT[m] ?? "" : "Claude's own settings decide.");
