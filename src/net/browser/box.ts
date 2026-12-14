// The closed box (AGENT-1113 job 7, design.md section 6): a browser of the kind "box" runs Google Chrome, unchanged, on a virtual screen
// in a container. The owner signs in through the picture of that screen inside agentnet, so it works from any computer that opens agentnet.
// The box is the other `Launcher` (types.ts): the holder, the gate, the way out, the check, sleep, watch and stop are the code of today.
//
// The wall: the box has no network (--network none) and no folder of this computer. Its one way out is relay.py, over the stdin and stdout
// of `docker exec`, to the browser's way out in agentnet (wayout.ts). Its profile is a container volume of its own. It runs as a user with no
// rights, no Linux capability, a read-only system and a memory limit. agentnet starts, sleeps and ends it by its container id, never by a name.
// When agentnet ends, also when it is killed, the end of stdin ends the box (box.sh). agentnet never installs or starts the container service.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { basename, dirname, join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { logEvent } from "../../core/logger";
import { CONTROL_SWITCHES, pipeCdp, QUIT_MS, SAVED_TABS } from "./chrome";
import { kindLauncher, sleepIdle } from "./holder";
import { browsersDir, getBrowser, QUIET } from "./store";
import { BrowserError, type Launched, type Launcher, type Screen } from "./types";
import { keyParams, type OwnerEvent } from "./watch";
import { openWayOut } from "./wayout";

const DIR = join(import.meta.dir, "box");
const CHECK_MS = 10_000; // QUIT_MS: the same time as for a Chrome on this computer (chrome.ts)
const cfg: { docker: string; memory: string; freeMb: (() => Promise<number>) | null } = { docker: process.env.AGENTNET_DOCKER || "docker", memory: "700m", freeMb: null };
/** Tests: another container program (one that is missing stands for a computer with no container service), another memory limit,
 *  another reading of the free memory (null: the container machine's own). */
export function configureBox(o: { docker?: string; memory?: string; freeMb?: (() => Promise<number>) | null }): void { Object.assign(cfg, o); status = null; }

const NO_SERVICE = "No container service runs on this computer, so a browser in a box cannot start here. The window works.";

/** The container program with these arguments: its output. Throws a BrowserError with no detail of the program's own text. */
async function docker(args: string[], ms = 60_000): Promise<string> {
  let p: ReturnType<typeof Bun.spawn>;
  try { p = Bun.spawn([cfg.docker, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms }); }
  catch { throw new BrowserError(NO_SERVICE, 501); }
  const [out, err] = await Promise.all([new Response(p.stdout as ReadableStream).text(), new Response(p.stderr as ReadableStream).text()]);
  if ((await p.exited) !== 0) { const e = new BrowserError(`the container service refused: ${args[0]}`, 502) as BrowserError & { said?: string }; e.said = err.slice(0, 300); throw e; }
  return out.trim();
}

let status: { at: number; ready: boolean; reason: string | null } | null = null;
/** Whether a container service runs here: asked again after 10 s. The page offers the box only when `ready`. */
export async function boxStatus(): Promise<{ ready: boolean; reason: string | null }> {
  if (status && Date.now() - status.at < CHECK_MS) return { ready: status.ready, reason: status.reason };
  let ready = false;
  try { ready = (await docker(["version", "--format", "{{.Server.Version}}"], 5000)).length > 0; } catch { ready = false; }
  status = { at: Date.now(), ready, reason: ready ? null : NO_SERVICE };
  return { ready, reason: status.reason };
}
export async function mustBox(): Promise<void> { if (!(await boxStatus()).ready) throw new BrowserError(NO_SERVICE, 501); }

/** The image's name: its files' hash, so a change of a file is a new image and an old one is never used by mistake. */
export function boxImage(): string {
  const h = createHash("sha256");
  for (const f of readdirSync(DIR, { withFileTypes: true }).filter((x) => x.isFile()).map((x) => x.name).sort()) h.update(f).update("\0").update(readFileSync(join(DIR, f))).update("\0");
  return `agentnet-browser-box:${h.digest("hex").slice(0, 12)}`;
}
let building: Promise<string> | null = null;
/** The image, made when this computer does not have it yet. First the base from `box/Dockerfile` (Debian's packages), then Google Chrome:
 *  agentnet downloads its maker's package here, checks its SHA-256 (chrome.json), unpacks it here and streams the plain files into a container
 *  of the base with no network, which becomes the image. The package's xz needs 257 MB to unpack: a shared container machine may not have
 *  that, this computer has. The first make takes minutes; Chrome's download is about 140 MB. */
