// Comments the owner writes on the lines of a previewed file (G869). They are kept per agent and file while the page
// lives, so closing the preview loses nothing; Send puts all of them in one message to the chat's agent.
import { reactive, ref } from "vue";

/** `quote`: the lines as they were when the comment was written. */
export interface LineComment { id: number; from: number; to: number; quote: string[]; text: string }
export interface Draft { from: number; to: number; text: string; /** the comment this edits */ id?: number; /** the box takes the caret */ focus: boolean }

const QUOTE_LINES = 6, QUOTE_CHARS = 200;
const kept = new Map<string, LineComment[]>();
export function commentsOf(agent: string, path: string): LineComment[] {
  const key = `${agent}\n${path}`;
  let list = kept.get(key);
  if (!list) kept.set(key, (list = reactive<LineComment[]>([])));
  return list;
}
export const where = (c: { from: number; to: number }) => (c.from === c.to ? `Line ${c.from}` : `Lines ${c.from}-${c.to}`);
export const counted = (n: number) => `${n} comment${n === 1 ? "" : "s"}`;

export function commentMessage(path: string, list: LineComment[]): string {
  const one = (c: LineComment) => {
    const cut = c.quote.slice(0, QUOTE_LINES).map((l) => (l.length > QUOTE_CHARS ? `${l.slice(0, QUOTE_CHARS)}…` : l));
    if (c.quote.length > QUOTE_LINES) cut.push(`… ${c.quote.length - QUOTE_LINES} more lines`);
    // a code fence, longer than any in the quote: the chat draws markdown, and a quoted `* x` line is not a list
    const fence = "`".repeat(Math.max(3, ...(cut.join("\n").match(/`+/g) ?? []).map((t) => t.length + 1)));
    return [`${where(c)}:`, fence, ...cut, fence, c.text].join("\n");
  };
  const sorted = [...list].sort((a, b) => a.from - b.from || a.to - b.to || a.id - b.id);
  return [`Comments on \`${path}\` (${list.length}):`, ...sorted.map(one)].join("\n\n");
}
/** One message with every comment. `say` answers "" when it took the message: only then the comments clear. */
export function sendComments(path: string, list: LineComment[], say: (body: string) => string): string {
  if (!list.length) return "";
  const why = say(commentMessage(path, list));
  if (!why) list.splice(0);
  return why;
}

let ids = 0;
/** One preview's comments: the box that is open, and what Send did. */
export function useLineComments(agent: string, path: () => string, rows: () => string[]) {
  const list = () => commentsOf(agent, path());
  const draft = ref<Draft | null>(null), sent = ref(0), error = ref("");
  /** True when a box with words in it is open: it stays, so a click elsewhere loses nothing. */
  const busy = () => !!draft.value?.text.trim();
  function open(a: number, b = a, focus = true) {
    if (busy()) return;
    draft.value = { from: Math.min(a, b), to: Math.max(a, b), text: "", focus };
    sent.value = 0; error.value = "";
  }
  function edit(c: LineComment) { draft.value = { from: c.from, to: c.to, text: c.text, id: c.id, focus: true }; error.value = ""; }
  function save() {
    const d = draft.value, text = d?.text.trim();
    if (!d || !text) return;
    const old = list().find((c) => c.id === d.id);
    if (old) old.text = text;
    else list().push({ id: ++ids, from: d.from, to: d.to, quote: rows().slice(d.from - 1, d.to), text });
    draft.value = null;
  }
  function remove(c: LineComment) {
    const i = list().indexOf(c);
    if (i >= 0) list().splice(i, 1);
    if (draft.value?.id === c.id) draft.value = null;
    error.value = "";
  }
  function send(say: (body: string) => string) {
    save(); // words still in an open box go with the rest
    const n = list().length;
    error.value = sendComments(path(), list(), say);
    if (!error.value) sent.value = n;
  }
  return { list, draft, sent, error, open, edit, save, remove, send };
}
