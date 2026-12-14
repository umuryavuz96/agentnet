// The calls of the bots section (docs/api.md "Built-in services"). Split from bots.ts so the helpers there test without a page.
import type { ConnectionView, ServiceView } from "../../../../src/net/connections/types";
import { api } from "../../ui/api";
import { freeName } from "./connections";

/** Set the whole list of linked agents (PATCH, owner only). */
export const setAgents = (name: string, agents: string[]) => api<{ connection: ConnectionView }>(`v1/panel/connections/${encodeURIComponent(name)}`, { method: "PATCH", body: { agents } });

/** Add a bot: make the connection, then keep the token. A refused token (422) removes the connection again, so no row stays; the
 *  error text is the API's own. The token goes in one request body and is kept by nothing here. */
export async function addBot(service: Pick<ServiceView, "id">, taken: readonly string[], chat: string, token: string): Promise<ConnectionView> {
  const name = freeName(service, taken), path = `v1/panel/connections/${name}`;
  await api(`v1/panel/connections`, { body: { name, service: service.id, rights: "all", chat } });
  try { return (await api<{ connection: ConnectionView }>(`${path}/key`, { body: { key: token } })).connection; }
  catch (e) { await api(path, { method: "DELETE" }).catch(() => {}); throw e; }
}
