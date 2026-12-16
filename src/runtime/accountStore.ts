// Where the default provider's account tokens live (AGENT-1311). One store; every reader and writer goes through it.
// macOS: the login keychain, one generic-password item per account (service KEYCHAIN_SERVICE, account = the id), via /usr/bin/security.
//   The token goes in on stdin (`security -i` reads the add command from a pipe), so it is never in argv or the process list.
//   It comes out with `find-generic-password -w` on stdout. A non-secret marker file accounts/<id>/keychain says the item is there
//   (has, list and savedAt read it, so the hot paths never call security). An update deletes the item first: `-U` with `-T` asks the
//   owner for the keychain password to change its access list; a new item made by security, with -T /usr/bin/security, reads back without a prompt.
// Elsewhere (Linux, no security, tests, a home that is not the default one): the file accounts/<id>/oauth-token (0600, folder 0700), as before.
// The backend is picked in one place (pickStore) and replaced in tests (setAccountStore). A token is never in a log, an error text or argv.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ROOT } from "../core/config";
import { accountDir } from "../core/layout";
import { CLAUDE_KIND } from "./claude";

export const KEYCHAIN_SERVICE = "agentnet-claude-account";
export const SECURITY = "/usr/bin/security";
const ID = /^[a-z0-9-]{1,32}$/;
const TOKEN_FILE = "oauth-token", MARKER = "keychain";
const sq = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

export interface AccountStore {
  readonly where: "keychain" | "file" | "memory";
  has(id: string): boolean;
  /** The token, or null when there is none. */
  read(id: string): string | null;
  /** Store (or replace) the token. Throws an error that names no token when it cannot. */
  write(id: string, token: string): void;
  remove(id: string): void;
  /** The ids that have a token, sorted. */
  list(): string[];
  /** When the token was stored (ms), or null. */
  savedAt(id: string): number | null;
  /** A shell command that prints the token (the boot script runs it inside "$(...)"): it holds no token itself. */
  readCommand(id: string): string;
}

const dirOf = (id: string, root: string) => accountDir(CLAUDE_KIND, id, root);
const check = (id: string) => { if (!ID.test(id)) throw new Error("bad account id"); return id; };
const mtime = (f: string): number | null => { try { return Math.round(statSync(f).mtimeMs); } catch { return null; } };
const folder = (d: string) => { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); };
const ids = (root: string, has: (id: string) => boolean): string[] => { try { return readdirSync(join(root, "accounts")).filter((n) => ID.test(n) && has(n)).sort(); } catch { return []; } };

/** accounts/<id>/oauth-token, 0600 in a 0700 folder: the store of Linux and of every home that is not the live one. */
export function fileStore(root: string = ROOT): AccountStore {
  const file = (id: string) => join(dirOf(check(id), root), TOKEN_FILE);
  const s: AccountStore = {
    where: "file",
    has: (id) => ID.test(id) && existsSync(file(id)),
    read: (id) => { if (!ID.test(id)) return null; try { return readFileSync(file(id), "utf8").trim() || null; } catch { return null; } },
    write: (id, token) => {
      const d = dirOf(check(id), root); folder(join(root, "accounts")); folder(d);
      const tmp = join(d, `.${TOKEN_FILE}.tmp`);
      writeFileSync(tmp, token + "\n", { mode: 0o600 }); chmodSync(tmp, 0o600); renameSync(tmp, file(id));
    },
    remove: (id) => { if (ID.test(id)) rmSync(file(id), { force: true }); },
    list: () => ids(root, (n) => s.has(n)),
    savedAt: (id) => (ID.test(id) ? mtime(file(id)) : null),
    readCommand: (id) => `cat ${sq(file(id))}`,
  };
  return s;
}

/** What the keychain store runs: argv (never a token) and stdin. Tests pass a fake; nothing in a test runs the real tool. */
export type Run = (argv: string[], stdin?: string) => { code: number; stdout: string };
const realRun: Run = (argv, stdin) => {
  const p = Bun.spawnSync(argv, { stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin), stdout: "pipe", stderr: "ignore" });
  return { code: p.exitCode ?? 1, stdout: p.stdout ? new TextDecoder().decode(p.stdout) : "" };
};

