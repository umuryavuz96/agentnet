// What this app and a server share besides the page the server sends: the bridge of preload.js, pairing and sign-in,
// and what notify.js reads. An app and a server of different versions meet here, so this list is checked against the
// last release (scripts/desktop-contract.mjs, spec/desktop-contract.json, test/desktop-contract.test.ts).
// Plain Node (no Electron import).

/** The level of this list. A server that needs more says so in /v1/health `minClientApi`: this app then shows
 *  "update needed" in place of a page it cannot serve. */
const CLIENT_API = 1;

/** Every request this app sends to a server, with the fields of the answer it reads. `optional: true` = the app copes
 *  when an older server has no such route; a new call always starts that way. */
const CALLS = [
  { method: "GET", path: "/v1/health", reads: ["name", "version", "home"] },
  { method: "POST", path: "/v1/pair/start", reads: ["device_code", "user_code", "expires_in", "interval"] },
  { method: "POST", path: "/v1/pair/poll", reads: ["access_token", "error"] },
  { method: "GET", path: "/api/v1/pair/devices", reads: ["devices"] },
  { method: "GET", path: "/api/v1/agentnet/snapshot", reads: [] },
  { method: "POST", path: "/api/v1/login/code", reads: ["code"] },
  { method: "GET", path: "/v1/panel/snapshot", reads: ["agents", "notices"] },
  { method: "GET", path: "/v1/panel/checks", reads: ["checks"] },
  { method: "POST", path: "/v1/panel/checks/:id/resolve", reads: [] },
  { method: "POST", path: "/v1/panel/agents/:name/permission", reads: [] },
];

/** Does this server need a newer app than this one? A health without the field (an older server) never does. */
const needsUpdate = (health) => Number(health?.minClientApi) > CLIENT_API;

module.exports = { CALLS, CLIENT_API, needsUpdate };