export function ensureBoxImage(): Promise<string> {
  return building ??= (async () => {
    const tag = boxImage(), base = tag.replace("agentnet-browser-box:", "agentnet-browser-box-base:");
    const has = async (t: string) => { try { await docker(["image", "inspect", "--format", "{{.Id}}", t], 15_000); return true; } catch (e) { if ((e as BrowserError).status === 501) throw e; return false; } };
    if (await has(tag)) return tag;
    logEvent("info", "browser box image make", { tag });
    if (!(await has(base))) await docker(["build", "-q", "-t", base, DIR], 30 * 60_000);
    const pin = JSON.parse(readFileSync(join(DIR, "chrome.json"), "utf8")) as { version: string; url: string; sha256: Record<string, string> };
    const arch = await docker(["version", "--format", "{{.Server.Arch}}"], 15_000), want = pin.sha256[arch];
    if (!want) throw new BrowserError(`the browser's maker has no Linux package for the processor ${arch}`, 501);
    mkdirSync(browsersDir(), { recursive: true, mode: 0o700 });
    const tmp = mkdtempSync(join(browsersDir(), ".box-image-")), cid = join(tmp, "cid");
    let id = "";
    try {
      const r = await fetch(pin.url.replace("{version}", pin.version).replace("{arch}", arch));
      if (!r.ok) throw new BrowserError(`the download of the browser failed: ${r.status}`, 502);
      const deb = new Uint8Array(await r.arrayBuffer());
      if (createHash("sha256").update(deb).digest("hex") !== want) throw new BrowserError("the download of the browser is not the pinned package", 502);
      const data = join(tmp, "data.tar.xz"); writeFileSync(data, arMember(deb, "data.tar"));
      const xz = Bun.spawn(["xz", "-dc", data], { stdout: "pipe", stderr: "ignore" });
      const put = Bun.spawn([cfg.docker, "run", "-i", "--cidfile", cid, "--network", "none", "--user", "0", base, "sh", "-c",
        "tar -x -C / --no-same-owner && rm -rf /etc/cron.daily /usr/share/doc /usr/share/man /usr/share/menu && google-chrome-stable --version"], { stdin: xz.stdout, stdout: "pipe", stderr: "ignore" });
      const said = (await new Response(put.stdout).text()).trim();
      const [xzEnd, putEnd] = await Promise.all([xz.exited, put.exited]);
      try { id = readFileSync(cid, "utf8").trim(); } catch { /* it did not start */ }
      if (xzEnd !== 0 || putEnd !== 0) throw new BrowserError("the browser did not unpack into the box image", 502);
      if (said !== `Google Chrome ${pin.version.replace(/-\d+$/, "")}`) throw new BrowserError(`the box image has ${said.slice(0, 60)}, not Google Chrome ${pin.version}`, 502);
      await docker(["commit", "--change", "USER box", "--change", 'ENTRYPOINT ["/bin/sh","/opt/box/box.sh"]', "--change", 'CMD ["control"]', id, tag], 10 * 60_000);
      logEvent("info", "browser box image made", { tag, chrome: pin.version, arch });
      return tag;
    } finally {
      if (id) await docker(["rm", "-f", id]).catch(() => {});
      rmSync(tmp, { recursive: true, force: true });
    }
  })().finally(() => { building = null; });
}
/** One member of an ar archive (a .deb), by the start of its name. */
function arMember(a: Uint8Array, name: string): Uint8Array {
  const b = Buffer.from(a.buffer, a.byteOffset, a.length);
  if (b.subarray(0, 8).toString("latin1") !== "!<arch>\n") throw new BrowserError("the browser's package is no .deb", 502);
  for (let o = 8; o + 60 <= b.length;) {
    const n = b.subarray(o, o + 16).toString("latin1").trim(), size = Number(b.subarray(o + 48, o + 58).toString("latin1").trim());
    if (n.startsWith(name)) return b.subarray(o + 60, o + 60 + size);
    o += 60 + size + (size % 2);
  }
  throw new BrowserError("the browser's package has no files", 502);
}

// ---- the relay: the box's lines to the way out ----------------------------------------------------------------------------------

