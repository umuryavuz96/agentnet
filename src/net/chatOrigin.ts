// A prompt typed in the agentnet chat reaches the session through the plugin as the owner's own words, which look the same as
// words typed in the terminal. This one line says where it came from and how to show a picture or file there. The service puts
// it in front of the text in the /poll answer (routes.ts); the feed takes it off again (feed.ts), so the chat shows only what
// the owner typed. A terminal prompt never passes through here, so it never carries the line.
import { isMarked } from "../core/autoPrompts";

const OPEN = "<agentnet-chat>", CLOSE = "</agentnet-chat>";
const LINE = "Typed in the agentnet chat: your reply is read there. Pictures, files and tables render as in the chat kinds you were given at start (agentnet_chat_guide lists them).";
/** A message that came in through a connection's inbox (connections/inbound.ts): it names its own origin, and is not read in the chat. */
const VIA = /^<channel source="[^"]+"[^>]*>[\s\S]*<\/channel>$/;
const STRIP = new RegExp(`^${OPEN}[^]*?${CLOSE}\\n\\n`);

/** The text the session reads for a chat prompt. A text agentnet wrote itself goes as it is: nobody typed it. */
/** Did this text come in through a connection's inbox? Then nobody typed it in the chat. */
export const isInbox = (text: string) => VIA.test(text);
export const withChatOrigin = (text: string) => (isMarked(text) || VIA.test(text) ? text : `${OPEN}${LINE}${CLOSE}\n\n${text}`);
/** The owner's own words again, for a transcript line that starts with the origin line. */
export const withoutChatOrigin = (s: string) => s.replace(STRIP, "");
/** A text that is a slash command (`/compact keep the plan`): its name and words. A path (`/Users/me/a.md`) is none. The plugin runs it. */
export function slashOf(text: string): { name: string; args: string } | undefined {
  const m = /^\/([\w:-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  return m ? { name: m[1]!, args: m[2] ?? "" } : undefined;
}
