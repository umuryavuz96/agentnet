// What one chat hands to the rows deep inside it.
import type { ComputedRef, InjectionKey } from "vue";
import type { ReviewView } from "./view";

export interface ChatCtx {
  /** Where the agent's picture of that path is served. */
  picUrl: (path: string) => string;
  /** Open a file the agent touched in the focus view. */
  openFile: (path: string, at: MouseEvent) => void;
  /** Open a picture large; a modified click keeps its link. */
  openPicture: (at: MouseEvent, src: string, path: string) => void;
  /** Where each review draft of the chat stands, by its block id (view.ts reviewViews). */
  reviews: ComputedRef<Map<string, ReviewView>>;
}
export const chatCtx: InjectionKey<ChatCtx> = Symbol("chat");
