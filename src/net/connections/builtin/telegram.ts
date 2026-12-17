// The built-in service `telegram`: one bot, by its token. It sends (the Bot API's sendMessage, sendPhoto, editMessageText) and, for a
// connection with an inbox (inbound.ts), reads what people send to the bot (getUpdates). Only one program may read one bot: a second
// reader makes Telegram refuse both. The token goes in the request address only, and in no answer, error or log.
import { mkdirSync, statSync } from "node:fs";
import { basename, extname, isAbsolute, join } from "node:path";
import { text, type Builtin, type Inbound, type McpResult } from "./types";

const PHOTO = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp"]), PHOTO_MAX = 10 * 1024 * 1024;
/** The address of the Bot API; the tests point it at a stand-in. */
const base = () => (process.env.AGENTNET_TELEGRAM_API || "https://api.telegram.org").replace(/\/+$/, "");
/** A chat id (`-100123`, `123`) or a public name (`@name`). */
export const CHAT = /^(-?\d{1,20}|@[A-Za-z0-9_]{4,32})$/;
const FORMATS = { plain: undefined, markdown: "Markdown", html: "HTML" } as const;

/** One Bot API call. Returns `result`; throws an Error whose text is Telegram's own words or ours, never the key. */
async function api(key: string, method: string, body: FormData | Record<string, unknown>, signal?: AbortSignal): Promise<any> {
  const form = body instanceof FormData, limit = AbortSignal.timeout(30_000);
  const r = await fetch(`${base()}/bot${key}/${method}`, { method: "POST", ...(form ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), redirect: "manual", signal: signal ? AbortSignal.any([limit, signal]) : limit })
    .catch(() => { throw new Error("Telegram did not answer"); });
  const j = await r.json().catch(() => null) as { ok?: boolean; description?: string; result?: unknown } | null;
  if (!j || j.ok !== true) throw new Error(`Telegram refused: ${String(j?.description ?? `status ${r.status}`).split(key).join("[key]").slice(0, 300)}`);
  return j.result;
}

