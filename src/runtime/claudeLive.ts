// A typed command can finish directly or stop at a question. Only the owner can confirm it.
import { parseSwitch } from "./paneDialog";
import { press, screen, wait } from "./terminal";
import type { LiveQuestion } from "./types";

const POLL_MS = 250, EFFECT_WAIT_MS = 8000;
const plain = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
type Field = "model" | "effort";
const normalized = (s: string) => s.toLowerCase().replace(/^claude[ -]/, "").replace(/[ .]/g, "-");
function effects(text: string, key: Field, value: string) {
  const pattern = key === "model" ? /Set model to (.+)/gi : /Set effort level to (.+)/gi;
  return [...text.matchAll(pattern)].filter(m => {
    const name = normalized(m[1]!.trim().replace(/[.!]$/, "").split(/\s+\(/)[0]!);
    return name === normalized(value);
  }).length;
}
export function inEffect(text: string, key: Field, value: string, before: string): boolean {
  const now = plain(text);
  if (effects(now, key, value) > effects(plain(before), key, value)) return true;
  const footer = now.trimEnd().split("\n").slice(-6).join("\n");
  if (key === "effort") return /(\w+) · \/effort/.exec(footer)?.[1] === value;
  const lines = footer.split("\n");
  const rule = lines.findLastIndex(l => /^─{3,}\s*$/.test(l));
  const model = rule >= 0 ? lines[rule + 1]?.split("·")[0]?.trim() : undefined;
  return !!model && normalized(model) === normalized(value);
}

export async function look(t: string, key: Field, value: string, before: string): Promise<{ ok: true; asked?: LiveQuestion } | { ok: false; reason: string }> {
  const read = () => screen(t, { history: 2000 });
  async function check(afterTap: boolean) {
    for (let elapsed = 0; elapsed <= EFFECT_WAIT_MS; elapsed += POLL_MS) {
      const shown = read();
      if (shown === null) break;
      const dialog = parseSwitch(shown);
      if (dialog && !afterTap) {
        const asked: LiveQuestion = {
          dialog,
          confirmed: async () => (await check(true)).ok,
          cancel: () => parseSwitch(read() ?? "")?.hash === dialog.hash && press(t, ["Escape"]),
        };
        return { ok: true as const, asked };
      }
      if (!dialog && inEffect(shown, key, value, before)) return { ok: true as const };
      await wait(POLL_MS);
    }
    return { ok: false as const, reason: `The session did not show the requested ${key} change.` };
  }
  return check(false);
}