/** The login keychain (or `keychain`, a file path) through /usr/bin/security. `root` holds the marker files. */
export function keychainStore(o: { root?: string; run?: Run; keychain?: string; service?: string } = {}): AccountStore {
  const root = o.root ?? ROOT, run = o.run ?? realRun, svc = o.service ?? KEYCHAIN_SERVICE, kc = o.keychain ? [o.keychain] : [];
  const marker = (id: string) => join(dirOf(check(id), root), MARKER);
  const del = (id: string) => run([SECURITY, "delete-generic-password", "-s", svc, "-a", id, ...kc]);
  const s: AccountStore = {
    where: "keychain",
    has: (id) => ID.test(id) && existsSync(marker(id)),
    read: (id) => {
      if (!ID.test(id)) return null;
      const r = run([SECURITY, "find-generic-password", "-s", svc, "-a", id, "-w", ...kc]);
      return r.code === 0 ? r.stdout.trim() || null : null;
    },
    write: (id, token) => {
      check(id);
      if (!/^[\x21-\x7e]+$/.test(token) || /["'\\]/.test(token)) throw new Error("token has characters the keychain store does not take"); // one word in security -i's command line
      del(id); // no -U: an update of the access list asks the owner for the keychain password
      const r = run([SECURITY, "-i"], `add-generic-password -s ${svc} -a ${id} -T ${SECURITY} -w ${token} ${kc.map((k) => `"${k}"`).join(" ")}\n`);
      if (r.code !== 0 || s.read(id) !== token) throw new Error("could not store the token in the keychain");
      const d = dirOf(id, root); folder(join(root, "accounts")); folder(d);
      writeFileSync(marker(id), `${svc}\n`, { mode: 0o600 });
    },
    remove: (id) => { if (!ID.test(id)) return; del(id); rmSync(marker(id), { force: true }); },
    list: () => ids(root, (n) => s.has(n)),
    savedAt: (id) => (ID.test(id) ? mtime(marker(id)) : null),
    readCommand: (id) => `${SECURITY} find-generic-password -s ${svc} -a ${check(id)} -w${kc.map((k) => ` ${sq(k)}`).join("")}`,
  };
  return s;
}

/** A store in memory: for tests. */
export function memoryStore(): AccountStore & { items: Map<string, { token: string; at: number }> } {
  const items = new Map<string, { token: string; at: number }>();
  return {
    where: "memory", items,
    has: (id) => items.has(id),
    read: (id) => items.get(id)?.token ?? null,
    write: (id, token) => { items.set(check(id), { token, at: Date.now() }); },
    remove: (id) => { items.delete(id); },
    list: () => [...items.keys()].sort(),
    savedAt: (id) => items.get(id)?.at ?? null,
    readCommand: (id) => `printf '%s' "$FAKE_TOKEN_${check(id).replaceAll("-", "_")}"`,
  };
}

/** The one place that picks the backend: the keychain on macOS for the live home, else the file. AGENTNET_ACCOUNT_STORE=file|keychain overrides it.
 *  A test run (NODE_ENV test, AGENTNET_MOCK_KEYCHAIN=1 from test/preload.ts) and any other home (a scratch service) never reach the keychain. */
export function pickStore(env: Record<string, string | undefined> = process.env, platform: string = process.platform, root: string = ROOT): AccountStore {
  const mac = platform === "darwin" && existsSync(SECURITY), want = env.AGENTNET_ACCOUNT_STORE;
  if (want === "file" || !mac) return fileStore(root);
  if (want === "keychain") return keychainStore({ root });
  const live = root === join(homedir(), ".local", "share", "agentnet");
  return live && env.NODE_ENV !== "test" && env.AGENTNET_MOCK_KEYCHAIN !== "1" ? keychainStore({ root }) : fileStore(root);
}

let current: AccountStore | null = null;
export const accountStore = (): AccountStore => (current ??= pickStore());
/** Tests: put a fake store in place; null goes back to the picked one. */
export const setAccountStore = (s: AccountStore | null): void => { current = s; };

export interface MoveResult { moved: string[]; kept: string[]; wouldMove: string[] }
/** Move the old token files into `to` (the keychain): read, write, read back, compare; remove the file only on a match. A mismatch or an
 *  error keeps the file and logs the id only. dryRun lists the ids it would move and writes nothing. A file store target: nothing to do. */
export function moveTokenFiles(o: { to?: AccountStore; from?: AccountStore; dryRun?: boolean; log?: (msg: string, id: string) => void } = {}): MoveResult {
  const to = o.to ?? accountStore(), from = o.from ?? fileStore(), out: MoveResult = { moved: [], kept: [], wouldMove: [] };
  if (to.where === "file") return out;
  for (const id of from.list()) {
    if (o.dryRun) { out.wouldMove.push(id); continue; }
    const token = from.read(id);
    try {
      if (!token) throw new Error("empty");
      to.write(id, token);
      if (to.read(id) !== token) throw new Error("mismatch");
      from.remove(id); out.moved.push(id);
    } catch { out.kept.push(id); o.log?.("account token not moved; the file stays", id); }
  }
  return out;
}
