// What one chat hands to the rows deep inside it.
import type { ComputedRef, InjectionKey } from "vue";
import type { Asked } from "./view";

export interface ChatCtx {
  /** The chat's agent. */
  agent: string;
  /** Send a message the page built (the line comments of a file) as the owner. "" when it went out, else why not. */
  say: (body: string) => string;
  /** Where the agent's picture of that path is served. */
  picUrl: (path: string) => string;
  /** Open a file the agent touched in the focus view. */
  openFile: (path: string, at: MouseEvent) => void;
  /** Open a picture large; a modified click keeps its link. */
  openPicture: (at: MouseEvent, src: string, path: string) => void;
  /** The questions of the loaded chat, by id (view.ts askedQuestions). */
  asked: ComputedRef<Map<string, Asked>>;
  /** The question the open Questions panel is on; null while it is closed. */
  onQuestion: ComputedRef<string | null>;
  /** Open the Questions panel on a question. */
  openQuestion: (qid: string) => void;
}
export const chatCtx: InjectionKey<ChatCtx> = Symbol("chat");
