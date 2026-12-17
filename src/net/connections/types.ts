// Connections: the owner signs in once per service, agents use it. The types that the store, the sign-in (oauth.ts), the agents'
// address (gateway.ts) and the page share. Nothing here that leaves the server holds a secret, except `Secret`, which only oauth.ts reads.
import type { BrowserEntry } from "../browser/types";
import type { KeyUse, ServiceAuth } from "../catalog/types";

/** `new`: added, never signed in. `ready`: signed in. `needs-sign-in`: the service refused the sign-in, only the owner can repair it.
 *  `error`: the service answers wrongly; `reason` says what. A network fault changes no state.
 *  `ready` can carry a `reason` too: the sign-in cannot be refreshed, and it says when it ends. */
export type ConnectionState = "new" | "ready" | "needs-sign-in" | "error";
/** What the owner asks the service for at the sign-in. */
export type Rights = "read" | "all";
/** `readOnly`: the service marks the tool with `readOnlyHint: true`. No mark is false. */
export interface Tool { name: string; readOnly: boolean }

/** How agentnet starts the program behind a loopback address (local.ts): an absolute command, its arguments, extra env. */
export interface LocalStart { command: string; args: string[]; env: Record<string, string> }

/** A service with a browser sign-in: an entry of library/servers.json with a web address and no `keys`. */
export interface Service {
  id: string;
  /** what the page shows: `label` of the entry, else the id */
  label: string;
  url: string;
  /** the OAuth scopes to ask for per right, when the entry names them */
  scopes?: Partial<Record<Rights, string[]>>;
  /** where the owner makes a client ID, for a service that gives none */
  clientHelp?: string;
  /** the agents' browser: the sign-in window's first page, the check page, the sites (src/net/browser/types.ts BrowserEntry) */
  browser?: BrowserEntry;
  /** how it signs in; an own entry signs in with oauth. `none`: connected at once. `key`: the owner pastes an API key (POST .../key) */
  auth?: ServiceAuth;
  /** for `key`: where the owner makes it and how it is sent */
  key?: KeyUse;
  /** `own`: library/servers.json; `catalog`: the public catalog, or the copy of a connection (docs/api.md "Public catalog") */
  from: "own" | "catalog" | "builtin";
  /** the card of the public catalog */
  about?: string; category?: string; maker?: string; logo?: boolean; icon?: string; color?: string;
  /** the service's own page, from the public list; never made up */
  home?: string;
  /** an own entry that the list has under another id, or that names a card of the list (`card` in servers.json): that id, for its logo */
  card?: string;
  /** an own entry that reads its key from the owner's env file: the variable's name, and (in the page's list) whether the file sets it */
  keyFrom?: { name: string; found?: boolean };
  /** an own entry of auth `key` or `none` with a loopback address: the program that agentnet starts and keeps up (local.ts) */
  start?: LocalStart;
  /** an own entry without a label of its own (store.ts only; the list's label is used) */
  unnamed?: boolean;
}
/** What a connection to a service of the public catalog keeps of it. The sign-in, the tokens and the calls use this copy, so a later
 *  change in the catalog never moves the connection. */
export interface ServiceCopy { label: string; url: string; auth: ServiceAuth; scopes?: Service["scopes"]; clientHelp?: string; key?: KeyUse }

/** A service as the page lists it: a `Service`, or an entry with only a `browser` field and no API (`url` null). */
export interface ServiceView extends Omit<Service, "url"> { url: string | null }

/** connection.json */
export interface Connection {
  name: string; service: string; rights: Rights; state: ConnectionState;
  /** why the state is `needs-sign-in` or `error`, one line for the owner */
  reason: string | null;
  /** read after the sign-in; empty before */
  tools: Tool[];
  /** epoch ms */
  added: number;
  /** the service listed its tools without the key too, so the key is not checked yet: the first call that works clears it, a refused
   *  one makes the state `needs-sign-in`. Absent when the key is checked. */
  unproven?: true;
  /** the service as it was in the public catalog when the owner connected; absent for an own service, which is read as it is now */
  copy?: ServiceCopy;
  /** a built-in service (builtin/index.ts): what the service called the account when the key was checked, e.g. `@username` */
  label?: string;
  /** a built-in service: where a message goes when the caller names no place (a chat id) */
  chat?: string;
  /** a built-in service: the names of the agents that may use it. An own or catalog service is granted in setups instead. */
  agents?: string[];
  /** a built-in service that can receive (inbound.ts): the agent that gets what people send to the account from `chat` or one of `chats`. Absent: nobody reads it. */
  inbox?: string;
  /** a built-in service that can receive: more places whose messages are handed over, besides `chat` */
  chats?: string[];
}
/** A started sign-in that has not ended: the service's page, where it returns, and until when (epoch ms) it is valid. */
export interface SignInRunning { url: string; returnTo: string; refused?: string; until: number }
/** How a sign-in ended. `reason`: why it failed, our own text. */
export interface SignInEnd { ok: boolean; reason: string | null }
/** A connection as the API answers it. `usedBy`: the agent types whose setup names it, with their live agents. `signIn`: how its last
 *  sign-in ended; null while none ended since the last start. The page reads it here, because a hidden tab gets no frame. */
export interface ConnectionView extends Connection { /** the local program of the service: "running", "starting", "stopped" or "failed: <reason>"; absent when the service has none */ program?: string; usedBy: { type: string; agents: number; /** a built-in connection: the linked agent's name */ agent?: string }[]; signIn: SignInEnd | null; /** the started sign-in, while valid */ running: SignInRunning | null }

/** `returnTo`: the return address the owner made it for (returnTo.ts); absent on a client made before, which was made for loopback. */
export interface Client { id: string; secret?: string; returnTo?: string }
/** secret.json. Only oauth.ts reads it, and it may add fields. */
export interface Secret { client?: Client; /** the owner's API key of a service with auth `key` */ apiKey?: string; tokens?: { access: string; refresh?: string; /** epoch ms */ expires?: number } }

/** Answer of a started sign-in: the service's page to open, or a request for the owner's client ID (send it with the next start).
 *  `returnTo`: where the service sends the browser back; for a client the owner makes, the address to give the service.
 *  `refused`: agentnet's own https origin that the service did not take, so the sign-in returns to loopback. */
export type SignInStart = { url: string; returnTo: string; refused?: string } | { needsClient: true; returnTo: string };

/** Frame `connection` of the panel stream, while the page has the topic `connections` on. Sent on every change and at the end of every
 *  sign-in; `state` is null when the connection is removed. The page then reads the list again. */
export interface ConnectionEvent { name: string; state: ConnectionState | null }

/** What an agent may use: the marked read-only tools, every tool, or only the named ones. */
export type Grant = "read" | "all" | string[];
/** Who may use what. The service answers from the setups (grants.ts); `noGrants` lets nobody. */
export interface Grants {
  /** null: this agent may not use the connection. `agentId` is the id of its row (`name#gen`). */
  of(agentId: string, connection: string): Grant | null;
  usedBy(connection: string): ConnectionView["usedBy"];
}
export const noGrants: Grants = { of: () => null, usedBy: () => [] };

/** An error that the owner may read. Its text never holds a secret. 502: the service did not answer as it should. */
export class ConnectionError extends Error { constructor(msg: string, readonly status: 404 | 409 | 422 | 501 | 502) { super(msg); } }
