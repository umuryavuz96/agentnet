#!/usr/bin/env node
// Live checks of Sidekick build B3 (docs/plans/sidekick-architecture.md 10) on the running service's page:
//   A13 status-sync  discard a draft: within 1 s the chat chip, the header chip and the panel header say the same status
//                    (Discarded), and the panel is gone.
//   A18 legacy-card  an old chat with a stored `draft` block draws the flat card: its caption, no buttons.
//
//   node scripts/verify/sidekick-status.mjs open  [--url U] [--agent NAME] [--kind text]  opens a draft as that agent, prints its chip
//   node scripts/verify/sidekick-status.mjs check --id N [--url U] [--agent NAME] [--out DIR]
//   node scripts/verify/sidekick-status.mjs tour  [--url U] [--agent NAME] --out DIR       one draft through every status, a shot each
//
// `open` and `tour` act as the agent through its own token (AGENTNET_TOKEN_FILE, or --token-file), the way the work_draft tool
// does, so they touch only that agent's own drafts; owner moves go through the panel routes the page uses. `check` needs the
// draft's chip (`:ref[...]`, printed by `open`) and one stored ```ui draft block in that agent's chat: the agent writes both in a
// reply before the check runs. 1920x1080, dark, headless Chrome. Exit code 1 when a check fails.
// Playwright: set PLAYWRIGHT to the package's folder when it is not installed here.
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";

const args = process.argv.slice(2), cmd = args[0];
const opt = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const BASE = opt("--url", "http://127.0.0.1:3096"), AGENT = opt("--agent", process.env.AGENTNET_AGENT ?? "web-dev-6"), OUT = opt("--out", null);
const TOKEN_FILE = opt("--token-file", process.env.AGENTNET_TOKEN_FILE ?? `${homedir()}/.local/share/agentnet/agents/${AGENT}/token`);
const SYNC_MS = 1000;
// the page's hooks: the chat chip is web/src/components/chat/workChip.ts; the shell's are the panel's (Sidekick B2)
const SEL = {
  chatChip: (id) => `.cx-ref[data-work="${id}"]`,
  headChip: (id) => `[data-work-chip="${id}"]`,
  panel: "[data-sidekick]",
  pill: "[data-sidekick] [data-status-pill]",
  more: "[data-sidekick-more]",
  discard: '[role=menu] [role=menuitem]:has-text("Discard draft")',
  legacy: '[data-legacy="draft"]',
};

const agentCall = async (body) => {
  const r = await fetch(`${BASE}/api/v1/agentnet/works/draft`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${readFileSync(TOKEN_FILE, "utf8").trim()}` }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`work_draft ${body.op}: ${r.status} ${j.detail ?? ""}`);
  return j;
};
const ownerCall = async (path, method = "GET", body) => {
  const r = await fetch(`${BASE}/api/v1/agentnet-panel/works/${path}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${j.detail ?? ""}`);
  return j;
};
const KIND_FIX = {
  text: { kind: "text", title: "Release note (verify)", body: "Version 2 is out. It starts twice as fast.", meta: { format: "message", to: "Sam" } },
  tickets: { kind: "tickets", title: "Sign-in tickets (verify)", items: [{ id: "t1", title: "Add the sign-in page", type: "story", points: 3 }, { id: "t2", title: "Keep the session for 30 days", type: "task" }] },
  checklist: { kind: "checklist", title: "Release checks (verify)", items: [{ id: "c1", text: "Tests pass", done: true }, { id: "c2", text: "Shots at 1920" }] },
  table: { kind: "table", title: "Ports (verify)", meta: { columns: ["Service", "Port"] }, items: [{ id: "r1", cells: ["web", "4100"] }, { id: "r2", cells: ["api", "3096"] }] },
  review: { kind: "review", title: "Review of the sign-in change (verify)", meta: { pr: "https://github.com/acme/api/pull/286", what: "A sign-in page.", why: "Nobody can sign in.", suggested: "comment" },
    items: [{ id: "f1", kind: "bug", text: "The session is never refreshed.", file: "src/auth.ts", line: 41 }, { id: "f2", kind: "nit", text: "`ok` could be `signedIn`.", file: "src/auth.ts", line: 12 }],
    actions: [{ id: "comment", label: "Comment", primary: true }, { id: "changes", label: "Request changes" }, { id: "approve", label: "Approve" }, { id: "skip", label: "Skip" }] },
};
const open = (kind = "text") => agentCall({ op: "open", ...KIND_FIX[kind], ready: true });

async function browser() {
  const require = createRequire(import.meta.url);
  const { chromium } = require(process.env.PLAYWRIGHT ?? (existsSync(`${homedir()}/scripts/node_modules/playwright`) ? `${homedir()}/scripts/node_modules/playwright` : "playwright"));
  const b = await chromium.launch({ channel: "chrome", headless: true });
  const page = await b.newPage({ viewport: { width: 1920, height: 1080 }, colorScheme: "dark", reducedMotion: "no-preference" });
  return { b, page };
}
const chatUrl = (id) => `${BASE}/#/agents?chat=${encodeURIComponent(AGENT)}&mode=panel${id ? `&work=${id}` : ""}`;
/** The three statuses the owner sees for work `id`, read in one frame. */
const statuses = (page, id) => page.evaluate(({ s, id }) => {
  const q = (sel) => document.querySelector(sel);
  const chat = q(s.chatChip.replace("ID", id)), head = q(s.headChip.replace("ID", id)), pill = q(s.pill), panel = q(s.panel);
  return { chat: chat?.dataset.status ?? null, chatText: chat?.querySelector(".cx-ws")?.textContent ?? null, head: head?.dataset.status ?? null, pill: pill?.dataset.status ?? null, pillText: pill?.querySelector(".on")?.textContent?.trim() ?? null, panel: !!panel && panel.getClientRects().length > 0 };
}, { s: { chatChip: SEL.chatChip("ID"), headChip: SEL.headChip("ID"), pill: SEL.pill, panel: SEL.panel }, id: String(id) });
const shot = async (page, name) => { if (!OUT) return; mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: `${OUT}/${name}.png` }); console.log(`shot ${OUT}/${name}.png`); };