const OPEN = 1, DATA = 2, CLOSE = 3;
/** The host side of relay.py: each line of Chrome in the box becomes one TCP line to the way out on this computer's loopback, with the
 *  way out's secret first when it has one. With no way out (`to` null) every line is refused: the box then has no network at all. */
function relay(out: Writable, inp: Readable, to: { port: number; secret?: string } | null): () => void {
  const lines = new Map<number, Socket>();
  const frame = (kind: number, n: number, data: Uint8Array = new Uint8Array(0)) => {
    const h = Buffer.alloc(9); h.writeUInt8(kind, 0); h.writeUInt32BE(n, 1); h.writeUInt32BE(data.length, 5);
    try { out.write(Buffer.concat([h, data])); } catch { /* the box has ended */ }
  };
  let buf = Buffer.alloc(0);
  inp.on("data", (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 9) {
      const kind = buf.readUInt8(0), n = buf.readUInt32BE(1), size = buf.readUInt32BE(5);
      if (buf.length < 9 + size) break;
      const data = buf.subarray(9, 9 + size); buf = buf.subarray(9 + size);
      if (kind === OPEN) {
        if (!to) { frame(CLOSE, n); continue; }
        const s = connect(to.port, "127.0.0.1"); lines.set(n, s);
        if (to.secret) s.write(to.secret + "\n");
        s.on("data", (x: Buffer) => frame(DATA, n, x));
        s.on("error", () => {});
        s.on("close", () => { if (lines.delete(n)) frame(CLOSE, n); });
      } else if (kind === DATA) lines.get(n)?.write(data);
      else if (kind === CLOSE) { const s = lines.get(n); lines.delete(n); s?.end(); }
    }
  });
  return () => { for (const s of lines.values()) s.destroy(); lines.clear(); };
}

// ---- the screen: picture and input of the owner -----------------------------------------------------------------------------------

/** The box's screen through screen.py: pictures only while somebody watches, and only when the screen changed; the owner's input goes
 *  to the box's X server. Nothing of either is kept, logged or written: the input is not even in an error. */
class BoxScreen implements Screen {
  private p: ChildProcess | null = null;
  private viewers = new Set<{ frame: (jpeg: Uint8Array) => void; end: () => void }>();
  private ended = false;
  constructor(private id: string) {}
  private proc(): ChildProcess {
    if (this.p) return this.p;
    const p = spawn(cfg.docker, ["exec", "-i", this.id, "python3", "/opt/box/screen.py"], { stdio: ["pipe", "pipe", "ignore"] });
    p.on("error", () => {}); p.stdin!.on("error", () => {});
    let buf = Buffer.alloc(0);
    p.stdout!.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 4) { const n = buf.readUInt32BE(0); if (buf.length < 4 + n) break; const jpeg = buf.subarray(4, 4 + n); buf = buf.subarray(4 + n); for (const v of this.viewers) v.frame(jpeg); }
    });
    p.once("exit", () => { if (this.p === p) this.p = null; });
    return (this.p = p);
  }
  private say(m: unknown) { if (!this.ended) this.proc().stdin!.write(JSON.stringify(m) + "\n"); }
  watch(frame: (jpeg: Uint8Array) => void, end: () => void): () => void {
    if (this.ended) { end(); return () => {}; }
    const v = { frame, end }; this.viewers.add(v);
    this.say({ watch: true }); // also for the second viewer: the next frame comes at once, whole
    return () => { if (this.viewers.delete(v) && !this.viewers.size) this.say({ watch: false }); };
  }
  async input(events: OwnerEvent[]): Promise<void> {
    if (this.ended) throw new BrowserError("the sign-in has ended", 409);
    // the box's Chrome runs on Linux: a Mac's Cmd is Control there, the rules of a tab's keys (watch.ts keyParams)
    this.say({ events: events.map((e) => e.kind === "key" ? { ...e, modifiers: keyParams(e, false).modifiers as number } : e) });
  }
  /** The window ended: every picture ends, screen.py ends with its stdin. */
  close() {
    if (this.ended) return;
    this.ended = true;
    for (const v of [...this.viewers]) { this.viewers.delete(v); try { v.end(); } catch { /* gone */ } }
    this.p?.stdin?.end(); this.p = null;
  }
}

// ---- the launcher ------------------------------------------------------------------------------------------------------------------

