// The start modes (`claude --permission-mode`): the one list. The spawn route checks a body against it and the registry
// (GET /v1/panel/runtimes) sends it to the create dialog, so the web names no mode.
export interface PermissionModeView { value: string; label: string; hint: string; /** true: the dialog shows a red note when it is picked */ danger?: boolean }
/** The five modes with Claude's words: a runtime that honors all five declares this list (`Runtime.startModes`). */
export const PERMISSION_MODE_VIEWS: readonly PermissionModeView[] = [
  { value: "default", label: "Ask before edits", hint: "Asks before a tool that is not allowed." },
  { value: "acceptEdits", label: "Accept edits", hint: "Changes files without asking; asks before other tools." },
  { value: "plan", label: "Plan only", hint: "Reads and plans only; changes nothing." },
  { value: "auto", label: "Auto", hint: "A check decides; asks only when the check refuses." },
  { value: "bypassPermissions", label: "Bypass: no checks", hint: "No permission checks. Every command runs at once.", danger: true },
];
/** What `claude --permission-mode` takes. Unset = no flag: Claude's own setting. */
export const PERMISSION_MODES = PERMISSION_MODE_VIEWS.map((m) => m.value) as readonly string[];
/** One row of a runtime's own list: the mode value from the one list above, the words of that runtime. `danger`: the mode runs with no permission checks (the dialog shows a red note); bypass is one by default. */
export const startMode = (value: string, label: string, hint: string, danger = value === "bypassPermissions"): PermissionModeView => {
  if (!PERMISSION_MODES.includes(value)) throw new Error(`unknown start mode ${value}`);
  return { value, label, hint, ...(danger ? { danger: true } : {}) };
};
