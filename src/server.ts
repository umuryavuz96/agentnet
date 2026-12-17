import { Hono } from "hono";
import { held, watchLoop } from "./core/slowLog";
import { startOwnedGc } from "./net/owned";
import { HOST, PORT, ROOT, VERSION, VERSION_TEXT } from "./core/config";
import { recordLaunch } from "./update/launch";
import { problem, requireAuth, tracing, type Env } from "./core/http";
import { logEvent } from "./core/logger";
import { bindOk, rootOnly } from "./core/access";
import { ensureSecrets, houseFlags, newLoginCode, sessionCount } from "./core/auth";
import { ownerPaths } from "./core/paths";
import { startReviewTimer } from "./net/finish";
import { startIdleEpicTimer } from "./net/idleEpic";
import { startOwnerTimer } from "./net/ownerAsks";
import { wireOwnerLearning } from "./net/ownerLearn";
import { ownerCaller } from "./net/ownerCaller";
import { registerLineHandlers } from "./net/lines";
import { accountRoutes } from "./net/accounts";
import { gatewayRoute } from "./net/connections/gateway";
import { callbackRoute, startConnectionCheck } from "./net/connections/oauth";
import { connectionRoutes } from "./net/connections/routes";
import { catalogRoutes } from "./net/catalog/routes";
import { browserRoutes } from "./net/browser/routes";
import { joinRoutes } from "./net/browser/joinRoutes";
import { browserGate, type BrowserGate } from "./net/browser/gate";
import { setupBrowserGrants } from "./net/browser/join";
import { noticeAddress } from "./net/browser/signin";
import { setupGrants } from "./net/connections/grants";
import { pairOpenRoutes, pairPanelRoutes } from "./net/pair";
import { loginApiRoutes, loginPageRoute } from "./net/login";
import { healthRoute, logDeprecations } from "./net/health";
import { isPanelWrite, toLegacy } from "./net/mount";
import { agentnetTeamPanelRoutes } from "./net/teamRoutes";
import { agentnetRoutes, agentnetPanelSendRoute, agentPath, trailsPanelRoute, resolveTo } from "./net/routes";
import { isDirector } from "./net/roles";
import { closeStaleTeams, migrateLeads } from "./net/teams";
import { nameLeadTeams } from "./net/teamNames";
import { trailStatsRoute } from "./net/trailStats";
import { agentnetStreamRoutes } from "./net/stream";
import { worksRoutes } from "./net/works/routes";
import { workPageRoute } from "./net/works/goalPanel";
import { resumeMarking } from "./net/works/picturesRoutes";
import { agentnetUsageRoutes } from "./net/usage";
import { providerUsageRoutes } from "./net/providerUsage";
import { startLiveness } from "./net/liveness";
import { startAgeOut } from "./net/ageout";
import { startStartAsks } from "./net/startAsk";
import { summaryRoute } from "./net/summary";
import { bgjobRoutes } from "./net/bgjobs";
import { arsenalRoutes } from "./net/arsenal";
import { brainsRoutes } from "./net/brainsPanel";
import { libraryRoutes } from "./net/libraryPanel";
import { standingRoutes } from "./net/standingPanel";
import { evalsRoutes } from "./net/evals";
import { routingRoutes } from "./net/routing";
import { compactRoutes } from "./net/compact";
import { thinkingRoutes } from "./runtime/thinking";
import { hooksRoutes } from "./net/hooks";
import { webRoutes } from "./net/web";
import { ownerChatRoutes } from "./net/ownerChat";
import { chatImageRoutes } from "./net/chatImages";
import { chatFileRoutes } from "./net/chatFiles";
import { chatRefRoutes } from "./net/chatRefs";
import { commitRoutes } from "./net/commits";
import { linkRoutes } from "./net/linkMeta";
import { avatarRoutes } from "./net/avatars";
import { agentnetWindowRoutes, healRootSession, startSessionReaper } from "./net/windows";
import { sweepStaleSockets } from "./runtime/tmuxBin";
import { agentControlRoutes } from "./net/controls";
import { scheduleRoutes } from "./net/scheduleRoutes";
import { startSchedules } from "./net/schedules";
import { eventRoutes, planeWebhookRoute } from "./net/eventRoutes";
import { proofPanelRoutes } from "./net/proofPanel";
import { currentRules, handle, startEvents } from "./net/events";
import { startGithubPoller } from "./net/eventSources";
import { packRoutes } from "./packs/installRoutes";
import { flowRoutes } from "./packs/flowRoutes";
import { matchRoutes } from "./packs/matchRoutes";
import { startFlows } from "./packs/flows";
import { startUpdateTimers, updateRoutes } from "./net/update";
import { checksPanelRoutes } from "./net/checksPanel";
import { mapPanelRoutes } from "./net/mapPanel";
import { asksPanelRoutes } from "./net/asksPanel";
import { linesPanelRoutes } from "./net/linesView";
import { directorRoutes, startAuthWatch } from "./net/director";
import { setupRoutes } from "./net/setup";
import { importRoutes, restartStanding } from "./net/agent-import";
import { repoRoutes } from "./net/repos";
import { setupMoveRoutes } from "./net/setupMoveRoutes";
import { postUpdateRoutes, runPostUpdate } from "./net/postUpdate";
import { upgradeLayout } from "./net/layoutUpgrade";
import { upgradeAccountTokens } from "./net/accounts";
import { adoptRoutes } from "./net/adopt";
import { snapshotDiscipline } from "./net/scores";
import { metricsRoute } from "./net/metrics";
import { workMetricsRoutes } from "./net/artifacts/metrics";
import { planeCommentRoutes } from "./net/artifacts/plane";
import { bootSweep, markOwnSessions } from "./net/sweep";
import { startChannelWatch } from "./net/channelWatch";
import { startInbound } from "./net/connections/inbound";
import { ownerPush } from "./net/ownerPlugin";
import { releaseOwnerHold } from "./net/routes";
import { startNeedsWatch } from "./net/needs";
import { startSleep } from "./net/sleep";
import { startPluginMove } from "./net/pluginMove";
import { startVersionMove } from "./net/pluginStale";
import "./net/providerStart"; // registers the nudge for an idle agent whose adapter delivers mail by hooks
import { backfillLaunch } from "./net/launchBackfill";

