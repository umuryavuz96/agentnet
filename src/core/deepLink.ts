// Links the desktop app opens (desktop/src/deep-links.js): agentnet://chat/<agent>, agentnet://work/<id>, agentnet://goal/G<n>.
import { NAME_RE } from "../net/agentName";

export function deepLink(kind: "chat" | "work" | "goal", id: string | number): string {
  const value = String(id).replace(/^[A-Za-z](?=\d+$)/, "");
  if (kind === "chat") {
    if (!NAME_RE.test(String(id))) throw new Error(`not an agent name: ${id}`);
    return `agentnet://chat/${id}`;
  }
  if (!/^\d{1,9}$/.test(value)) throw new Error(`not a ${kind} id: ${id}`);
  return `agentnet://${kind}/${kind === "goal" ? "G" : ""}${value}`;
}
