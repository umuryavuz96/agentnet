// The built-in chat source: decisions and questions the model reads from a work's chats. No provider, no anchors.
import type { Source } from "./types";

export const chatSource: Source = {
  id: "chat",
  anchors: [],
  kinds: [
    { id: "decision", label: "Decisions", order: 10, meaning: "something the owner settled or agreed to: a choice that the work now follows", schema: { type: "object" } },
    { id: "question", label: "Questions", order: 20, states: ["open", "answered", "closed"], open: ["open"], stale: "closed", askedBy: "agent",
      meaning: "a question the agent asks the owner that the work needs answered, never a question the owner asks; state answered (with replaces) when a later message answers an open one", schema: { type: "object" } },
  ],
};
