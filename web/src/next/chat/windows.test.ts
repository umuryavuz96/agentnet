import { expect, test } from "bun:test";
import { chatWindowName, chatWindowUrl } from "./windows";
test("one window name per agent, safe characters", () => {
  expect(chatWindowName("root")).toBe("agentnet-chat-root");
  expect(chatWindowName("a/b c")).toBe("agentnet-chat-a_b_c");
});
test("url keeps origin and path, sets the chat hash", () => {
  expect(chatWindowUrl("a b", "http://127.0.0.1:3096/agentnet/?x=1#/next/usage")).toBe("http://127.0.0.1:3096/agentnet/?x=1#/next/chat/a%20b");
});
