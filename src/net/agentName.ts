// Leaf module: agent names. No imports, so windows.ts can read it without loading the routes hub.
export const NAME_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
/** The role in an agent name: the name without its number and what follows it (web-dev-2 -> web-dev, backend-g3-x -> backend). */
export const roleOfName = (name: string) => name.replace(/-g?\d+(-.*)?$/i, "");
/** The type of an agent row: lead_type, else the soul before `@`. */
export const typeOf = (a: { lead_type?: string | null; soul?: string | null }) => a.lead_type || (a.soul ?? "").split("@")[0] || null;
