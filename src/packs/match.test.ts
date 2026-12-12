// The match with two installed packs, and the list of pack repositories (contract part 8). Git reads local repositories only: nothing goes to the network.
import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dir } from "../core/config";
import { useDatabase } from "../core/db";
import { checkPack, packsDir } from "./load";
import { findPacks, matchCards, pickTeam, refreshCatalog } from "./match";
import { git } from "./source";
import type { PackCard } from "./types";

const EXAMPLE = join(import.meta.dir, "../../examples/packs/web-feature"), tmp = mkdtempSync(join(tmpdir(), "pack-match-")), LIST = join(dir("config"), "pack-repos.json");
const DOCS = ["write the release notes of a version", "update the changelog of a library", "write a guide for the users of a library"], HOST = "https://packs.example.test/";

/** A copy of the example pack as another team. */
const make = (to: string, name: string, good_at: string[], description = "Writes the texts of a release.") => {
  cpSync(EXAMPLE, to, { recursive: true });
  writeFileSync(join(to, "team.md"), `---\nname: ${name}\nversion: 1.0.0\ndescription: ${description}\ngood_at:\n${good_at.map((g) => `  - ${g}\n`).join("")}---\nText.\n`);
  return to;
};
const record = (name: string, source = EXAMPLE) => {
  const c = checkPack(join(packsDir(), name)); if (!c.ok) throw new Error(JSON.stringify(c.faults));
  writeFileSync(join(packsDir(), `${name}.json`), JSON.stringify({ name, version: "1.0.0", source, commit: null, digest: c.pack.digest, hooks_ok: false, accepted_at: 1 }));
};
const installBoth = () => { cpSync(EXAMPLE, join(packsDir(), "web-feature"), { recursive: true }); record("web-feature"); make(join(packsDir(), "release-docs"), "release-docs", DOCS); record("release-docs"); };
/** A git repository that the address `HOST/<name>.git` leads to. */
const repo = (name: string, fill: (to: string) => void) => {
  const at = join(tmp, `${name}.git`); fill(at);
  for (const a of [["init", "-q"], ["add", "."], ["commit", "-qm", "one"]]) { const r = Bun.spawnSync(["git", "-C", at, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a]); if (r.exitCode) throw new Error(r.stderr.toString()); }
  return `${HOST}${name}.git`;
};
const list = (sources: unknown) => { mkdirSync(dir("config"), { recursive: true }); writeFileSync(LIST, typeof sources === "string" ? sources : JSON.stringify(sources)); };
const names = (q: string) => findPacks(q).packs.map((p) => p.card.name);

const before = process.env.GIT_CONFIG_GLOBAL;
writeFileSync(join(tmp, "gitconfig"), `[url "file://${tmp}/"]\n\tinsteadOf = ${HOST}\n`); process.env.GIT_CONFIG_GLOBAL = join(tmp, "gitconfig"); git.protocols = "https:ssh:file";
afterAll(() => {
  if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = before; git.protocols = "https:ssh";
  for (const d of [tmp, packsDir(), LIST]) rmSync(d, { recursive: true, force: true });
});
beforeEach(() => { useDatabase(new Database(":memory:")); rmSync(packsDir(), { recursive: true, force: true }); rmSync(LIST, { force: true }); mkdirSync(packsDir(), { recursive: true }); });

