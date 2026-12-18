// AGENT-1185: a row of the setup lists (a service or a program) finds the service behind it, for its logo: by the connection's
// service id or the row's own id, an own entry by its card or its address, else by its name in the list. No match is null.
import { expect, test } from "bun:test";
import { serviceOfRow } from "./rowLogo";

const cards = [
  { id: "trackly", label: "Trackly", url: "https://mcp.trackly.example/sse", logo: true },
  { id: "notepad-cloud", label: "Notepad Cloud", url: "https://notepad.example/mcp", icon: "notepad-cloud.png" },
];
const services = [
  { id: "tasks", label: "Tasks", url: "https://mcp.trackly.example/sse/" }, // an own entry with the list's address
  { id: "pad", label: "Pad", url: "https://elsewhere.example/mcp", card: "notepad-cloud" }, // an own entry the list has under another id
  { id: "solo", label: "Solo", url: "https://solo.example/mcp" }, // an own entry the list does not have
];
const links = [{ name: "work-tracker", service: "trackly" }, { name: "my-tasks", service: "tasks" }, { name: "my-pad", service: "pad" }, { name: "lone", service: "solo" }];
const of = (name: string, label = name) => serviceOfRow(name, label, links, services, cards);

test("by id: the connection's service, else the row's own name as an id", () => {
  expect(of("work-tracker")?.id).toBe("trackly");
  expect(of("trackly")?.id).toBe("trackly");
});
test("an own entry takes the list's card of its card id, else of its address", () => {
  expect(of("my-pad")?.id).toBe("notepad-cloud");
  expect(of("my-tasks")?.id).toBe("trackly");
  expect(of("lone")?.id).toBe("solo"); // no card: the entry itself, Logo draws what it can
});
test("by name: the row's name or title is a service's title in the list, however it is spelled", () => {
  expect(of("notepad_cloud_mcp")?.id).toBe("notepad-cloud");
  expect(of("np", "Notepad Cloud")?.id).toBe("notepad-cloud");
});
test("unknown: no id, address or name matches", () => {
  expect(of("note-keeper", "Note keeper")).toBeNull();
  expect(serviceOfRow("x", "x", [], [], [])).toBeNull();
});

// AGENT-1324: a tool call names its connector by the connection's name (mcp__<name>__tool). That name finds the same service, and so
// the same logo, as the connector's row on the Connections page.
test("a tool call's connection name finds its service: a second account of one service, and a new connector with no code change", () => {
  const links = [{ name: "gmail", service: "gmail" }, { name: "beste-gmail", service: "gmail" }, { name: "team-crm", service: "own-crm" }, { name: "fresh", service: "brand-new" }];
  const services = [{ id: "gmail", label: "Gmail", icon: "gmail.svg" }, { id: "own-crm", label: "CRM", url: "https://crm.example.com/mcp", card: "acme-crm" }];
  const cards = [{ id: "gmail", label: "Gmail", icon: "gmail.svg" }, { id: "acme-crm", label: "Acme CRM", icon: "acme.png" }, { id: "brand-new", label: "Brand New", icon: "new.svg" }];
  expect(serviceOfRow("beste-gmail", "beste-gmail", links, services, cards)?.icon).toBe("gmail.svg"); // the name alone would not find it
  expect(serviceOfRow("gmail", "gmail", links, services, cards)?.icon).toBe("gmail.svg");
  expect(serviceOfRow("team-crm", "team-crm", links, services, cards)?.icon).toBe("acme.png"); // an own one, by its card
  expect(serviceOfRow("fresh", "fresh", links, services, cards)?.icon).toBe("new.svg"); // only in the list: no entry in any hand-kept table
  expect(serviceOfRow("git", "git", links, services, cards)).toBeNull(); // no connection: the tool row keeps its bundled mark
});
