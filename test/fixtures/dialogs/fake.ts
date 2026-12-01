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
