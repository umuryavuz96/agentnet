// /v1/* paths are a URL rewrite in front of the existing handlers: one store, one waiters map, one auth rule.
/** The actions of a provider sign-in on the panel. ONE list: the route regex and V1_PATHS both read it, so a new action cannot miss one. */
export const PROVIDER_ACTIONS = ["start", "finish", "disconnect", "cancel", "code", "choice"] as const;
/** The per-agent panel actions that change state. ONE list: the route regex, V1_PATHS and isPanelWrite (root only) all read it, so a new write cannot be routed and left open to a non-root caller. */
export const AGENT_WRITE_ACTIONS = ["message", "open", "close", "stop", "resume", "despawn", "run-schedule", "prompt", "send-now", "cancel", "image", "mcp", "permission", "answer", "reload", "restart", "desired", "live-settings"] as const;
/** The per-agent panel actions that only read or have their own rule (never in isPanelWrite). */
export const AGENT_OTHER_ACTIONS = ["score", "tasks", "schedules", "feed", "file", "ref", "history", "loaded"] as const;
const AGENT_ACTIONS = [...AGENT_OTHER_ACTIONS, ...AGENT_WRITE_ACTIONS];
const A = "/api/v1/agentnet/";
const TEAM = "teams(?:/[a-z0-9-]+(?:/(?:archive|members|messages|tasks(?:/\\d+/(?:start|done|claim))?))?)?";
const RULES: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^\/v1\/agent\/(hello|bye|poll|ack|send|inbox|report|status|events|checks|gate|chat-guide|trail\/search)$/, (m) => A + m[1]],
  [/^\/v1\/agent\/(tasks(?:\/\d+\/(?:start|done))?)$/, (m) => A + m[1]],
  [/^\/v1\/agent\/(plan|jobs|steps(?:\/done|\/\d+\/drop)?)$/, (m) => A + m[1]],
  [/^\/v1\/agent\/(agents(?:\/[a-z0-9-]+(?:\/proof)?)?)$/, (m) => A + m[1]],
  [/^\/v1\/agent\/(refs\/[A-Za-z0-9]{12}|works\/(?:capture|graph|draft)|source-read)$/, (m) => A + m[1]],
  [new RegExp(`^/v1/agent/(${TEAM})$`), (m) => A + m[1]],
  [/^\/v1\/admin\/(spawn|plan-spawn|despawn|trail\/inject|adopt\/(?:facts|report|apply))$/, (m) => A + m[1]],
  [/^\/v1\/admin\/(agents\/[a-z0-9-]+\/(?:placement|launch|grade|asks\/\d+\/close))$/, (m) => A + m[1]],
  [/^\/v1\/panel\/projects((?:\/move|\/\d+\/(?:folders(?:\/remove)?|archive|epics)|\/epics\/\d+\/(?:assign|move))?)$/, (m) => "/api/v1/agentnet-panel/projects" + m[1]], // projects in the goal tree (works/projectPanel.ts)
  [/^\/v1\/admin\/(projects\/\d+\/(?:folders|archive|epics)|goals\/\d+\/(?:assign|project))$/, (m) => A + m[1]],
  [/^\/v1\/admin\/(agent-lines(?:\/[a-z0-9-]+)?)$/, (m) => A + m[1]],
  [/^\/v1\/panel\/lines((?:\/[a-z0-9-]+(?:\/[a-z0-9-]+\/[a-z]+|\/[a-z]+)?)?)$/, (m) => "/api/v1/agentnet-panel/lines" + m[1]],
  [/^\/v1\/panel\/(snapshot|stream|watch|usage|scores(?:\/grades)?|discipline|metrics|link|link-sites|avatar|hooks-live|terminal|windows\/close-all|plugin-stale\/reload|plugin-install(?:\/uninstall)?)$/, (m) => A + m[1]],
  [new RegExp(`^\\/v1\\/panel\\/(agents\\/[a-z0-9-]+\\/(?:${AGENT_ACTIONS.join("|")}))$`), (m) => A + m[1]],
  [/^\/v1\/panel\/agents\/([a-z0-9-]+)\/proof$/, (m) => `/api/v1/agentnet-panel/agents/${m[1]}/proof`], // the owner's session (proofPanel.ts); the agent path keeps its token rule
  [/^\/v1\/panel\/standing((?:\/[a-z0-9][a-z0-9-]{0,39}(?:\/(?:start|adopt))?)?)$/, (m) => "/api/v1/agentnet-panel/standing" + m[1]], // standing agents made from an identity (standing.ts)
  [/^\/v1\/panel\/identities\/([a-z0-9][a-z0-9-]{0,39})\/setup$/, (m) => `/api/v1/agentnet-panel/identities/${m[1]}/setup`],
  [/^\/v1\/panel\/base\/setup$/, () => "/api/v1/agentnet-panel/base/setup"], // the base: what every agent gets (standing.ts)
  [/^\/v1\/panel\/teams((?:\/[a-z0-9-]+(?:\/(?:archive|members|messages|tasks(?:\/\d+\/(?:start|done|claim))?))?)?)$/, (m) => "/api/v1/agentnet-panel/teams" + m[1]],
  [/^\/v1\/panel\/reviews((?:\/\d+(?:\/(?:verdict|summary|skip|reject|post|undo|finding(?:\/[^/]{1,60}(?:\/comment)?)?))?)?)$/, (m) => "/api/v1/agentnet-panel/reviews" + m[1]],
  [/^\/v1\/panel\/events((?:\/sources|\/test)?)$/, (m) => "/api/v1/agentnet-panel/events" + m[1]], // the events list and rule test (eventRoutes.ts)
  [/^\/v1\/panel\/schedules((?:\/preview|\/\d{1,15}(?:\/(?:pause|resume|run))?)?)$/, (m) => "/api/v1/agentnet-panel/schedules" + m[1]],
  [/^\/v1\/panel\/(packs(?:\/[a-z0-9][a-z0-9-]{0,39})?|flows(?:\/\d{1,15}(?:\/stop)?)?)$/, (m) => "/api/v1/agentnet-panel/" + m[1]], // team packs (src/packs)
  [/^\/v1\/panel\/checks((?:\/\d+\/(?:resolve|close))?)$/, (m) => "/api/v1/agentnet-panel/checks" + m[1]],
  [/^\/v1\/panel\/(goals(?:\/usage|\/\d+\/(?:missing|heart))?|goal-works(?:\/\d+(?:\/file)?)?|items\/\d+\/mark)$/, (m) => "/api/v1/agentnet-panel/" + m[1]],
  [/^\/v1\/panel\/(works(?:\/usage|\/drafts|\/suggestions\/\d+\/(?:yes|no|undo)|\/\d+(?:\/(?:items|merge|split|draft(?:\/(?:action|body|close|reopen))?|graph(?:\/approve)?|objects(?:\/check)?|pictures(?:\/offers|\/\d+(?:\/(?:image|pair\/(?:before|after)|compare|mark|capture|boxes(?:\/[^/]{1,200}(?:\/match)?)?))?)?))?)?|refs(?:\/[A-Za-z0-9]{12}(?:\/crop)?)?|projects\/sources)$/, (m) => "/api/v1/agentnet-panel/" + m[1]],
  [/^\/v1\/panel\/(works\/(?:[GgWw]\d+(?:\/tab\/[a-z]+|\/artifact\/\d+|\/state)?|unbound(?:\/\d+\/bind)?))$/, (m) => "/api/v1/agentnet-panel/" + m[1]],
  [/^\/v1\/panel\/((?:commits\/[^/]{1,80}|work-commits\/[^/]{1,20}))$/, (m) => A + m[1]],
  [/^\/v1\/panel\/trails\/(search|stats)$/, (m) => "/api/v1/trails/" + m[1]],
  [/^\/v1\/panel\/(bgjobs(?:\/[A-Za-z0-9._-]+(?:\/file)?)?)$/, (m) => "/api/v1/" + m[1]],
  [/^\/v1\/panel\/(arsenal(?:\/(?:agent|roles))?)$/, (m) => "/api/v1/" + m[1]],
  [/^\/v1\/panel\/brains(\/import|\/scan|\/accept|\/location|\/location\/remove)?$/, (m) => "/api/v1/brains" + (m[1] ?? "")],
  [/^\/v1\/panel\/setup-move\/(preview|offer|dismiss|apply|undo)$/, (m) => "/api/v1/setup-move/" + m[1]],
  [/^\/v1\/panel\/post-update(\/(?:dismiss|move-director))?$/, (m) => "/api/v1/post-update" + (m[1] ?? "")],
  [/^\/v1\/panel\/library((?:\/prompts(?:\/\d{1,9}(?:\/use)?)?|\/sources)?)$/, (m) => "/api/v1/library" + m[1]],
  [/^\/v1\/panel\/evals$/, () => "/api/v1/evals/summary"],
  [/^\/v1\/panel\/routing$/, () => "/api/v1/agent-routing"],
  [/^\/v1\/panel\/compact$/, () => "/api/v1/agent-compact"],
  [/^\/v1\/panel\/thinking$/, () => "/api/v1/agent-thinking"],
  [/^\/v1\/panel\/runtimes$/, () => "/api/v1/agentnet-panel/runtimes"], // the registry for the spawn dialog (mapPanel.ts)
  [/^\/v1\/panel\/map(\/(?:boss|spawn))?$/, (m) => "/api/v1/agentnet-panel/map" + (m[1] ?? "")],
  [/^\/v1\/panel\/stop-lines$/, () => "/api/v1/usage/stop-lines"],
  [/^\/v1\/(?:panel\/)?usage\/providers$/, () => "/api/v1/usage/providers"], // every provider's windows, request counter, tokens and cost (providerUsage.ts)
  [/^\/v1\/panel\/hooks((?:\/(?:nodes|stream|fires|rollback|templates|install-set|install|[A-Za-z0-9._:-]+\/enabled|[A-Za-z0-9._:-]+))?)$/, (m) => "/api/v1/agent-hooks" + m[1]],
  [/^\/v1\/panel\/update$/, () => "/api/v1/agent-update"],
  [/^\/v1\/panel\/update\/(check|run|stream)$/, (m) => "/api/v1/agent-update/" + m[1]],
  [/^\/v1\/panel\/director(\/(?:start|move|restart|pick-folder|reset|answer))?$/, (m) => "/api/v1/agent-director" + (m[1] ?? "")],
  [/^\/v1\/panel\/repos$/, () => "/api/v1/agent-repos"],
  [/^\/v1\/panel\/setup(\/install)?$/, (m) => "/api/v1/agent-setup" + (m[1] ?? "")],
  [/^\/v1\/panel\/adopt(\/(?:scan|cancel|plan|apply|rollback|clean))?$/, (m) => "/api/v1/agent-adopt" + (m[1] ?? "")],
  [/^\/v1\/panel\/summary$/, () => A + "summary"],
  [/^\/v1\/panel\/agent-import(\/(?:proposal|scan|cancel|decide|preview|apply|rollback|stream))?$/, (m) => "/api/v1/agent-import" + (m[1] ?? "")],
  [/^\/v1\/panel\/accounts(\/[a-z0-9-]{1,32})?$/, (m) => "/api/v1/accounts" + (m[1] ?? "")],
  [/^\/v1\/panel\/catalog\/(site-icons\/[a-z0-9.-]{4,100}|[a-z]{1,20}(?:\/refresh|\/logos\/[a-z0-9-]{1,28}\.svg|\/icons\/[a-z0-9-]{1,28}\.(?:svg|png)|\/[a-z0-9-]{1,28}\/(?:text|add))?)$/, (m) => "/api/v1/catalog/" + m[1]], // the public catalog (src/net/catalog)
  [/^\/v1\/panel\/connections\/(providers\/[a-z0-9-]{1,32}\/accounts(?:\/[a-z0-9-]{1,32})?)$/, (m) => "/api/v1/connections/" + m[1]],
  [new RegExp(`^\\/v1\\/panel\\/connections(\\/[a-z0-9-]{1,32}(?:\\/sign-in|\\/key)?|\\/return\\/probe|\\/providers\\/[a-z0-9-]{1,32}\\/(?:${PROVIDER_ACTIONS.join("|")}))?$`), (m) => "/api/v1/connections" + (m[1] ?? "")],
  [/^\/v1\/panel\/browsers(\/[a-z0-9-]{1,32}(?:\/(?:wake|sleep|resignin|sign-in(?:\/(?:done|cancel|picture|input))?|tabs(?:\/[A-Za-z0-9]{1,64}\/(?:picture|take|hand-back|input))?|agents\/[a-z0-9-]{1,64}\/(?:stop|allow)|services\/[a-z0-9.-]{1,253}))?)?$/, (m) => "/api/v1/browsers" + (m[1] ?? "")],
  [/^\/v1\/panel\/browsers\/([a-z0-9-]{1,32}\/services\/[A-Za-z0-9][A-Za-z0-9._-]{0,252}\/hosts\/(?:allow|no))$/, (m) => "/api/v1/browsers/" + m[1]],
  [/^\/v1\/panel\/browser-asks(\/[A-Za-z0-9-]{1,32}\/(?:allow|no))?$/, (m) => "/api/v1/browser-asks" + (m[1] ?? "")],
  [/^\/v1\/panel\/who\/agent\/([a-z0-9][a-z0-9-]{0,39})$/, (m) => `/api/v1/who/agent/${m[1]}`], // a standing agent's own file (browser/who.ts)
  [/^\/v1\/panel\/who(\/[a-z0-9][a-z0-9_-]{0,63})?$/, (m) => "/api/v1/who" + (m[1] ?? "")],
  [/^\/v1\/panel\/programs$/, () => "/api/v1/programs"], // the programs of library/servers.json (connections/programs.ts)
  [/^\/v1\/panel\/pair\/(requests|approve|deny)$/, (m) => "/api/v1/pair/" + m[1]],
  [/^\/v1\/panel\/devices(\/[A-Za-z0-9_-]{1,32})?$/, (m) => "/api/v1/pair/devices" + (m[1] ?? "")],
];

