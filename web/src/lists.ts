// The lists the server owns (src/net/routing.ts MODELS and EFFORTS, src/net/hook-templates.ts EVENTS and MATCHER_EVENTS).
// A page never types them: it passes the payload it loaded to takeLists, and everything that needs a list reads it here.
// Empty until a payload carrying them has arrived, so a page never shows a list the server did not send.
import { reactive } from "vue";

export interface Lists { models: string[]; efforts: string[]; events: string[]; matcherEvents: string[] }
export const lists = reactive<Lists>({ models: [], efforts: [], events: [], matcherEvents: [] });
/** Keep the lists a server payload carries; a payload without them leaves what is there. */
export function takeLists(p: Partial<Lists> | null | undefined) {
  if (!p) return;
  for (const k of Object.keys(lists) as (keyof Lists)[]) { const v = p[k]; if (Array.isArray(v)) lists[k] = [...v]; }
}