export function buildApp(): Hono<Env> {
  ensureSecrets(); // run/ 0700, root.token + panel.token 0600
  const app = new Hono<Env>();
  app.use("*", async (c, next) => { c.header("Agentnet-Api", "1"); await next(); }); // set before next: Hono copies it onto json, body and SSE responses
  app.use("*", tracing);
  healthRoute(app); pairOpenRoutes(app); // open: the pairing app has no credential yet
  planeWebhookRoute(app); // open: Plane signs each call (HMAC), it has no panel credential
  const api = new Hono<Env>();
  api.use("*", ownerCaller); // an agent's session never acts with the owner's credential
  api.use("*", requireAuth(agentPath));
  api.use("*", (c, next) => (isPanelWrite(c.req.method, c.req.path) ? rootOnly(c, next) : next())); // panel writes: loopback or the root token
  // Page routes before agentnetRoutes, as in the original server.
  agentnetStreamRoutes(api); worksRoutes(api); agentnetUsageRoutes(api); providerUsageRoutes(api); agentnetPanelSendRoute(api); standingRoutes(api); agentnetTeamPanelRoutes(api); // standingRoutes first: its POST /standing hands {on} on to the switch
  trailsPanelRoute(api); trailStatsRoute(api); agentnetWindowRoutes(api); ownerChatRoutes(api); chatImageRoutes(api); chatFileRoutes(api); chatRefRoutes(api); commitRoutes(api); linkRoutes(api); avatarRoutes(api); agentControlRoutes(api); scheduleRoutes(api); eventRoutes(api); proofPanelRoutes(api); matchRoutes(api); packRoutes(api); flowRoutes(api); checksPanelRoutes(api); mapPanelRoutes(api); asksPanelRoutes(api); linesPanelRoutes(api); metricsRoute(api); workMetricsRoutes(api); planeCommentRoutes(api);
  summaryRoute(api); bgjobRoutes(api); arsenalRoutes(api); brainsRoutes(api); libraryRoutes(api); evalsRoutes(api); routingRoutes(api); compactRoutes(api); thinkingRoutes(api); hooksRoutes(api); updateRoutes(api); directorRoutes(api); setupRoutes(api); repoRoutes(api); postUpdateRoutes(api); setupMoveRoutes(api);
  // Adopt and import are off (G901): the director always runs in its own folder and nothing of ~/.claude is copied. The code stays behind a hidden switch.
  if (process.env.AGENTNET_ADOPT === "on") { adoptRoutes(api); importRoutes(api); }
  loginApiRoutes(api); accountRoutes(api); connectionRoutes(api, setupGrants); catalogRoutes(api); browserRoutes(api); joinRoutes(api); pairPanelRoutes(api);
  agentnetRoutes(api);
  app.route("/api/v1", api);
  loginPageRoute(app);
  callbackRoute(app); gatewayRoute(app, setupGrants); // before the SPA fallback
  workPageRoute(app); // before the SPA fallback
  webRoutes(app);
  app.notFound((c) => problem(c, 404, "Not Found", "no such route"));
  return app;
}

