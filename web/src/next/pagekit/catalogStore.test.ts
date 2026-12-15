// AGENT-1136: the maker's own icon reaches Logo.vue from the one hand-off, logoOf: from the service, else from the connections'
// service of the same id (an own entry that the server matched by address), else from the list.
import { expect, test } from "bun:test";
import "vue"; // loaded before the stand-in document below
// the page's globals that the stores read when they load
class Stream { addEventListener() {} close() {} }
Object.assign(globalThis, { location: new URL("http://page.test/"), document: { addEventListener() {}, hidden: false, hasFocus: () => true, documentElement: { dataset: {} } }, addEventListener() {}, EventSource: Stream });
const { catalogOf, logoOf, siteHostOf } = await import("./catalogStore");
const { conn } = await import("./connectionsStore");

const ICON = "v1/panel/catalog/services/icons/";
test("logoOf hands the icon to Logo: the service's own, the connections' one, the list's one; none gives the logo or the letter", () => {
  conn.services = [{ id: "mine", label: "Mine", url: "https://mine.example/mcp", from: "own", icon: "hub.png" }] as never;
  catalogOf("services").view = { items: [{ id: "linear", icon: "linear.svg" }] } as never;
  expect(logoOf({ id: "stripe", icon: "stripe.png", color: "#635bff" })).toMatchObject({ src: null, color: "#635bff" });
  expect(logoOf({ id: "stripe", icon: "stripe.png" }).icon).toEndWith(`${ICON}stripe.png`);
  expect(logoOf({ id: "mine" }).icon).toEndWith(`${ICON}hub.png`);
  expect(logoOf({ id: "linear", logo: true }).icon).toEndWith(`${ICON}linear.svg`);
  expect(logoOf({ id: "linear", logo: true }).src).toEndWith("v1/panel/catalog/services/logos/linear.svg");
  expect(logoOf({ id: "plain", logo: true })).toMatchObject({ icon: null, src: expect.stringContaining("logos/plain.svg") });
  expect(logoOf({ id: "none" })).toMatchObject({ icon: null, src: null });
  expect(logoOf(null)).toMatchObject({ icon: null, src: null });
});

const SITE = "v1/panel/catalog/site-icons/";
test("logoOf: a row with no catalog icon gets the site's own icon by the host it already has; the catalog icon still wins", () => {
  conn.services = [{ id: "google", label: "Google", url: null, from: "own", browser: { start: "https://accounts.google.com/signin", check: "x", sites: [] } }, { id: "plane", label: "Plane", url: "https://plane.example/mcp", from: "own" }] as never;
  catalogOf("services").view = { items: [{ id: "linear", icon: "linear.svg" }] } as never;
  expect(logoOf({ id: "google" }).icon).toEndWith(`${SITE}accounts.google.com`);
  expect(logoOf({ id: "plane", url: "https://plane.example/mcp" }).icon).toEndWith(`${SITE}plane.example`);
  expect(logoOf({ id: "mobbin", home: "https://Mobbin.com/docs" }).icon).toEndWith(`${SITE}mobbin.com`);
  expect(logoOf({ id: "mobbin.com", host: "mobbin.com" }).icon).toEndWith(`${SITE}mobbin.com`); // a typed site
  expect(logoOf({ id: "linear", home: "https://linear.app" }).icon).toEndWith(`${ICON}linear.svg`);
  expect(logoOf({ id: "local", url: "http://localhost:3000/mcp" }).icon).toBeNull(); // no dot, no web host
  expect(logoOf({ id: "none" }).icon).toBeNull();
  expect(logoOf({ id: "telegram", logo: true, home: "https://telegram.org", url: "" })).toMatchObject({ icon: expect.stringContaining(`${SITE}telegram.org`) }); // a built-in service carries its home: bot rows draw the maker's icon, not the mask
});

test("siteHostOf: a loopback, number or local-network address gets no site icon request", () => {
  for (const u of ["http://127.0.0.1:3000/mcp", "http://192.168.1.5/x", "http://[::1]:8080/", "https://plane.home/mcp", "http://nas.local", "http://localhost:3000/mcp"]) expect(siteHostOf({ id: "x", url: u })).toBeNull();
  expect(siteHostOf({ id: "x", url: "http://127.0.0.1:3000/mcp", home: "https://linear.app" })).toBe("linear.app"); // the next candidate still counts
});