async function check(id) {
  const { b, page } = await browser();
  let fail = 0;
  try {
    await page.goto(chatUrl(id));
    await page.waitForSelector(SEL.chatChip(id), { timeout: 15000 });
    await page.waitForSelector(SEL.pill, { timeout: 15000 });
    const before = await statuses(page, id);
    console.log("before", JSON.stringify(before));
    await shot(page, "status-before");
    // A13: discard from the panel's menu; all three must say the same within 1 s and the panel must be gone
    await page.click(SEL.more);
    await page.locator(SEL.discard).click({ force: true }); // the menu re-renders while the chat streams; force skips the stability wait
    const t0 = Date.now();
    let now = before;
    while (Date.now() - t0 < SYNC_MS + 500) {
      now = await statuses(page, id);
      if (now.chat === "closed" && now.head === "closed" && !now.panel) break;
      await page.waitForTimeout(50);
    }
    const ms = Date.now() - t0;
    console.log("after", JSON.stringify(now), `${ms} ms`);
    await shot(page, "status-after-discard");
    const same = before.chat === before.head && before.head === before.pill;
    if (same && now.chat === "closed" && now.head === "closed" && !now.panel && ms <= SYNC_MS) console.log(`PASS status-sync (${ms} ms; before ${before.chat} on all three; after closed "${now.chatText}" on chat and header, panel gone)`);
    else { fail++; console.log(`FAIL status-sync (same before: ${same}; after ${JSON.stringify(now)}; ${ms} ms)`); }

    // A18: the stored draft block draws flat: caption, no buttons
    const legacy = await page.evaluate((sel) => [...document.querySelectorAll(sel)].map((el) => ({ caption: el.textContent?.includes("Draft from before Sidekick") ?? false, buttons: el.querySelectorAll("button,[role=button]").length })), SEL.legacy);
    if (legacy.length) await page.locator(SEL.legacy).first().scrollIntoViewIfNeeded();
    await shot(page, "legacy-card");
    if (legacy.length && legacy.every((l) => l.caption && l.buttons === 0)) console.log(`PASS legacy-card (${legacy.length} old draft block(s): flat, captioned, 0 buttons)`);
    else { fail++; console.log(`FAIL legacy-card (${JSON.stringify(legacy)})`); }
  } finally { await b.close(); }
  process.exit(fail ? 1 : 0);
}

/** One draft of each kind in the panel, then one text draft through every status with its chip shot each time. */
async function tour() {
  if (!OUT) throw new Error("tour needs --out DIR");
  const ids = {}, chips = {};
  for (const k of Object.keys(KIND_FIX)) { const d = await open(k); ids[k] = d.id; chips[k] = d.chip; }
  console.log("opened", JSON.stringify(ids));
  console.log("chips (the agent writes them in a reply so the chat chip is on screen):", JSON.stringify(chips));
  const { b, page } = await browser();
  try {
    for (const [k, id] of Object.entries(ids)) {
      await page.goto(chatUrl(id)); await page.waitForSelector(SEL.panel, { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(600); await shot(page, `kind-${k}`);
    }
    const id = ids.text;
    const step = async (name, act) => { await act(); await page.goto(chatUrl(id)); await page.waitForTimeout(900); const s = await statuses(page, id); console.log(name, JSON.stringify(s)); await shot(page, `chip-${name}`); };
    await step("waiting", async () => {});
    await step("open", () => agentCall({ op: "update", id, body: "Version 2 is out. It starts twice as fast. Update now." }));
    await step("edited", () => ownerCall(`${id}/draft/body`, "PUT", { body: "Version 2 is out. It is twice as fast." }));
    await step("acting", async () => { await agentCall({ op: "get", id }); await ownerCall(`${id}/draft/action`, "POST", { action: "done" }); });
    await step("failed", () => agentCall({ op: "result", id, action: "done", state: "failed", note: "verify: a failed send" }));
    await step("closed", () => ownerCall(`${id}/draft/close`, "POST"));
    const d = await open("text");
    await ownerCall(`${d.id}/draft/action`, "POST", { action: "done" });
    await agentCall({ op: "result", id: d.id, action: "done", state: "done", note: "sent" });
    await page.goto(chatUrl(d.id)); await page.waitForTimeout(900); console.log("done", JSON.stringify(await statuses(page, d.id))); await shot(page, "chip-done");
  } finally { await b.close(); }
}

if (cmd === "open") { const d = await open(opt("--kind", "text")); console.log(JSON.stringify({ id: d.id, chip: d.chip, status: d.status })); }
else if (cmd === "check") await check(Number(opt("--id", "0")));
else if (cmd === "tour") await tour();
else { console.log("usage: sidekick-status.mjs open|check|tour (see the head of this file)"); process.exit(2); }
