// The built-in service `telegram`: one bot, by its token. Sends only (the Bot API's sendMessage, sendPhoto, editMessageText);
// agentnet never calls getUpdates here. The token goes in the request address only, and in no answer, error or log.
import { statSync } from "node:fs";
import { basename, extname, isAbsolute } from "node:path";
import { text, type Builtin, type McpResult } from "./types";

const PHOTO = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp"]), PHOTO_MAX = 10 * 1024 * 1024;
/** The address of the Bot API; the tests point it at a stand-in. */
const base = () => (process.env.AGENTNET_TELEGRAM_API || "https://api.telegram.org").replace(/\/+$/, "");
/** A chat id (`-100123`, `123`) or a public name (`@name`). */
export const CHAT = /^(-?\d{1,20}|@[A-Za-z0-9_]{4,32})$/;
const FORMATS = { plain: undefined, markdown: "Markdown", html: "HTML" } as const;

/** One Bot API call. Returns `result`; throws an Error whose text is Telegram's own words or ours, never the key. */
async function api(key: string, method: string, body: FormData | Record<string, unknown>): Promise<any> {
  const form = body instanceof FormData;
  const r = await fetch(`${base()}/bot${key}/${method}`, { method: "POST", ...(form ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), redirect: "manual", signal: AbortSignal.timeout(30_000) })
    .catch(() => { throw new Error("Telegram did not answer"); });
  const j = await r.json().catch(() => null) as { ok?: boolean; description?: string; result?: unknown } | null;
  if (!j || j.ok !== true) throw new Error(`Telegram refused: ${String(j?.description ?? `status ${r.status}`).split(key).join("[key]").slice(0, 300)}`);
  return j.result;
}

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
    { name: "send_message", readOnly: false, description: "Send a text message as the bot.", inputSchema: { type: "object", required: ["text"], properties: { text: prop("string", "The message."), format: { type: "string", enum: ["plain", "markdown", "html"], description: "Default plain. markdown is Telegram's classic Markdown." }, chat: chatProp } } },
    { name: "send_photo", readOnly: false, description: "Send a picture file from this computer as the bot (jpg, png, gif, webp; up to 10 MB).", inputSchema: { type: "object", required: ["path"], properties: { path: prop("string", "Absolute path of the picture."), caption: prop("string", "A line under the picture."), chat: chatProp } } },
    { name: "edit_message", readOnly: false, description: "Change the text of a message that the bot sent.", inputSchema: { type: "object", required: ["message_id", "text"], properties: { message_id: prop("integer", "The id that send_message answered."), text: prop("string", "The new text."), chat: chatProp } } },
  ],
  async call(name, args, { key, conn }) {
    const chat = args.chat === undefined ? conn.chat : args.chat;
    if (typeof chat !== "string" || !CHAT.test(chat)) return text(args.chat === undefined ? "This bot has no chat set. Give chat." : "chat must be a chat id or @name.", true);
    const fail = (e: unknown): McpResult => text((e as Error).message, true);
    try {
      if (name === "send_message") {
        const t = str(args.text), f = args.format ?? "plain";
        if (!t) return text("text is needed.", true);
        if (typeof f !== "string" || !Object.hasOwn(FORMATS, f)) return text("format must be plain, markdown or html.", true);
        const mode = FORMATS[f as keyof typeof FORMATS], m = await api(key, "sendMessage", { chat_id: chat, text: t, ...(mode ? { parse_mode: mode } : {}) });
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
