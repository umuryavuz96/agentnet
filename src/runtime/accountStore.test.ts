// AGENT-1311: the account token store. Fake runners and temp homes only: no test runs the real `security` tool or reads a real token.
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./index"; // registers the flat account kind (accounts/<id>)
import { fileStore, keychainStore, memoryStore, moveTokenFiles, pickStore, SECURITY, type Run } from "./accountStore";

const home = () => mkdtempSync(join(tmpdir(), "an-store-"));
const TOK = "tok-test-123";

/** A fake `security`: an in-memory keychain, and every call recorded. */
function fakeSecurity(o: { brokenWrite?: boolean } = {}) {
  const items = new Map<string, string>(), calls: { argv: string[]; stdin?: string }[] = [];
  const run: Run = (argv, stdin) => {
    calls.push({ argv, stdin });
    expect(argv[0]).toBe(SECURITY);
    const get = (f: string, a = argv) => a[a.indexOf(f) + 1]!;
    if (argv[1] === "-i") {
      const words = stdin!.trim().split(/\s+/);
      if (words[0] === "add-generic-password" && !o.brokenWrite) items.set(`${get("-s", words)}/${get("-a", words)}`, get("-w", words));
      return { code: 0, stdout: "" };
    }
    const key = `${get("-s")}/${get("-a")}`;
    if (argv[1] === "find-generic-password") return items.has(key) ? { code: 0, stdout: items.get(key)! + "\n" } : { code: 44, stdout: "" };
    if (argv[1] === "delete-generic-password") return items.delete(key) ? { code: 0, stdout: "" } : { code: 44, stdout: "" };
    return { code: 1, stdout: "" };
  };
  return { run, items, calls };
}

test("file store: 0600 file in a 0700 folder; read, list, savedAt, remove; the read command holds no token", () => {
  const root = home(), s = fileStore(root);
  expect(s.has("main")).toBe(false);
  s.write("main", TOK);
  const f = join(root, "accounts", "main", "oauth-token");
  expect(statSync(f).mode & 0o777).toBe(0o600);
  expect(statSync(join(root, "accounts", "main")).mode & 0o777).toBe(0o700);
  expect(s.read("main")).toBe(TOK);
  expect(s.list()).toEqual(["main"]);
  expect(s.savedAt("main")).toBeGreaterThan(0);
  expect(s.readCommand("main")).toBe(`cat '${f}'`);
  s.remove("main");
  expect(s.has("main")).toBe(false);
  expect(s.read("../x")).toBeNull();
  expect(() => s.write("../x", TOK)).toThrow("bad account id");
});

test("keychain store: the token goes on stdin, never in argv; an update deletes first (no -U); a marker says it is there", () => {
  const root = home(), k = fakeSecurity(), s = keychainStore({ root, run: k.run });
  s.write("main", TOK);
  s.write("main", "tok-test-new");
  expect(s.read("main")).toBe("tok-test-new");
  expect(k.items.get("agentnet-claude-account/main")).toBe("tok-test-new");
  for (const c of k.calls) { expect(c.argv.join(" ")).not.toContain("tok-test"); expect(c.argv).not.toContain("-U"); }
  const adds = k.calls.filter((c) => c.argv[1] === "-i");
  expect(adds.length).toBe(2);
  expect(adds[0]!.stdin).toContain(`-T ${SECURITY}`);
  expect(k.calls.map((c) => c.argv[1])).toEqual(["delete-generic-password", "-i", "find-generic-password", "delete-generic-password", "-i", "find-generic-password", "find-generic-password"]);
  expect(s.has("main")).toBe(true);
  expect(s.list()).toEqual(["main"]);
  expect(existsSync(join(root, "accounts", "main", "oauth-token"))).toBe(false);
  expect(s.readCommand("main")).toBe(`${SECURITY} find-generic-password -s agentnet-claude-account -a main -w`);
  s.remove("main");
  expect(s.has("main")).toBe(false);
  expect(s.read("main")).toBeNull();
});

test("keychain store: a write that does not read back throws with no token in the text and leaves no marker", () => {
  const root = home(), s = keychainStore({ root, run: fakeSecurity({ brokenWrite: true }).run });
  let msg = ""; try { s.write("main", TOK); } catch (e) { msg = (e as Error).message; }
  expect(msg).toBe("could not store the token in the keychain");
  expect(s.has("main")).toBe(false);
  expect(() => s.write("main", "tok\"x")).toThrow("characters");
});

test("pickStore: Linux, a test run, another home and the file override use the file; only the live home on macOS uses the keychain", () => {
  const root = home();
  expect(pickStore({}, "linux", root).where).toBe("file");
  expect(pickStore({ NODE_ENV: "test" }, "darwin", root).where).toBe("file");
  expect(pickStore({}, "darwin", root).where).toBe("file"); // a temp home is not the live one
  expect(pickStore({ AGENTNET_ACCOUNT_STORE: "file" }, "darwin", root).where).toBe("file");
  expect(pickStore({ AGENTNET_ACCOUNT_STORE: "keychain" }, "linux", root).where).toBe("file");
});

test("move: dry run lists ids and writes nothing; the move removes a file only after the read-back matches; a second run moves nothing", () => {
  const root = home(), from = fileStore(root), to = memoryStore();
  from.write("main", TOK); from.write("temper", "tok-test-2");
  expect(moveTokenFiles({ from, to, dryRun: true })).toEqual({ moved: [], kept: [], wouldMove: ["main", "temper"] });
  expect(to.list()).toEqual([]); expect(from.list()).toEqual(["main", "temper"]);
  const logs: string[] = [];
  expect(moveTokenFiles({ from, to, log: (m, id) => logs.push(`${m} ${id}`) })).toEqual({ moved: ["main", "temper"], kept: [], wouldMove: [] });
  expect(to.read("main")).toBe(TOK); expect(to.read("temper")).toBe("tok-test-2");
  expect(from.list()).toEqual([]);
  expect(moveTokenFiles({ from, to })).toEqual({ moved: [], kept: [], wouldMove: [] });
  expect(logs).toEqual([]);
});

test("move: a store that reads back wrong keeps the file and logs the id, never the token; a file target does nothing", () => {
  const root = home(), from = fileStore(root), bad = { ...memoryStore(), read: () => "other" };
  from.write("main", TOK);
  const logs: string[] = [];
  expect(moveTokenFiles({ from, to: bad, log: (m, id) => logs.push(`${m} ${id}`) })).toEqual({ moved: [], kept: ["main"], wouldMove: [] });
  expect(from.read("main")).toBe(TOK);
  expect(logs.join()).not.toContain("tok-test");
  expect(logs).toEqual(["account token not moved; the file stays main"]);
  expect(moveTokenFiles({ from, to: fileStore(home()) }).moved).toEqual([]);
  expect(from.read("main")).toBe(TOK);
});
