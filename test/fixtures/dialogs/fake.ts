// A pane that behaves like a permission dialog: Up and Down move the cursor, Enter closes the dialog.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const screen = (name: string) => readFileSync(join(import.meta.dir, `${name}.txt`), "utf8");

const OPTION = /^ (❯| ) (\d+)\. (.*)$/;
/** `stuck`: arrows do nothing. `deaf`: Enter does nothing. `next`: the screen that replaces the dialog on the first arrow. */
export function fakePane(first: string, how: { stuck?: boolean; deaf?: boolean; next?: string } = {}) {
  const p = {
    text: first,
    sent: [] as string[][],
    entered: null as string | null,
    capture: () => p.text,
    pause: () => {},
    keys: (keys: string[]) => {
      p.sent.push(keys);
      for (const k of keys) {
        const lines = p.text.split("\n");
        const options = lines.flatMap((l, i) => (OPTION.test(l) ? [i] : []));
        const at = options.findIndex((i) => OPTION.exec(lines[i]!)![1] === "❯");
        if (at < 0) return;
        if (k === "Enter") {
          if (how.deaf) continue;
          p.entered = OPTION.exec(lines[options[at]!]!)![3]!;
          p.text = screen("idle-after");
        } else if (how.next) p.text = how.next;
        else if (!how.stuck) {
          const to = Math.max(0, Math.min(options.length - 1, at + (k === "Down" ? 1 : -1)));
          lines[options[at]!] = lines[options[at]!]!.replace(" ❯ ", "   ");
          lines[options[to]!] = lines[options[to]!]!.replace(/^ {3}/, " ❯ ");
          p.text = lines.join("\n");
        }
      }
    },
  };
  return p;
}

/** The same for a dialog with unnumbered rows (start-managed-settings.txt): the rows are the lines above the footer's blank line. */
export function fakeChoicePane(first: string, how: { stuck?: boolean; deaf?: boolean } = {}) {
  const rows = (lines: string[]) => { const foot = lines.findLastIndex((l) => /^ enter to select/.test(l)); const out: number[] = []; for (let i = foot - 2; i >= 0 && lines[i]; i--) out.unshift(i); return out; };
  const p = {
    text: first,
    sent: [] as string[][],
    entered: null as string | null,
    capture: () => p.text,
    pause: () => {},
    keys: (keys: string[]) => {
      p.sent.push(keys);
      for (const k of keys) {
        const lines = p.text.split("\n"), at = rows(lines), now = at.findIndex((i) => lines[i]!.startsWith(" ❯ "));
        if (now < 0) return;
        if (k === "Enter") { if (how.deaf) continue; p.entered = lines[at[now]!]!.slice(3); p.text = screen("idle-after"); }
        else if (!how.stuck) {
          const to = Math.max(0, Math.min(at.length - 1, now + (k === "Down" ? 1 : -1)));
          lines[at[now]!] = `   ${lines[at[now]!]!.slice(3)}`;
          lines[at[to]!] = ` ❯ ${lines[at[to]!]!.slice(3)}`;
          p.text = lines.join("\n");
        }
      }
    },
  };
  return p;
}