describe("the team for a task", () => {
  beforeEach(installBoth);
  for (const [task, pack] of [
    ["Add a settings page to the web app.", "web-feature"], ["Build a contact form for the marketing website", "web-feature"], ["Please change how the login screen of the website looks", "web-feature"],
    ["I want a page on the website where people can book a table. It sends a mail.", "web-feature"], ["Build a frontend component that shows a chart", "web-feature"],
    ["Write the release notes for version 2.4", "release-docs"], ["Update the changelog of the parser library", "release-docs"],
  ] as const) test(`${pack}: ${task}`, () => { expect(pickTeam(task)).toMatchObject({ pack, flow: "build" }); });

  for (const task of [
    "Move the database to a new server", "Find out why the nightly backup fails", "Compare three laptops and recommend one", // another area
    "Add an API route that returns the invoices", "Make the build of the project faster", "Add a check to the work of the second agent", // only common words
    "Print the page", "Translate the form", "Write a note to the team", "Add a page", // one word is not enough
    "Deploy the web app to the staging server", "Check the web app for security holes", "Build a small web server from an idea",
    "Summarise the web page about taxes", "Deploy the page cache to the web server", "Translate the release notes into French", "Read the guide of the library and install it", // the words fit, the work does not
    "Make a list of web pages that link to us", "Create a report on web form conversion", "Update the README with a page about the frontend", "Add a job that checks a screen of the website", "Add a test for the web form", // the thing that is made is not one of the team
    "Add a save button to the notes page of the web app", // a miss that we accept: good_at names no button
    "Build a web traffic report of the website", // one word in two forms
    "Add a form to the admin tool of the warehouse. The web team tests it.", // the second word is not in what is asked
    "Create a nightly backup of the database. Show the result later on a page of the web app.", // the fit is not in what is asked
    "", "   ", "the a of and", "???",
  ]) test(`none: ${task || "(empty)"}`, () => { expect(pickTeam(task)).toBeNull(); });

  test("why names the words of the task", () => { const p = pickTeam("Add a settings page to the web app.")!; expect(p.why).toBe('"page", "web"'); expect(p.score).toBeGreaterThan(0); });
  test("the best team wins, not the first one", () => {
    make(join(packsDir(), "a-web"), "a-web", ["add a page to a web app"]); record("a-web");
    expect(pickTeam("Add a page with a form to the web app")!.pack).toBe("web-feature");
  });
  test("a team that changed after the install, or has no record, is not picked", () => {
    writeFileSync(join(packsDir(), "web-feature/types/builder/rules.md"), "x"); expect(pickTeam("Add a settings page to the web app.")).toBeNull();
    rmSync(join(packsDir(), "release-docs.json")); expect(pickTeam("Write the release notes for version 2.4")).toBeNull();
  });
  test("a team with two flows: the flow whose text fits, else the first one", () => {
    const at = join(packsDir(), "web-feature"), one = readFileSync(join(at, "flows/build.yaml"), "utf8");
    writeFileSync(join(at, "flows/restyle.yaml"), one.replace(/^name:.*$/m, "name: restyle").replace(/^description:.*$/m, "description: New colours for a page that exists.")); record("web-feature");
    expect(pickTeam("Change a page with the old colours in the web app")!.flow).toBe("restyle"); expect(pickTeam("Add a form to the web app")!.flow).toBe("build");
  });
  test("no pack is installed: no team", () => { rmSync(packsDir(), { recursive: true, force: true }); expect(pickTeam("Add a settings page to the web app.")).toBeNull(); });
});

describe("the matcher", () => {
  const card = (name: string, good_at: string[], description = "x"): PackCard => ({ name, version: "1.0.0", description, good_at, flows: ["build"], needs: { servers: [], skills: [], programs: [] }, source: "/x", installed: false });
  const cards = [card("docs", DOCS, "Writes texts about payments."), card("web-feature", ["add a page or a form to a web app"])];
  const found = (q: string) => matchCards(q, cards).map((m) => m.card.name);
  test("an area is one or two words, and one of them is enough", () => { expect(found("web")).toEqual(["web-feature"]); expect(found("web development")).toEqual(["web-feature"]); expect(found("Changelogs")).toEqual(["docs"]); });
  test("the description and the name count for an area", () => { expect(found("payments")).toEqual(["docs"]); expect(found("docs")).toEqual(["docs"]); });
  test("a task needs two words from good_at", () => { expect(found("send the payments report by web mail")).toEqual([]); expect(found("a form for the page of the customers")).toEqual(["web-feature"]); });
  test("best first, and no fit is not in the list", () => { expect(found("a page with the release notes of a version")).toEqual(["docs"]); expect(matchCards("gardening", cards)).toEqual([]); expect(matchCards("", cards)).toEqual([]); });
  test("a long text stays fast", () => { const t = performance.now(); matchCards("page web a ".repeat(50_000), cards); expect(performance.now() - t).toBeLessThan(1000); });
});

