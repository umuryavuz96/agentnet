import { expect, test } from "bun:test";
import { accountView, hostName } from "./account";

test("a loopback address is This Mac, any other host keeps its name", () => {
  expect(hostName("127.0.0.1")).toBe("This Mac"); expect(hostName("localhost")).toBe("This Mac");
  expect(hostName("")).toBe("This Mac"); expect(hostName("server.local")).toBe("server.local");
});

test("the line: plan and live agents, else why there are none", () => {
  expect(accountView("This Mac", "Max", 2, "up")).toEqual({ name: "This Mac", initial: "T", line: "Max · 2 live", link: "up" });
  expect(accountView("This Mac", null, 0, "up").line).toBe("0 live");
  expect(accountView("This Mac", "Max", 2, "down").line).toBe("Max · Offline");
  expect(accountView("10.0.0.2", null, 2, "connecting")).toMatchObject({ initial: "A", line: "Connecting" });
});
