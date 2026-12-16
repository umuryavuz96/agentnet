// Generic command-line helpers for an adapter that runs a node or bun program (one source: antigravity.ts imports them).
/** The program words: `agy`, or `node <script>` as the process table shows a node program. */
export const argvHead = (argv: string[]): number => {
  if (!/(^|\/)(node|bun)$/.test(argv[0] ?? "")) return 1;
  const i = argv.findIndex((x, k) => k > 0 && !x.startsWith("-")); // node options (--max-old-space-size=8192) come before the script
  return i > 0 ? i + 1 : 1;
};
/** Set `flag value` in a flag list: the value where the flag is, else put after the program words. An empty value changes nothing. */
export function setFlag(x: string[], flag: string, v?: string): string[] {
  if (!v) return x;
  const i = x.indexOf(flag);
  return i >= 0 ? x.map((y, k) => (k === i + 1 ? v : y)) : [...x.slice(0, argvHead(x)), flag, v, ...x.slice(argvHead(x))];
}

/** `Command.pickFlags` for a program that takes --model, --effort and --permission-mode, over its own `set` (setFlag). */
export const pickFlagsOf = (set: (x: string[], flag: string, v?: string) => string[]) => (argv: string[], p: { model?: string | null; effort?: string | null; mode?: string | null }): string[] =>
  set(set(set(argv, "--model", p.model ?? undefined), "--effort", p.effort ?? undefined), "--permission-mode", p.mode ?? undefined);

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** Set by the old terminal for itself: the new process gets its own. */
const OWN_ENV = /^(TMUX|TMUX_PANE|TERM|TERM_PROGRAM|TERM_PROGRAM_VERSION|SHLVL|PWD|OLDPWD|_)$/;
export function startScript(argv: string[], env: Record<string, string>): string {
  const vars = Object.entries(env).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && !OWN_ENV.test(k));
  return `rm -f -- "$0"\n${vars.map(([k, v]) => `export ${k}=${q(v)}\n`).join("")}exec ${argv.map(q).join(" ")}\n`;
}