describe("the list of pack repositories", () => {
  test("no list: nothing is read, and the search still shows the installed packs", async () => {
    installBoth(); expect(await refreshCatalog()).toEqual({ read: 0, errors: [] });
    const f = findPacks("web form"); expect(f.errors).toEqual([]); expect(f.packs).toMatchObject([{ card: { name: "web-feature", installed: true, source: EXAMPLE, flows: ["build"] } }]); expect(f.packs[0]!.why).toContain("form");
  });
  test("one area finds an installed and a not installed pack", async () => {
    installBoth(); const s = repo("shop", (to) => make(to, "web-shop", ["add a product page to a web shop"])); list([s]);
    expect(await refreshCatalog()).toEqual({ read: 1, errors: [] });
    const { packs } = findPacks("a web page"); expect(packs.map((p) => [p.card.name, p.card.installed, p.card.source])).toEqual([["web-feature", true, EXAMPLE], ["web-shop", false, s]]);
  });
  test("a pack in both is shown once, as installed", async () => {
    installBoth(); list([repo("same", (to) => cpSync(EXAMPLE, to, { recursive: true })), EXAMPLE]); expect((await refreshCatalog()).read).toBe(2);
    expect(findPacks("web page").packs.map((p) => [p.card.name, p.card.installed])).toEqual([["web-feature", true]]);
  });
  test("the search makes no network call, and refresh leaves no copy", async () => {
    const copies = () => readdirSync(tmpdir()).filter((f) => f.startsWith("agentnet-pack-")), had = copies();
    const s = repo("gone", (to) => make(to, "web-gone", ["add a page to a web app"])); list([s]); await refreshCatalog(); expect(copies()).toEqual(had);
    rmSync(join(tmp, "gone.git"), { recursive: true }); const spawn = spyOn(Bun, "spawn"), net = spyOn(globalThis, "fetch");
    try { expect(names("web page")).toEqual(["web-gone"]); expect(spawn).not.toHaveBeenCalled(); expect(net).not.toHaveBeenCalled(); } finally { spawn.mockRestore(); net.mockRestore(); }
  });
  test("a bad pack, a repository that is not there and a wrong address are error lines, and the search goes on", async () => {
    const good = repo("good", (to) => make(to, "web-good", ["add a page to a web app"])), bad = repo("bad", (to) => { make(to, "web-bad", ["add a page to a web app"]); writeFileSync(join(to, "types/builder/setup.json"), '{"account":"main"}'); });
    list([bad, `${HOST}none.git`, "ext::sh -c id", good]); const r = await refreshCatalog(); expect(r.read).toBe(1); expect(r.errors.map((e) => e.source)).toEqual([bad, `${HOST}none.git`, "ext::sh -c id"]);
    expect(r.errors[0]!.error).toContain("account"); expect(findPacks("web page")).toMatchObject({ packs: [{ card: { name: "web-good" } }], errors: r.errors });
  });
  test("a source that left the list, or came to it after the last refresh", async () => {
    const a = repo("a", (to) => make(to, "web-a", ["add a page to a web app"])); list([a]); await refreshCatalog(); list([]); expect(findPacks("web page")).toEqual({ packs: [], errors: [] });
    list([a, EXAMPLE]); const f = findPacks("web page"); expect(f.packs.map((p) => p.card.name)).toEqual(["web-a"]); expect(f.errors).toMatchObject([{ source: EXAMPLE }]); expect(f.errors[0]!.error).toContain("agentnet team refresh");
  });
  test("a broken list gives an error line, not a failed search", async () => {
    installBoth(); for (const l of ["{", '{"a":1}', [7]]) { list(l); for (const e of [findPacks("web page").errors, (await refreshCatalog()).errors]) expect(e).toMatchObject([{ source: LIST }]); expect(names("web page")).toEqual(["web-feature"]); }
  });
  test("a repository that went bad loses its card", async () => {
    const at = make(join(tmp, "turns"), "web-turns", ["add a page to a web app"]); list([at]); await refreshCatalog(); expect(names("web page")).toEqual(["web-turns"]);
    rmSync(join(at, "flows"), { recursive: true }); expect((await refreshCatalog()).errors).toHaveLength(1); expect(names("web page")).toEqual([]); expect(existsSync(at)).toBe(true);
  });
});
