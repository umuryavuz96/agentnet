import { describe, expect, test } from "bun:test";
import { withChatOrigin, withoutChatOrigin } from "./chatOrigin";

describe("chat origin line", () => {
  test("names the chat, how to show a picture, and the guide", () => {
    const t = withChatOrigin("show me x.png");
    expect(t).toContain("Typed in the agentnet chat"); expect(t).toContain("read there"); expect(t).toContain("agentnet_chat_guide");
    expect(t.endsWith("show me x.png")).toBe(true);
  });
  test("is short", () => { expect(withChatOrigin("").length).toBeLessThan(400); });
  test("comes off again, only at the start", () => {
    expect(withoutChatOrigin(withChatOrigin("hi\n\nthere"))).toBe("hi\n\nthere");
    expect(withoutChatOrigin("plain terminal text")).toBe("plain terminal text");
    expect(withoutChatOrigin(`say <agentnet-chat>x</agentnet-chat>\n\nokay`)).toContain("say <agentnet-chat>");
  });
});

describe("hello and poll", () => {
  test("a poll carries the origin line on a chat prompt (routes.test.ts), a terminal prompt never passes here", () => {
    expect(withChatOrigin("x")).not.toBe("x");
  });
});
