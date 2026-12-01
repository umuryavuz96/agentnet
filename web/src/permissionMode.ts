/** How the cards and inspectors word the `claude --permission-mode` an agent was spawned with. */
const TEXT: Record<string, string> = { default: "Default", acceptEdits: "Accept edits", plan: "Plan", auto: "Auto", bypassPermissions: "Bypass: runs every command without asking" };
/** Unset: spawn passed no flag, so Claude's own settings decide. */
export const modeText = (m: string | null | undefined): string => (m ? TEXT[m] ?? m : "Claude's own setting");
export const isBypass = (m: string | null | undefined): boolean => m === "bypassPermissions";
