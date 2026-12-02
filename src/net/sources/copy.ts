// The copy-key source: a changed UI text ("Sign in" becomes "Log in", with its copy key when the chat names one) is a line the
// extractor reads from the chat. No provider entry exists yet for a copy service, so there is no resolve; it is added here
// when one is registered.
import type { Source } from "./types";

export const copySource: Source = {
  id: "copy",
  anchors: [],
  kinds: [{
    id: "copy-change", label: "Copy changes", order: 30,
    meaning: "a UI text that changes: the old text, the new text, and the copy key when the chat names one (like login.button.title)",
    schema: { type: "object", required: ["to"], properties: { key: { type: "string" }, from: { type: "string" }, to: { type: "string" } } },
  }],
};