/** v1 path to legacy path, or null when it is not a v1 route (/v1/health is served directly and returns null here). */
export function toLegacy(path: string): string | null {
  for (const [re, to] of RULES) { const m = re.exec(path); if (m) return to(m); }
  return null;
}

/** Templated v1 paths, in this order. spec/openapi.yaml must list exactly these. */
export const V1_PATHS: string[] = [
  "/v1/health",
  ...["hello", "bye", "poll", "ack", "send", "inbox", "report", "status", "events", "gate", "chat-guide"].map((x) => `/v1/agent/${x}`),
  "/v1/agent/trail/search", "/v1/agent/checks",
  "/v1/agent/tasks", "/v1/agent/tasks/{id}/{op}",
  "/v1/agent/plan", "/v1/agent/steps", "/v1/agent/steps/done", "/v1/agent/steps/{n}/drop", "/v1/agent/jobs",
  "/v1/agent/agents", "/v1/agent/agents/{name}", "/v1/agent/agents/{name}/proof",
  "/v1/agent/teams", "/v1/agent/teams/{id}",
  ...["archive", "members", "messages", "tasks"].map((x) => `/v1/agent/teams/${"{id}"}/${x}`),
  "/v1/agent/teams/{id}/tasks/{tid}/{op}",
  "/v1/admin/spawn", "/v1/admin/plan-spawn", "/v1/admin/despawn", "/v1/admin/trail/inject", "/v1/admin/adopt/facts", "/v1/admin/adopt/report", "/v1/admin/adopt/apply", "/v1/admin/agents/{name}/placement", "/v1/admin/agents/{name}/launch", "/v1/admin/agents/{name}/grade", "/v1/admin/agents/{name}/asks/{msg}/close", "/v1/admin/agent-lines", "/v1/admin/agent-lines/{line}",
  "/v1/panel/projects", "/v1/panel/projects/move", "/v1/panel/projects/{ref}/folders", "/v1/panel/projects/{ref}/folders/remove", "/v1/panel/projects/{ref}/archive", "/v1/panel/projects/{ref}/epics", "/v1/panel/projects/epics/{ref}/assign", "/v1/panel/projects/epics/{ref}/move",
  "/v1/admin/projects/{ref}/folders", "/v1/admin/projects/{ref}/archive", "/v1/admin/projects/{ref}/epics", "/v1/admin/goals/{id}/assign", "/v1/admin/goals/{id}/project",
  "/v1/panel/lines", "/v1/panel/lines/proposals", "/v1/panel/lines/proposals/{id}/{op}", "/v1/panel/lines/{line}", "/v1/panel/lines/{line}/{op}",
  ...["snapshot", "stream", "watch", "usage", "scores", "scores/grades", "discipline", "metrics", "link", "link-sites", "avatar", "hooks-live"].map((x) => `/v1/panel/${x}`), "/v1/panel/windows/close-all", "/v1/panel/terminal", "/v1/panel/commits/{sha}", "/v1/panel/work-commits/{ref}",
  ...[...AGENT_ACTIONS, "proof"].map((x) => `/v1/panel/agents/{name}/${x}`),
  "/v1/panel/teams", "/v1/panel/teams/{id}", "/v1/panel/standing", "/v1/panel/standing/{name}", "/v1/panel/standing/{name}/start", "/v1/panel/standing/{name}/adopt", "/v1/panel/identities/{id}/setup", "/v1/panel/base/setup",
  ...["archive", "members", "messages", "tasks"].map((x) => `/v1/panel/teams/${"{id}"}/${x}`),
  "/v1/panel/teams/{id}/tasks/{tid}/{op}",
  "/v1/panel/checks", "/v1/panel/checks/{id}/resolve", "/v1/panel/checks/{id}/close", "/v1/panel/goals", "/v1/panel/goals/usage", "/v1/panel/goals/{id}/missing", "/v1/panel/goals/{id}/heart", "/v1/panel/items/{id}/mark",
  "/v1/panel/trails/search", "/v1/panel/trails/stats",
  "/v1/panel/works", "/v1/panel/works/usage", "/v1/panel/works/{id}", "/v1/panel/works/{id}/{op}", "/v1/panel/works/{id}/items", "/v1/panel/works/suggestions/{id}/{op}",
  "/v1/panel/works/{id}/pictures", "/v1/panel/works/{id}/pictures/offers", "/v1/panel/works/{id}/pictures/{pid}", "/v1/panel/works/{id}/pictures/{pid}/image", "/v1/panel/works/{id}/pictures/{pid}/pair/{side}", "/v1/panel/works/{id}/pictures/{pid}/compare", "/v1/panel/works/{id}/pictures/{pid}/mark", "/v1/panel/works/{id}/pictures/{pid}/capture",
  "/v1/panel/works/{id}/pictures/{pid}/boxes", "/v1/panel/works/{id}/pictures/{pid}/boxes/{key}", "/v1/panel/works/{id}/pictures/{pid}/boxes/{key}/match",
  "/v1/panel/works/{id}/graph", "/v1/panel/works/{id}/graph/approve", "/v1/panel/works/{id}/objects", "/v1/panel/works/{id}/objects/check", "/v1/panel/works/drafts", "/v1/panel/works/{id}/draft", "/v1/panel/works/{id}/draft/action", "/v1/panel/works/{id}/draft/body", "/v1/panel/works/{id}/draft/close", "/v1/panel/works/{id}/draft/reopen", "/v1/panel/refs", "/v1/panel/refs/{id}", "/v1/panel/refs/{id}/crop", "/v1/panel/projects/sources",
  "/v1/agent/refs/{id}", "/v1/agent/works/capture", "/v1/agent/works/graph", "/v1/agent/works/draft", "/v1/agent/source-read",
  "/v1/panel/reviews", "/v1/panel/reviews/{id}", "/v1/panel/reviews/{id}/{op}", "/v1/panel/reviews/{id}/finding", "/v1/panel/reviews/{id}/finding/{key}", "/v1/panel/reviews/{id}/finding/{key}/comment",
  "/v1/panel/runtimes", "/v1/panel/summary", "/v1/panel/bgjobs", "/v1/panel/bgjobs/{id}", "/v1/panel/bgjobs/{id}/file",
  "/v1/panel/arsenal", "/v1/panel/arsenal/agent", "/v1/panel/arsenal/roles", "/v1/panel/brains", "/v1/panel/brains/import", "/v1/panel/brains/scan", "/v1/panel/brains/accept", "/v1/panel/brains/location", "/v1/panel/brains/location/remove", "/v1/panel/post-update", "/v1/panel/post-update/dismiss", "/v1/panel/post-update/move-director", "/v1/panel/library", "/v1/panel/library/prompts", "/v1/panel/library/prompts/{id}", "/v1/panel/library/prompts/{id}/use", "/v1/panel/library/sources", "/v1/panel/events", "/v1/panel/events/sources", "/v1/panel/events/test", "/v1/events/plane", "/v1/panel/schedules", "/v1/panel/schedules/preview", "/v1/panel/schedules/{id}", "/v1/panel/schedules/{id}/{op}", "/v1/panel/packs", "/v1/panel/packs/check", "/v1/panel/packs/find", "/v1/panel/packs/refresh", "/v1/panel/packs/{name}", "/v1/panel/flows", "/v1/panel/flows/{id}", "/v1/panel/flows/{id}/stop", "/v1/panel/evals", "/v1/panel/routing", "/v1/panel/compact", "/v1/panel/thinking", "/v1/panel/map", "/v1/panel/map/boss", "/v1/panel/map/spawn", "/v1/panel/stop-lines", "/v1/panel/usage/providers", "/v1/usage/providers", "/v1/panel/hooks",
  "/v1/panel/hooks/nodes", "/v1/panel/hooks/stream", "/v1/panel/hooks/fires", "/v1/panel/hooks/{id}/enabled", "/v1/panel/hooks/rollback", "/v1/panel/hooks/templates", "/v1/panel/hooks/install", "/v1/panel/hooks/install-set", "/v1/panel/hooks/{id}",
  "/v1/panel/update", "/v1/panel/update/check", "/v1/panel/update/run", "/v1/panel/update/stream",
  "/v1/panel/adopt", "/v1/panel/adopt/scan", "/v1/panel/adopt/cancel", "/v1/panel/adopt/plan", "/v1/panel/adopt/apply", "/v1/panel/adopt/rollback", "/v1/panel/adopt/clean",
  "/v1/panel/director", "/v1/panel/director/start", "/v1/panel/director/move", "/v1/panel/director/restart", "/v1/panel/director/pick-folder", "/v1/panel/director/reset", "/v1/panel/director/answer",
  ...["preview", "offer", "dismiss", "apply", "undo"].map((x) => `/v1/panel/setup-move/${x}`),
  "/v1/panel/setup", "/v1/panel/setup/install", "/v1/panel/repos",
  "/v1/panel/agent-import", ...["proposal", "scan", "cancel", "decide", "preview", "apply", "rollback", "stream"].map((x) => `/v1/panel/agent-import/${x}`),
  "/v1/panel/accounts", "/v1/panel/accounts/{id}",
  "/v1/panel/catalog/{kind}", "/v1/panel/catalog/{kind}/refresh", "/v1/panel/catalog/services/logos/{id}.svg", "/v1/panel/catalog/services/icons/{id}.svg", "/v1/panel/catalog/services/icons/{id}.png", "/v1/panel/catalog/site-icons/{host}", "/v1/panel/catalog/identities/{id}/text", "/v1/panel/catalog/identities/{id}/add",
  "/v1/panel/connections", "/v1/panel/connections/finish", "/v1/panel/connections/return", "/v1/panel/connections/return/probe", "/v1/panel/connections/{name}", "/v1/panel/connections/{name}/sign-in", "/v1/panel/connections/{name}/key", "/v1/panel/connections/providers", "/v1/panel/connections/providers/{kind}/accounts", "/v1/panel/connections/providers/{kind}/accounts/{id}", ...PROVIDER_ACTIONS.map((x) => `/v1/panel/connections/providers/{kind}/${x}`), "/v1/panel/programs",
  "/v1/panel/browsers", "/v1/panel/browsers/{name}", "/v1/panel/browsers/{name}/wake", "/v1/panel/browsers/{name}/sleep", "/v1/panel/browsers/{name}/resignin",
  "/v1/panel/browsers/{name}/sign-in", "/v1/panel/browsers/{name}/sign-in/done", "/v1/panel/browsers/{name}/sign-in/cancel", "/v1/panel/browsers/{name}/sign-in/picture", "/v1/panel/browsers/{name}/sign-in/input",
  "/v1/panel/browsers/{name}/services/{service}",
  "/v1/panel/browsers/{name}/tabs", ...["picture", "take", "hand-back", "input"].map((x) => `/v1/panel/browsers/{name}/tabs/{tab}/${x}`),
  "/v1/panel/browsers/{name}/agents/{agent}/stop", "/v1/panel/browsers/{name}/agents/{agent}/allow",
  "/v1/panel/browsers/{name}/services/{service}/hosts/allow", "/v1/panel/browsers/{name}/services/{service}/hosts/no",
  "/v1/panel/browser-asks", "/v1/panel/browser-asks/{id}/allow", "/v1/panel/browser-asks/{id}/no", "/v1/panel/who", "/v1/panel/who/{type}", "/v1/panel/who/agent/{name}",
  "/v1/pair/start", "/v1/pair/poll", "/v1/panel/pair/requests", "/v1/panel/pair/approve", "/v1/panel/pair/deny", "/v1/panel/devices", "/v1/panel/devices/{id}",
];

