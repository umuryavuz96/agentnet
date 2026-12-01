// What the owner is typing to each agent, kept while the page is open, so switching chats never loses a draft.
import { ref, type Ref } from "vue";

const drafts = new Map<string, Ref<string>>();
export function draftOf(agent: string): Ref<string> {
  let d = drafts.get(agent);
  if (!d) drafts.set(agent, (d = ref("")));
  return d;
}
