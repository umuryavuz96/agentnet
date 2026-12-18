// A Claude Code dialog in a tmux pane: how a choice is pressed (launch.ts and permits share it), and how a permission
// dialog is read. A pane holds any text the session prints, so a permission dialog counts only as the whole bottom of the
// screen: a rule, its title, the question, numbered choices with one cursor, and a footer with "Esc to cancel" as the
// last line (only the session's name rule may follow it). A tall dialog starts in the scrollback: capture it too.

export interface Keys { keys: (keys: string[]) => void; pause: () => void }
/** Move the cursor from choice `from` to `to`, check on screen that it sits there (`cursor` = where it is on the same
 *  dialog, null on any other screen), then Enter. False: Enter was not pressed. */
export function chooseOption(from: number, to: number, cursor: () => number | null, d: Keys): boolean {
  if (to !== from) { d.keys(Array(Math.abs(to - from)).fill(to > from ? "Down" : "Up")); d.pause(); }
  if (cursor() !== to) return false;
  d.keys(["Enter"]);
  return true;
}

export interface PaneAsk {
  /** The dialog's first line: "Bash command", "Tool use", "Create file" … */
  title: string;
  /** What it shows between the title and the question: the call, and why it asks. */
  detail: string;
  question: string;
  options: { label: string; selected: boolean }[];
  /** The same for the same dialog wherever the cursor is. */
  hash: string;
}
const RULE = /^─{10,}\s*$/;
/** The rule with the session's name that a named session (`claude -n`) draws under its dialog. */
const NAME_RULE = /^─{10,} .+ ─+$/;
const OPTION = /^\s*(❯)?\s*(\d+)\.\s+(\S.*?)\s*$/;
const QUESTION = /^\s*(Do you want to |Would you like to proceed\?)/i;
/** A tall dialog's own scroll hint, drawn between its choices and the footer. */
const MORE = /^\s*[↑↓] \d+ more lines?$/;
/** The key hints under a dialog, parts joined by " · " in any order and set ("Tab to amend · … · Esc to cancel"). */
/** Claude Code draws the hint as "Esc to cancel" in one version and "esc to cancel" in another (AGENT-1268): match it without case. */
const footer = (line: string) => line.trim().split(" · ").some((p) => p.toLowerCase() === "esc to cancel");
/** The title of a question Claude Code asks after a command of the owner's (/model, /effort). It has no rule above and no "Do you want to" line: the title is the question. */
const SWITCH = /^\s*(Switch model\?|Change effort level\?)\s*$/;
/** Seen live ("Switch model?", 1. Yes, switch to <Model>, 2. No, go back, "enter to confirm · esc to cancel"). The options are read as in a permission dialog. */
export function parseSwitch(text: string): PaneAsk | null {
  const lines = text.split("\n").map((l) => l.trimEnd());
  while (lines.length && !lines.at(-1)) lines.pop();
  if (!footer(lines.at(-1) ?? "")) return null;
  const at = lines.findLastIndex((l) => SWITCH.test(l));
  if (at < 0 || lines.slice(at + 1).some(l => RULE.test(l) || QUESTION.test(l))) return null;
  const first = lines.findIndex((l, i) => i > at && OPTION.test(l));
  if (first < 0) return null;
  const options: PaneAsk["options"] = [];
  let i = first;
  for (; i < lines.length - 1 && lines[i]; i++) { const m = OPTION.exec(lines[i]!); if (!m || Number(m[2]) !== options.length + 1) return null; options.push({ label: m[3]!, selected: !!m[1] }); }
  if (lines.slice(i, -1).some(Boolean) || options.length < 2 || options.filter((o) => o.selected).length !== 1) return null;
  const detail = lines.slice(at + 1, first).map((l) => l.trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim(), title = lines[at]!.trim();
  return { title, detail, question: title, options, hash: Bun.hash(JSON.stringify([title, detail, title, options.map((o) => o.label)])).toString(36) };
}
export const parsePermission = (text: string): PaneAsk | null => parseSwitch(text) ?? parseMain(text) ?? parseChoice(text);

/** The key hints under a choice dialog: "enter to select · esc to exit" (or "confirm" / "cancel"), parts in any order. */
const choiceFooter = (line: string) => { const p = line.trim().split(" · ").map((x) => x.toLowerCase()); return p.some((x) => /^enter to (select|confirm)$/.test(x)) && p.some((x) => /^esc to (exit|cancel)$/.test(x)); };
/** A choice row: an indent, a cursor mark on one row, then the label. The labels of all rows start in one column. */
const CHOICE = /^( *)(?:(❯) +)?(\S.*)$/;
/** Claude Code draws a text wrapped at the width of the screen: a line that starts like the one above it, joins it. A line
 *  with a deeper indent or a bullet stays its own line. `base` is the indent of the body. */
function reflow(lines: string[]): string {
  const base = Math.min(...lines.filter(Boolean).map((l) => l.length - l.trimStart().length), 99);
  const out: string[] = [];
  let joined = false;
  for (const l of lines) {
    const plain = !!l && l.length - l.trimStart().length === base && !l.trimStart().startsWith("·");
    if (plain && joined) out[out.length - 1] += ` ${l.trim()}`;
    else out.push(l ? l.slice(Math.min(base, l.length - l.trimStart().length)) : "");
    joined = plain;
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
/** A question with unnumbered choices, as Claude Code asks it before a session connects ("Managed settings require approval"):
 *  a rule, its title, the text, rows with one cursor, and "enter to select · esc to exit" as the last line. Like a permission
 *  dialog it counts only as the whole bottom of the screen. A row as wide as the screen may have wrapped, so none is read then. */
export function parseChoice(text: string): PaneAsk | null {
  const lines = text.split("\n").map((l) => l.trimEnd());
  const trim = () => { while (lines.length && !lines.at(-1)) lines.pop(); };
  trim();
  if (NAME_RULE.test(lines.at(-1) ?? "")) { lines.pop(); trim(); }
  if (!choiceFooter(lines.at(-1) ?? "")) return null;
  const foot = lines.length - 1;
  let last = foot - 1;
  while (last >= 0 && !lines[last]) last--;
  let first = last;
  while (first > 0 && lines[first - 1]) first--;
  const rule = lines.findLastIndex((l, j) => j < first && RULE.test(l));
  if (last < 0 || rule < 0 || last - first < 1) return null;
  const rows = lines.slice(first, last + 1).map((l) => CHOICE.exec(l));
  if (rows.some((m) => !m)) return null;
  const at = rows.map((m) => m![0].length - m![3]!.length);
  const options = rows.map((m) => ({ label: m![3]!.trim(), selected: !!m![2] }));
  if (new Set(at).size !== 1 || options.filter((o) => o.selected).length !== 1) return null;
  if (options.some((o) => /^(\d+[.)]|❯)\s/.test(o.label)) || lines.slice(first, last + 1).some((l) => l.length >= lines[rule]!.length - 1)) return null;
  const above = lines.slice(rule + 1, first), title = above.findIndex(Boolean);
  if (title < 0 || above.some((l) => RULE.test(l))) return null;
  const name = above[title]!.trim(), detail = reflow(above.slice(title + 1));
  return { title: name, detail, question: name, options, hash: Bun.hash(JSON.stringify([name, detail, name, options.map((o) => o.label)])).toString(36) };
}
function parseMain(text: string): PaneAsk | null {
  const lines = text.split("\n").map((l) => l.trimEnd()).filter((l) => !MORE.test(l));
  const trim = () => { while (lines.length && !lines.at(-1)) lines.pop(); };
  trim();
  if (NAME_RULE.test(lines.at(-1) ?? "")) { lines.pop(); trim(); }
  if (!footer(lines.at(-1) ?? "")) return null;
  const asked = lines.findLastIndex((l) => QUESTION.test(l));
  // the nearest rule with text under it: the plan dialog draws one more rule right above its question
  const rule = lines.findLastIndex((l, j) => j < asked && RULE.test(l) && lines.slice(j + 1, asked).some((x) => x && !RULE.test(x)));
  if (rule < 0) return null;
  const question: string[] = [], options: PaneAsk["options"] = [];
  let i = asked;
  for (; i < lines.length - 1 && !OPTION.test(lines[i]!); i++) if (lines[i]) question.push(lines[i]!.trim());
  for (; i < lines.length - 1 && lines[i]; i++) {
    const m = OPTION.exec(lines[i]!);
    if (m) { if (Number(m[2]) !== options.length + 1) return null; options.push({ label: m[3]!, selected: !!m[1] }); }
    else { // a long label wraps between words, or inside a word too long for any line (a path): its full line ends mid-word
      const above = lines[i - 1]!, next = lines[i]!.trim(), width = lines[rule]!.length;
      const cut = above.length >= width - 1 && `${above.split(" ").at(-1)}${next.split(" ")[0]}`.length > width - lines[i]!.indexOf(next);
      options.at(-1)!.label += `${cut ? "" : " "}${next}`;
    }
  }
  if (lines.slice(i, -1).some(Boolean) || options.length < 2 || options.filter((o) => o.selected).length !== 1) return null;
  const body = lines.slice(rule + 1, asked).filter((l) => !/^[╌─]+\s*$/.test(l));
  const title = body.findIndex(Boolean);
  if (title < 0) return null;
  const detail = body.slice(title + 1).map((l) => l.replace(/^ (│ )?/, "")).join("\n")
    .replace(/^Tip: auto mode [\s\S]*?\bbelow$/m, "") // it points at the mode switch, which the chat does not offer
    .replace(/\n{3,}/g, "\n\n").trim();
  const q = question.join(" "), name = body[title]!.trim().replace(/\s{2,}ctrl\+x r to report unwanted prompt$/, "");
  return { title: name, detail, question: q, options, hash: Bun.hash(JSON.stringify([name, detail, q, options.map((o) => o.label)])).toString(36) };
}

/** The question Claude Code asks at each start with a development channel, its cursor on "I am using this for local development". */
export const developmentAsk = (text: string): boolean => /WARNING: Loading development channels/.test(text) && /❯\s*1\. I am using this for local development/.test(text);

/** A prompt still waits at the bottom of the screen, read or not. */
export const promptUp = (text: string) => text.split("\n").filter((l) => l.trim()).slice(-3).some((l) => footer(l) || choiceFooter(l));

/** A prompt waits as the last line of the screen (only the session's name rule may follow it). Stricter than promptUp: text a session printed, with a footer in it, is not one. */
export function promptLast(text: string): boolean {
  const lines = text.split("\n").map((l) => l.trimEnd());
  const trim = () => { while (lines.length && !lines.at(-1)) lines.pop(); };
  trim();
  if (NAME_RULE.test(lines.at(-1) ?? "")) { lines.pop(); trim(); }
  const last = lines.at(-1) ?? "";
  return footer(last) || choiceFooter(last);
}

/** Choices that switch the permission mode. The chat never offers one (as with the hook's own prompts, permits.ts). */
export const switchesMode = (label: string) => /auto mode|accept edits|allow all edits|bypass permissions|shift\+tab/i.test(label);

/** Press choice `n` (from 0) of the dialog `hash` names, if the pane still shows it. "" = pressed; else why not. */
export function pressPermission(hash: string, n: number, d: Keys & { capture: () => string }): string {
  const first = parsePermission(d.capture());
  if (!first) return "The terminal shows no permission dialog. Nothing was pressed.";
  const option = first.options[n];
  if (first.hash !== hash || !option || switchesMode(option.label)) return "The terminal screen changed. Nothing was pressed.";
  if (SWITCH.test(first.title) && n === 1) {
    d.keys(["Escape"]);
    d.pause();
    return parsePermission(d.capture())?.hash === hash ? "Escape was pressed, but the same dialog is still on screen." : "";
  }
  const cursor = () => { const now = parsePermission(d.capture()); return now?.hash === hash ? now.options.findIndex((o) => o.selected) : null; };
  if (!chooseOption(first.options.findIndex((o) => o.selected), n, cursor, d)) return "The cursor did not move to that choice. Nothing was confirmed.";
  d.pause();
  return parsePermission(d.capture())?.hash === hash ? "Enter was pressed, but the same dialog is still on screen." : "";
}
