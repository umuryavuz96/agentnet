// What waits on the owner for one agent, for the map card's capsule: its permission prompt, else its oldest open question
// (an owner check). Agents have no AskUserQuestion (the plugin removes it).
import type { Check } from "./net";
import type { Permit } from "./next/chat/shelf";

export type CardAsk = { kind: "permit"; permit: Permit } | { kind: "question"; text: string };
export function cardAsk(agent: string, permit: Permit | undefined, checks: Readonly<Record<number, Check>>): CardAsk | null {
  if (permit) return { kind: "permit", permit };
  const k = Object.values(checks).filter((c) => c.agent === agent && c.state === "pending").sort((a, b) => a.id - b.id)[0];
  return k ? { kind: "question", text: k.question } : null;
}