/** The container ids of the boxes that run now, by agentnet's own start: tests read them; nothing ends a box by a list. */
export const liveBoxes = new Set<string>();

/** The memory a box needs, in MB: the most one used in box.test.ts (BOX_COST=1), with a large page (docs/api.md, Measured). */
export const BOX_NEEDS_MB = 360;
/** The free memory of the container machine in MB, read in a box of the image with no network (MemAvailable). */
async function machineFreeMb(tag: string): Promise<number> {
  const info = await docker(["run", "--rm", "--network", "none", "--memory", "16m", "--cap-drop", "ALL", "--entrypoint", "cat", tag, "/proc/meminfo"]);
  return Math.floor(Number(/^MemAvailable:\s+(\d+)/m.exec(info)?.[1] ?? 0) / 1024);
}
/** Room for a box of `browser` before it starts: with too little free memory an awake box with no agent and no sign-in sleeps first;
 *  then a plain sentence for the owner and the agent instead of a box that the machine cannot hold. */
export async function roomForBox(browser: string, tag = ""): Promise<void> {
  const free = () => cfg.freeMb ? cfg.freeMb() : machineFreeMb(tag);
  let mb = await free();
  if (mb >= BOX_NEEDS_MB) return;
  if ((await sleepIdle("box", browser)).length) mb = await free();
  if (mb < BOX_NEEDS_MB) throw new BrowserError(`not enough memory in the container service for a browser: ${mb} MB free, it needs about ${BOX_NEEDS_MB} MB`, 503);
}

/** Chrome's own questions are off in a new profile, as in a window's (store.ts quietFolder). A profile that Chrome used keeps its own. */
async function quietVolume(volume: string, tag: string): Promise<void> {
  await docker(["run", "--rm", "--network", "none", "--memory", "32m", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only", "-v", `${volume}:/profile`, "-e", `QUIET=${JSON.stringify(QUIET)}`,
    "--entrypoint", "sh", tag, "-c", 'f=/profile/Default/Preferences; [ -e "$f" ] || { umask 077; mkdir -p /profile/Default && printf %s "$QUIET" > "$f"; }']);
}

/** A start of a box. The profile is the browser's own volume, or for agentnet's empty check folder (no browser.json) an empty folder in the
 *  box's memory. `open`: a sign-in or agentnet's own check: the way out passes every public host, for this run only. Else the way out of the
 *  agents' list (`--proxy-server` in `args`), else no network at all. */
