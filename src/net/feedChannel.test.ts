import { expect, test } from "bun:test";
import { channelMessage } from "./feed";

test("channelMessage: a Telegram message with a photo becomes text, a picture line and its channel", () => {
  const s = `<channel source="plugin:telegram:telegram" chat_id="1" message_id="2" user="1" ts="2026-11-30T10:17:22.000Z" image_path="/tmp/in/a.jpg">\nwhat is this ?\n</channel>`;
  expect(channelMessage(s)).toEqual({ via: "Telegram", text: "what is this ?\n[image: /tmp/in/a.jpg]", image: "/tmp/in/a.jpg" });
});
test("channelMessage: no photo, and anything that is not a channel message", () => {
  expect(channelMessage(`<channel source="plugin:telegram:telegram" chat_id="1">hi</channel>`)).toEqual({ via: "Telegram", text: "hi" });
  for (const t of ["hi", "<system-reminder>x</system-reminder>", "see <channel source=\"a\">x</channel> inline"]) expect(channelMessage(t)).toBeNull();
});
