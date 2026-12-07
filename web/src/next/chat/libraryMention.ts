// The "$" mention in the composer (design board LibraryMention): "$" at the start of a word opens the library picker; the
// letters after it are the search. "$5" and "$ " stay plain text (money), so a digit or a space after "$" opens nothing.
import { chatText, type Item } from "../pagekit/library";

export interface Trigger { start: number; end: number; query: string }

/** The "$word" that ends at the caret, or null. */
export function triggerAt(text: string, caret: number): Trigger | null {
  const before = text.slice(0, caret);
  const m = /(^|\s)\$([A-Za-z][\w-]*)?$/.exec(before);
  if (!m) return null;
  const query = m[2] ?? "";
  return { start: caret - query.length - 1, end: caret, query };
}

/** The text with the "$word" replaced by the picked item, and where the caret goes: after a skill's "$name ", on the first open blank of a prompt. */
export function insertItem(text: string, t: Trigger, item: Item): { text: string; from: number; to: number } {
  const ins = item.prompt ? chatText(item) : chatText(item) + " ";
  const next = text.slice(0, t.start) + ins + text.slice(t.end);
  const blank = item.prompt ? /\{[A-Za-z][\w-]*\}/.exec(ins) : null;
  if (blank) return { text: next, from: t.start + blank.index, to: t.start + blank.index + blank[0].length };
  const at = t.start + ins.length;
  return { text: next, from: at, to: at };
}

/** The next open blank "{name}" after the caret (or from the top), for Tab. */
export function nextBlank(text: string, caret: number): { from: number; to: number } | null {
  const re = /\{[A-Za-z][\w-]*\}/g;
  let first: RegExpExecArray | null = null;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    first ??= m;
    if (m.index >= caret) return { from: m.index, to: m.index + m[0].length };
  }
  return first ? { from: first.index, to: first.index + first[0].length } : null;
}
