// Built-in services: a service that agentnet itself serves at /connections/<name>/mcp, with no outside MCP server. One entry each;
// the gateway, the store and the routes read the entry's fields and never name a product.
import type { Service } from "../types";
import type { Builtin } from "./types";
import { telegram } from "./telegram";
export { text } from "./types";
export type { Builtin, BuiltinTool, Inbound, McpResult } from "./types";
const entries: Builtin[] = [telegram];

export const builtinEntry = (id: string): Builtin | undefined => entries.find((e) => e.id === id);
/** The built-in entries as services of the list. `url` is empty: nothing outside serves them. */
export const builtinServices = (): Service[] => entries.map((e) => ({ id: e.id, label: e.label, url: "", from: "builtin", auth: e.auth, about: e.about, ...(e.home ? { home: e.home } : {}) }));