/** The Bun fetch handler: rewrite /v1/* to the legacy path, then hand the request to Hono with the Bun server as env. The agents'
 *  browser line (`gate`, /browsers/<name>/cdp) is a WebSocket: it goes to the gate first, which upgrades it on the Bun server. */
export function makeFetch(app: Hono<Env>, gate?: Pick<BrowserGate, "fetch">) {
  return (req: Request, server?: unknown) => {
    const line = gate?.fetch(req, server);
    if (line) return line as Promise<Response>; // undefined after an upgrade: Bun then answers with the WebSocket
    const u = new URL(req.url), legacy = toLegacy(u.pathname);
    const orig = req;
    if (legacy) { u.pathname = legacy; req = new Request(u, req); }
    // requestIP needs the original Request object, not the rewritten copy
    const s = server as { requestIP?: (r: Request) => unknown } | undefined;
    const env = s?.requestIP ? { requestIP: () => s.requestIP!(orig) } : server;
    return app.fetch(req, env);
  };
}

if (import.meta.main) {
  if (!bindOk(HOST)) { console.error(`agentnet: refusing to listen on ${HOST}. Use 127.0.0.1 or one LAN or tailnet address (AGENTNET_HOST).`); process.exit(2); }
  const app = buildApp();
  const gate = browserGate(setupBrowserGrants); // before any browser starts: every start goes through the way out, with the lists from the setups
  gate.onLanded((browser, url) => { void noticeAddress(browser, url).catch((e) => logEvent("warn", "browser address not checked", { browser, error: (e as Error).name })); }); // a lost sign-in
  Bun.serve({ hostname: HOST, port: PORT, fetch: makeFetch(app, gate), websocket: gate.websocket, idleTimeout: 0 }); // idleTimeout 0: SSE and 25 s long-polls
  try { recordLaunch(ROOT, { version: VERSION }); } catch (e) { logEvent("warn", "server-launch.json not written", { error: String(e) }); }
  try { const n = closeStaleTeams((x) => isDirector(resolveTo(x))).length; if (n) logEvent("info", "boot: stale team members moved to past", { teams: n }); } catch (e) { logEvent("warn", "stale team sweep failed", { error: String(e) }); } // data from before members left on despawn
  try { migrateLeads(); } catch (e) { logEvent("warn", "lead flag migration failed", { error: String(e) }); } // after the sweep: agents.lead follows teams.lead
  try { const n = nameLeadTeams(); if (n) logEvent("info", "boot: lead teams named after their epic", { teams: n }); } catch (e) { logEvent("warn", "lead team naming failed", { error: String(e) }); } // names only, never ids
  try { markOwnSessions(); } catch (e) { logEvent("warn", "boot session mark failed", { error: String(e) }); } // sessions from before the mark: before any stop path
  try { bootSweep(); } catch (e) { logEvent("warn", "boot sweep failed", { error: String(e) }); } // retired agents' leftover sessions
  try { const { DEFAULT_PROVIDER, runtimeFor } = await import("./runtime"), { db } = await import("./core/db"); for (const r of db().query("SELECT id, name FROM agents WHERE provider != ? AND archived_at IS NULL").all(DEFAULT_PROVIDER) as { id: string; name: string }[]) if (!runtimeFor(r.id).caps.process) void runtimeFor(r.id).restart(r.name, { by: "boot" }); } catch (e) { logEvent("warn", "boot start of in-server agents failed", { error: String(e) }); } // an adapter with no process (api) runs inside this server; one with a process keeps it across a restart: its loops start again
  try { const n = backfillLaunch().length; if (n) logEvent("info", "boot: launch records read from live processes", { agents: n }); } catch (e) { logEvent("warn", "launch backfill failed", { error: String(e) }); } // spec 3.6: before liveness marks any gone
  try { const n = resumeMarking(); if (n) logEvent("info", "boot: unmarked frames queued for marking", { frames: n }); } catch (e) { logEvent("warn", "boot marking resume failed", { error: String(e) }); } // a restart ends a marking call in flight
  try { runPostUpdate(); } catch (e) { logEvent("warn", "post-update step failed", { error: String(e) }); } // once ever, before the standing agents restart (docs/director.md)
  try { upgradeLayout(); } catch (e) { logEvent("warn", "layout upgrade failed", { error: String(e) }); } // once ever: backup, data folders, marker (G1087)
  try { upgradeAccountTokens(); } catch (e) { logEvent("warn", "account token move failed", { error: (e as Error).name }); } // macOS: old token files into the keychain, before agents start (AGENT-1311)
  restartStanding().catch((e) => logEvent("warn", "standing restart failed", { error: String(e) })); // before liveness marks them gone
  watchLoop(); // names what holds the loop (core/slowLog.ts)
  startLiveness(); startStartAsks(); startSleep(); startPluginMove(); startVersionMove(); startChannelWatch(); startInbound((agent, text, nonce) => { ownerPush(agent, { nonce, text, at: Date.now() }); releaseOwnerHold(agent); }); startNeedsWatch(); startSchedules(); startEvents(); startGithubPoller(currentRules, handle); startFlows(); startAgeOut(); startSessionReaper(); startReviewTimer(); startIdleEpicTimer(); wireOwnerLearning(); startOwnerTimer(); void registerLineHandlers(); try { healRootSession(); sweepStaleSockets(); } catch { /* no tmux */ } startUpdateTimers(); startAuthWatch(); startOwnedGc(); startConnectionCheck();
  // Daily discipline snapshot (docs/task-discipline.md A3): now, then hourly; the line of today is replaced, earlier days are filled once.
  const snap = () => { try { held("tick discipline", () => snapshotDiscipline()); } catch (e) { logEvent("warn", "discipline snapshot failed", { error: String(e) }); } };
  setTimeout(snap, 15_000); setInterval(snap, 3600_000);
  // A terminal plugin the owner installed from Settings follows the app (new version, moved folder); it never installs one by itself.
  if (process.env.AGENTNET_PLUGIN_SYNC !== "0") setTimeout(() => { void import("./runtime/pluginInstall").then((m) => m.syncPluginInstall()).catch((e) => logEvent("warn", "terminal plugin sync failed", { error: String(e) })); }, 30_000).unref?.();
  logEvent("info", "agentnet listening", { host: HOST, port: PORT, version: VERSION_TEXT });
  console.log(`agentnet ${VERSION_TEXT} on http://${HOST}:${PORT}`);
  const owned = ownerPaths(); // writes outside the home happen only where the owner pointed an env var
  if (owned.length) { const list = owned.map((o) => `${o.env}=${o.path}`).join(", "); logEvent("info", "owner-chosen paths outside the home", { paths: list }); console.log(`agentnet: owner-chosen paths outside its folder: ${list}`); }
  for (const f of houseFlags()) { logEvent("warn", `house flag ${f}: loopback trust is on`, { flag: f }); console.warn(`agentnet: house flag ${f} is on`); }
  logDeprecations();
  if (sessionCount() === 0) { // first start: a fresh login link (one use, 60 s); later links come from `agentnet login`
    const link = `http://${HOST.includes(":") ? `[${HOST}]` : HOST}:${PORT}/login?code=${newLoginCode()}`;
    logEvent("info", "login link (one use, 60 s)", { url: link });
    console.log(`agentnet: sign in at ${link}`);
  }
}