export const boxLauncher: Launcher = {
  platform: "linux", ownScreen: true,
  async start({ profile, control, args, open }) {
    await mustBox();
    const name = basename(dirname(profile)), rec = getBrowser(name);
    if (rec && rec.kind !== "box") throw new BrowserError(`the browser ${name} is no box`, 422);
    const volume = rec?.volume ?? null;
    if (rec && !volume) throw new BrowserError(`the browser ${name} has no volume`, 422);
    const tag = await ensureBoxImage();
    await roomForBox(name, tag);

    const proxy = /^--proxy-server=http:\/\/127\.0\.0\.1:(\d+)$/;
    const listPort = Number(args.map((a) => proxy.exec(a)?.[1]).find(Boolean) ?? 0);
    const rest = args.filter((a) => !/^--proxy-(server|bypass-list)=/.test(a));
    const way = open ? openWayOut(name) : null;
    const to = way ?? (listPort ? { port: listPort } : null);

    if (volume) await docker(["volume", "create", "--label", "agentnet.browser=box", volume]); // the same volume again when it exists
    if (volume) await quietVolume(volume, tag);
    const cid = join(dirname(profile), `.box-${randomBytes(6).toString("hex")}.cid`);
    const p = spawn(cfg.docker, ["run", "-i", "--rm", "--init", "--cidfile", cid, "--network", "none", "--memory", cfg.memory, "--memory-swap", cfg.memory,
      "--pids-limit", "512", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--security-opt", `seccomp=${join(DIR, "seccomp.json")}`, "--read-only", "--tmpfs", "/tmp:size=256m",
      "--tmpfs", "/home/box:size=64m,uid=10001,gid=10001", "--shm-size", "256m", "--label", "agentnet.browser=box",
      ...(volume ? ["-v", `${volume}:/profile`] : ["--tmpfs", "/profile:size=256m,uid=10001,gid=10001,mode=0700"]),
      ...(control ? [] : ["-e", `BOX_SAVED_TABS=${SAVED_TABS}`]), tag, control ? "control" : "window", ...(control ? CONTROL_SWITCHES : []), ...rest], { stdio: ["pipe", control ? "pipe" : "ignore", "ignore"] });
    p.on("error", (e) => logEvent("warn", "browser box process error", { error: e.name }));
    p.stdin!.on("error", () => {});
    const exited = new Promise<void>((r) => p.once("exit", () => r()));
    let id = "", stopRelay = () => {}, relayP: ChildProcess | null = null, screen: BoxScreen | null = null;
    const cleanup = () => { stopRelay(); relayP?.stdin?.end(); screen?.close(); way?.close(); try { rmSync(cid, { force: true }); } catch { /* gone */ } if (id) liveBoxes.delete(id); };
    void exited.then(cleanup);
    const fail = async (why: string, status: 502 | 501 = 502): Promise<never> => {
      if (id) await docker(["rm", "-f", id]).catch(() => {}); else p.kill("SIGKILL");
      await Promise.race([exited, Bun.sleep(5000)]); cleanup();
      throw new BrowserError(why, status);
    };
    // The id comes from the cidfile; then the box runs, and the relay starts in it.
    for (const t = Date.now(); !id && Date.now() - t < 20_000;) {
      try { id = readFileSync(cid, "utf8").trim(); } catch { /* not yet */ }
      if (!id) { if (p.exitCode !== null) break; await Bun.sleep(50); }
    }
    if (!id) return fail("the box did not start");
    liveBoxes.add(id);
    for (const t = Date.now(); Date.now() - t < 20_000; await Bun.sleep(100)) {
      if (p.exitCode !== null) return fail("the box ended at once");
      if ((await docker(["inspect", "--format", "{{.State.Running}}", id]).catch(() => "")) === "true") break;
    }
    relayP = spawn(cfg.docker, ["exec", "-i", id, "python3", "/opt/box/relay.py"], { stdio: ["pipe", "pipe", "ignore"] });
    relayP.on("error", () => {}); relayP.stdin!.on("error", () => {});
    stopRelay = relay(relayP.stdin!, relayP.stdout!, to);

    const cdp = control ? pipeCdp(p.stdin!, p.stdout!) : null;
    if (cdp) {
      try { await Promise.race([cdp.send("Browser.getVersion"), exited.then(() => { throw new Error("ended at once"); }), Bun.sleep(30_000).then(() => { throw new Error("no answer in 30 s"); })]); }
      catch (e) { return fail(`Chrome in the box did not answer on its control line: ${(e as Error).message}`); }
    } else screen = new BoxScreen(id);
    logEvent("info", "browser box started", { name, id: id.slice(0, 12), control });

    let quitting: Promise<void> | null = null;
    const quit = () => quitting ??= (async () => {
      if (p.exitCode !== null || p.signalCode !== null) return;
      if (cdp) await Promise.race([cdp.send("Browser.close").catch(() => {}), Bun.sleep(QUIT_MS)]);
      else p.stdin!.end(); // box.sh: the end of stdin is the quit request to Chrome (SIGINT), which writes its files first
      if (await Promise.race([exited.then(() => true), Bun.sleep(QUIT_MS).then(() => false)])) return;
      logEvent("warn", "browser box did not quit in time, ended hard", { id: id.slice(0, 12) });
      await docker(["rm", "-f", id]).catch(() => {});
      await Promise.race([exited, Bun.sleep(5000)]);
    })();
    const visits = async (since: number) => {
      const out = await docker(["exec", id, "python3", "/opt/box/visits.py", String(Math.floor(since))], 15_000).catch(() => "[]");
      try { return (JSON.parse(out) as [string, number][]).map(([url, t]) => ({ url, t })); } catch { return []; }
    };
    return { pid: p.pid!, cdp, exited, quit, visits, ...(screen ? { screen } : {}) } satisfies Launched;
  },
};
kindLauncher("box", boxLauncher);

/** The browser's volume goes with its folder: by its own name, kept in browser.json. */
export async function removeBoxVolume(name: string): Promise<void> {
  const v = getBrowser(name)?.volume;
  if (!v) return;
  await docker(["volume", "rm", "-f", v]).catch((e) => logEvent("warn", "browser box volume not removed", { name, error: (e as Error).name }));
}
