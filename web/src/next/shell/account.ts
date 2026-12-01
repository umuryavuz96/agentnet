// What the account header, the rail's account circle and a browser's account menu say about this server (agentnet-mac
// Sources/Shell/AccountPicker.swift pickerLine, AccountSwitch.swift AccountState). The desktop app's list of servers
// is servers.ts.
import { accountInitial } from "../../sidebar";

/** The state of the connection as the account line and its dot show it. */
export type Link = "up" | "connecting" | "down";
export interface AccountView { name: string; initial: string; line: string; link: Link }

/** The server's name: "This Mac" for a loopback address, else the host name. */
export const hostName = (hostname: string) =>
  !hostname || hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" ? "This Mac" : hostname;

/** The quiet line under the name: the plan (when the server says it), then the live agents or why there are none. */
export function accountView(host: string, plan: string | null, live: number, link: Link): AccountView {
  const word = link === "up" ? `${live} live` : link === "down" ? "Offline" : "Connecting";
  return { name: host, initial: accountInitial(host), line: [plan, word].filter(Boolean).join(" · "), link };
}
