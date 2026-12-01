// The in-page shortcuts of part B (agentnet-mac Sources/App.swift:256-308). ⌃⌘S, ⌘K and Esc live in NextApp (part A).
import type { Page } from "../../router";
import { GROUPS } from "./nav";

/** ⌘1 to ⌘9: the first nine pages in sidebar order. */
export const NUMBERED: readonly Page[] = GROUPS.flatMap((g) => g.pages).slice(0, 9);

export type ShellKey = { kind: "page"; page: Page } | { kind: "inspector" };

type Key = Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "code">;

/** What a key press means. ⌘1-⌘9 and ⌘, belong to the Electron app only: a browser keeps them for its tabs. */
export function shellKey(e: Key, electron: boolean): ShellKey | null {
  if (!e.metaKey || e.ctrlKey || e.shiftKey) return null;
  if (e.altKey) return e.code === "KeyI" ? { kind: "inspector" } : null;
  if (!electron) return null;
  if (e.code === "Comma") return { kind: "page", page: "settings" };
  const n = /^Digit([1-9])$/.exec(e.code)?.[1];
  return n ? { kind: "page", page: NUMBERED[Number(n) - 1] } : null;
}
