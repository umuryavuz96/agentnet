// The built-in services that link agents (docs/api.md "Built-in services"): the section of Connections.vue draws every service whose
// entry says `from: "builtin"`, not one product. A connection of such a service is one account (a bot): `chat` is its default place,
// `agents` the agents that may use it. No token is ever read back: the key route keeps it (POST /connections/{name}/key).
import type { ConnectionView, ServiceView } from "../../../../src/net/connections/types";

export const isBuiltin = (s: Pick<ServiceView, "from"> | undefined) => s?.from === "builtin";
/** The built-in services of the list, and the connections that use them. */
export const builtinServices = (services: readonly ServiceView[]) => services.filter(isBuiltin);
export const connectionsOf = (list: readonly ConnectionView[], service: string) => list.filter((c) => c.service === service);
/** "Telegram bot" -> "Telegram bots": the section's title, from the service's label. */
export const plural = (label: string) => (/s$/i.test(label) ? label : `${label}s`);
/** "Telegram bot" -> "bot": the noun that the add button uses. */
export const noun = (label: string) => (label.trim().split(/\s+/).pop() ?? label).toLowerCase();
/** The live agents that the picker offers: not yet linked, by name. */
export const pickable = (live: readonly string[], linked: readonly string[]) => live.filter((n) => !linked.includes(n)).sort((a, b) => a.localeCompare(b));
/** The row's name: the account the key route found (`@username`), else the connection's own name. */
export const botName = (c: Pick<ConnectionView, "name" | "label">) => c.label ?? c.name;