const AGENT_WRITE_RE = new RegExp(`^/api/v1/agentnet/(agents/[a-z0-9-]+/(${AGENT_WRITE_ACTIONS.join("|")})|terminal|windows/close-all|plugin-stale/reload|plugin-install(?:/uninstall)?)$`);
/** Legacy panel paths that change state. They are open to the page, so the server makes them root only (access.ts rootOnly). */
export const isPanelWrite = (method: string, path: string): boolean =>
  (method === "POST" || method === "PUT" || method === "PATCH") && (
    AGENT_WRITE_RE.test(path) ||
    path.startsWith("/api/v1/agentnet-panel/") ||
    path === "/api/v1/arsenal/roles" || path === "/api/v1/brains/import" || path === "/api/v1/brains/accept" || path.startsWith("/api/v1/brains/location") || path.startsWith("/api/v1/setup-move/") || path.startsWith("/api/v1/post-update/") || path.startsWith("/api/v1/library/") || path === "/api/v1/agent-routing" || path === "/api/v1/usage/stop-lines" || path === "/api/v1/agent-compact" || path === "/api/v1/agent-thinking" || path.startsWith("/api/v1/agent-hooks/") || path.startsWith("/api/v1/agent-update/") || path === "/api/v1/agent-director/start" || path === "/api/v1/agent-director/move" || path === "/api/v1/agent-director/restart" || path === "/api/v1/agent-director/pick-folder" || path === "/api/v1/agent-director/reset" || path === "/api/v1/agent-director/answer" || path === "/api/v1/agent-setup/install" || path === "/api/v1/agent-repos" || path.startsWith("/api/v1/agent-adopt/") || path.startsWith("/api/v1/agent-import/"));
