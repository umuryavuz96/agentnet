// A person's window on a session in agentd: what is on the screen first, then the live output. Ctrl-b d leaves; the program runs on.
import { agentdSocket } from "./paths";

/** Answers of the window's terminal to questions in the output. agentd answered them already: a second answer would be typed text. */
const ANSWERS = /\x1b\[[?>=][\d;]*c|\x1b\[\d+;\d+R|\x1b\[\?[\d;]*(?:\$y|u|n|R)|\x1b\][\d;]*[^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\/g;
const PREFIX = "\x02";
/** Reads what the person types: `send` goes to the program. Ctrl-b d = detach, Ctrl-b Ctrl-b = one Ctrl-b. */
export function typed(): (text: string) => { send: string; detach: boolean } {
  let prefix = false;
  return (text) => {
    let send = "";
    for (const ch of text.replace(ANSWERS, "")) {
      if (prefix) { prefix = false; if (ch === "d") return { send, detach: true }; send += ch; } else if (ch === PREFIX) prefix = true; else send += ch;
    }
    return { send, detach: false };
  };
}

// Back to a plain terminal: main screen, colours, cursor, mouse, focus, paste and keyboard modes
const RESET = "\x1b[?1049l\x1b[0m\x1b[?25h\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?1004l\x1b[?2004l\x1b[?2026l\x1b[?1l\x1b>\x1b[<u\r\n";
/** Attach this terminal to `session` until the person detaches, the window is closed or the program ends. Answers the exit code. */
export function attach(session: string): Promise<number> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY) { console.error("agentnet attach needs a terminal."); return Promise.resolve(1); }
  return new Promise((done) => {
    const ws = new WebSocket(`ws+unix://${agentdSocket()}:/attach?id=${encodeURIComponent(session)}`); ws.binaryType = "arraybuffer";
    const read = typed(), utf8 = new TextDecoder(), bytes = new TextEncoder(); let open = false, over = false;
    const end = (text: string, code = 0) => {
      if (over) return; over = true;
      if (open) { stdin.setRawMode(false); stdout.write(RESET); }
      stdin.pause(); console.log(text); done(code);
    };
    const size = () => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ cols: stdout.columns, rows: stdout.rows })); };
    ws.onopen = () => {
      open = true; stdin.setRawMode(true); stdin.resume(); stdout.write("\x1b[2J\x1b[H"); size(); stdout.on("resize", size);
      stdin.on("data", (b: Buffer) => { const k = read(utf8.decode(b, { stream: true })); if (k.send) ws.send(bytes.encode(k.send)); if (k.detach) { ws.close(); end(`[detached from ${session}; it keeps running]`); } });
    };
    ws.onmessage = (e) => { if (!over) stdout.write(new Uint8Array(e.data as ArrayBuffer)); };
    ws.onclose = (e) => end(!open ? `No session ${session} in agentd.` : e.reason === "detached" ? `[detached from ${session}; it keeps running]` : e.reason === "ended" ? `[${session} ended]` : `[connection to agentd lost: ${session}]`, open ? 0 : 1);
    ws.onerror = () => { /* onclose says it */ };
  });
}
