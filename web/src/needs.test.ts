// The title of a need names what the owner signs in to (src/net/needs.ts).
import { expect, test } from "bun:test";
import { needTitle } from "./needs";

test("each kind of need names what to sign in to", () => {
  expect(needTitle({ kind: "connection-sign-in", what: "mail" }, "a")).toBe("Sign in to the connection mail");
  expect(needTitle({ kind: "mcp-sign-in", what: "docs" }, "a")).toBe("Sign in to the docs server");
  expect(needTitle({ kind: "claude-sign-in", what: "main" }, "a")).toBe("Sign in to Claude, account main");
  expect(needTitle({ kind: "browser-sign-in", what: "main/kettle" }, "a")).toBe("Sign in again to kettle in the browser");
  expect(needTitle({ kind: "browser-sign-in", what: "kettle-work/kettle" }, "a")).toBe("Sign in again to kettle in the browser kettle-work");
  expect(needTitle({ kind: "browser-ask", what: "boards.example/login/start" }, "a")).toBe("Sign in at boards.example?");
});