/** How long one getUpdates call waits for a message, in seconds. Under the 30 s limit of a call. */
const WAIT_S = Number(process.env.AGENTNET_TELEGRAM_WAIT_S ?? 25);
const FILE_MAX = 20 * 1024 * 1024;
/** Keep a file of the bot (a picture somebody sent) in `to` + its own ending. Null when it is gone, too large or refused. */
async function keepFile(key: string, id: string, to: string, ending = ".jpg"): Promise<string | null> {
  try {
    const f = await api(key, "getFile", { file_id: id }), path = typeof f?.file_path === "string" ? f.file_path : "";
    if (!path || Number(f.file_size ?? 0) > FILE_MAX) return null;
    const r = await fetch(`${base()}/file/bot${key}/${path}`, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
    if (!r.ok) return null;
    const out = `${to}${/^\.\w{1,5}$/.test(extname(path)) ? extname(path).toLowerCase() : ending}`;
    await Bun.write(out, await r.arrayBuffer());
    return out;
  } catch { return null; }
}
/** What a message can carry as a file, and the ending when Telegram names none. */
const FILES = { voice: ".oga", audio: ".mp3", video: ".mp4", video_note: ".mp4", animation: ".mp4", document: "" } as const;
/** What a message holds that is no text and no file, named in words. */
const OTHER = ["sticker", "location", "contact", "poll"] as const;
const DOC_MAX = 50 * 1024 * 1024;

const str = (x: unknown) => (typeof x === "string" && x.trim() ? x : null);
const prop = (type: string, description: string) => ({ type, description });
const chatProp = prop("string", "Chat id or @name. Default: the bot's own chat.");

export const telegram: Builtin = {
  id: "telegram", label: "Telegram bot", about: "Send messages and photos as one Telegram bot", home: "https://telegram.org", auth: "key", place: CHAT,
  async checkKey(key) {
    if (!/^\d{3,20}:[\w-]{20,}$/.test(key)) throw new Error("that is not a bot token (it looks like 123456:ABC-...)");
    const me = await api(key, "getMe", {}).catch((e: Error) => { throw new Error(e.message.startsWith("Telegram refused") ? "Telegram refused this token. Check it and paste it again" : e.message); });
    if (typeof me?.username !== "string") throw new Error("Telegram gave no name for this bot");
    return { label: `@${me.username}` };
  },
  tools: [
    { name: "send_message", readOnly: false, description: "Send a text message as the bot.", inputSchema: { type: "object", required: ["text"], properties: { text: prop("string", "The message."), format: { type: "string", enum: ["plain", "markdown", "html"], description: "Default plain. markdown is Telegram's classic Markdown." }, reply_to: prop("integer", "The message_id this answers: it shows as a reply to that message."), chat: chatProp } } },
    { name: "send_file", readOnly: false, description: "Send a file from this computer as the bot (any kind; up to 50 MB).", inputSchema: { type: "object", required: ["path"], properties: { path: prop("string", "Absolute path of the file."), caption: prop("string", "A line under the file."), chat: chatProp } } },
    { name: "react", readOnly: false, description: "Put one emoji on a message in the chat, or take the bot's emoji off.", inputSchema: { type: "object", required: ["message_id"], properties: { message_id: prop("integer", "The message_id of the message."), emoji: prop("string", "One emoji Telegram allows as a reaction (for example 👍 ❤ 🔥 👀). Omit to take it off."), chat: chatProp } } },
    { name: "send_photo", readOnly: false, description: "Send a picture file from this computer as the bot (jpg, png, gif, webp; up to 10 MB).", inputSchema: { type: "object", required: ["path"], properties: { path: prop("string", "Absolute path of the picture."), caption: prop("string", "A line under the picture."), chat: chatProp } } },
    { name: "edit_message", readOnly: false, description: "Change the text of a message that the bot sent.", inputSchema: { type: "object", required: ["message_id", "text"], properties: { message_id: prop("integer", "The id that send_message answered."), text: prop("string", "The new text."), chat: chatProp } } },
  ],
  async receive({ key, cursor, signal, files }) {
    const ups = await api(key, "getUpdates", { ...(cursor === null ? {} : { offset: cursor }), timeout: WAIT_S, allowed_updates: ["message"] }, signal) as { update_id: number; message?: Record<string, any> }[];
    const messages: Inbound[] = [];
    for (const u of Array.isArray(ups) ? ups : []) {
      const m = u.message; if (!m || typeof m.message_id !== "number" || m.chat?.id === undefined) continue;
      const other = OTHER.filter((k) => m[k] !== undefined), photo = Array.isArray(m.photo) && m.photo.length ? m.photo[m.photo.length - 1] : null;
      const kind = (Object.keys(FILES) as (keyof typeof FILES)[]).find((k) => typeof m[k]?.file_id === "string"), had = photo?.file_id ? { kind: "image", id: String(photo.file_id), ending: ".jpg" } : kind ? { kind: kind.replace("_", " "), id: String(m[kind].file_id), ending: FILES[kind], name: str(m[kind].file_name)?.slice(0, 120) } : null;
      const words = [str(m.text) ?? str(m.caption) ?? "", ...other.map((k) => `(${k}: not handed over)`)].filter(Boolean).join("\n");
      if (!words && !had) continue;
      const to = m.reply_to_message, reply = typeof to?.message_id === "number" ? { id: String(to.message_id), text: (str(to.text) ?? str(to.caption) ?? "").slice(0, 200) } : null;
      messages.push({ id: String(m.message_id), chat: String(m.chat.id), from: String(m.from?.id ?? ""), name: String(m.from?.username ?? m.from?.first_name ?? "").slice(0, 64), at: (Number(m.date) || 0) * 1000, text: words, ...(reply ? { reply } : {}),
        ...(had ? { file: { kind: had.kind, ...(had.name ? { name: had.name } : {}), fetch: () => { mkdirSync(files, { recursive: true, mode: 0o700 }); return keepFile(key, had.id, join(files, String(m.message_id)), had.ending); } } } : {}) });
    }
    const last = Array.isArray(ups) && ups.length ? ups[ups.length - 1]!.update_id : null;
    return { cursor: last === null ? cursor : last + 1, messages };
  },
  async call(name, args, { key, conn }) {
    const chat = args.chat === undefined ? conn.chat : args.chat;
    if (typeof chat !== "string" || !CHAT.test(chat)) return text(args.chat === undefined ? "This bot has no chat set. Give chat." : "chat must be a chat id or @name.", true);
    const fail = (e: unknown): McpResult => text((e as Error).message, true);
    try {
      if (name === "send_message") {
        const t = str(args.text), f = args.format ?? "plain";
        if (!t) return text("text is needed.", true);
        if (typeof f !== "string" || !Object.hasOwn(FORMATS, f)) return text("format must be plain, markdown or html.", true);
        const to = args.reply_to; if (to !== undefined && (typeof to !== "number" || !Number.isInteger(to))) return text("reply_to must be a message_id (a whole number).", true);
        const mode = FORMATS[f as keyof typeof FORMATS], m = await api(key, "sendMessage", { chat_id: chat, text: t, ...(mode ? { parse_mode: mode } : {}), ...(to !== undefined ? { reply_parameters: { message_id: to, allow_sending_without_reply: true } } : {}) });
        return text(`sent, message_id ${m.message_id}`);
      }
      if (name === "send_photo") {
        const p = str(args.path);
        if (!p || !isAbsolute(p) || !PHOTO.has(extname(p).toLowerCase())) return text("path must be an absolute path of a jpg, png, gif or webp file.", true);
        let size = 0; try { const s = statSync(p); size = s.isFile() ? s.size : 0; } catch { /* said below */ }
        if (!size || size > PHOTO_MAX) return text("the file is not there, is empty, or is over 10 MB.", true);
        const form = new FormData(); form.set("chat_id", chat); form.set("photo", Bun.file(p), basename(p));
        if (str(args.caption)) form.set("caption", args.caption as string);
        const m = await api(key, "sendPhoto", form);
        return text(`sent, message_id ${m.message_id}`);
      }
      if (name === "send_file") {
        const p = str(args.path);
        if (!p || !isAbsolute(p)) return text("path must be an absolute path of a file.", true);
        let size = 0; try { const s = statSync(p); size = s.isFile() ? s.size : 0; } catch { /* said below */ }
        if (!size || size > DOC_MAX) return text("the file is not there, is empty, or is over 50 MB.", true);
        const form = new FormData(); form.set("chat_id", chat); form.set("document", Bun.file(p), basename(p));
        if (str(args.caption)) form.set("caption", args.caption as string);
        const m = await api(key, "sendDocument", form);
        return text(`sent, message_id ${m.message_id}`);
      }
      if (name === "react") {
        const id = args.message_id, e = args.emoji === undefined ? null : str(args.emoji);
        if (typeof id !== "number" || !Number.isInteger(id) || (args.emoji !== undefined && (!e || e.length > 16))) return text("message_id (a whole number) is needed; emoji is one emoji.", true);
        await api(key, "setMessageReaction", { chat_id: chat, message_id: id, reaction: e ? [{ type: "emoji", emoji: e }] : [] });
        return text(e ? "reacted" : "reaction taken off");
      }
      if (name === "edit_message") {
        const id = args.message_id, t = str(args.text);
        if (typeof id !== "number" || !Number.isInteger(id) || !t) return text("message_id (a whole number) and text are needed.", true);
        await api(key, "editMessageText", { chat_id: chat, message_id: id, text: t });
        return text("edited");
      }
    } catch (e) { return fail(e); }
    return text(`no tool ${name.slice(0, 80)}`, true);
  },
};
