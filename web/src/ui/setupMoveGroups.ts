import type { MoveItem } from "./setupMove";
const LABELS: Record<string, string> = { skill: "Skills", server: "Tools", rule: "Rules", hook: "Hooks", permission: "Permissions", plugin: "Plugins" };
export function moveGroups(items: MoveItem[]) {
  const groups = Object.entries(LABELS).map(([kind, label]) => ({ kind, label, items: items.filter((i) => i.canMove && i.kind === kind) })).filter((g) => g.items.length);
  return { groups, unavailable: items.filter((i) => !i.canMove) };
}

const WORDS: Record<string, [string, string]> = { skill: ["skill", "skills"], server: ["tool", "tools"], rule: ["rule", "rules"], hook: ["hook", "hooks"], permission: ["permission", "permissions"], plugin: ["plugin", "plugins"] };
export function copySummary(counts: Record<string, number>): string {
  const parts = Object.entries(WORDS).flatMap(([kind, words]) => counts[kind] ? [`${counts[kind]} ${counts[kind] === 1 ? words[0] : words[1]}`] : []);
  if (!parts.length) return "Your setup was copied. New agents get it; running agents after a restart.";
  const last = parts.pop()!, list = parts.length ? `${parts.join(", ")} and ${last}` : last;
  return `${list} copied. New agents get them; running agents after a restart.`;
}
export function undoNotice(files: string[], backup?: string) {
  return { text: "Kept, because you changed them after the copy:", files, ...(backup ? { backup } : {}) };
}
