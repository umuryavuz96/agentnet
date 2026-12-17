<script setup lang="ts">
// Settings (canvas "Settings"): three status tiles, then plain sections of rows, and the service in a foot line.
// Versions and updates, the director (with its Claude account and "Reset director": stop it, forget its folder and
// session, show the first-run setup again; confirmed inline, never a browser confirm()), the servers or paired
// devices, and this device. The desktop app adds its own updater, its saved servers and the service controls.
import { openMove } from "../ui/setupMove";
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { themePref, setThemePref, type ThemePref } from "../theme";
import UpdateSheet from "../components/UpdateSheet.vue";
import UpdateNotes from "../components/UpdateNotes.vue";
import AgentnetImportAccount from "../components/AgentnetImportAccount.vue";
import { bridge, type ServiceStatus } from "../next/desktop";
import { serviceButtons, serviceTone, serviceWord, type Control } from "../next/pages/settings/service";
import { notifyView, testWords, type NotifyState } from "../next/pages/settings/notify";
import { directorState, folderText, releaseLine, vee, type Director, type Health } from "../next/pagekit/settings";
import { LOCAL, remoteServer, rows, rowState, servers, shownServer, takeState, type ServerRow } from "../next/shell/servers";
import Seg from "../next/ui/Seg.vue";
import Switch from "../next/ui/Switch.vue";
import { accountInitial } from "../sidebar";
import { net } from "../net";
import Icon from "../ui/Icon.vue";
import { api, toast, writeRefused } from "../ui/api";
import { decidePair, pairRequests } from "../pairs";
import { useUpdate } from "../ui/useUpdate";
import { behind, behindLine, lastUpdateLine } from "../ui/update";
import { useAppUpdate } from "../ui/useAppUpdate";
import BasePage from "../next/pagekit/BasePage.vue";
import { vMore } from "../next/pagekit/more";
import { hint as pluginHint, load as loadPlugin, mainButton, pill as pluginPill, run as runPlugin, tp } from "../next/pagekit/terminalPlugin";
const pluginTone = computed(() => ({ ok: "", warn: "warn", neutral: "off" } as const)[pluginPill(tp.status).tone]);

const app = bridge(); // the desktop app only
const u = useUpdate();
const au = app?.update ? useAppUpdate(app.update) : null; // the desktop app updates its own server with it
const appState = computed(() => au?.state.value ?? null), appView = computed(() => au?.view.value ?? null);
const appBusy = computed(() => !!au?.busy.value);
// The app's own update also updates the server it carries. A remote server (another computer) updates itself: both then show, each named.
const ownApp = computed(() => !!au && !remoteServer(servers.state));
const serverLabel = computed(() => remoteServer(servers.state)?.name ?? "agentnet");
// The shown server is behind this app: said in the Version rows and in the sheet, with both versions.
const late = computed(() => { const b = behind({ app: !!au, remote: remoteServer(servers.state)?.name ?? null, appVersion: servers.state?.appVersion ?? null }, st.value?.current); return b ? behindLine(b) : ""; });

const health = ref<(Health & { deprecations?: string[] }) | null>(null), dir = ref<Director | null>(null);
const loadDir = () => api<Director>("v1/panel/director").then((d) => { dir.value = d; }, () => { /* the rows show unknown */ });
onMounted(() => { void api<Health>("v1/health").then((h) => { health.value = h; }, () => {}); void loadDir(); void loadPlugin(); });
const host = location.host;
const clock = ref(Date.now());
const tick = setInterval(() => { clock.value = Date.now(); if (!document.hidden) void loadDir(); }, 15_000);
onBeforeUnmount(() => clearInterval(tick));

// ---- versions ----
const st = computed(() => u.m.value.status);
const available = computed(() => !!st.value?.available);
const ago = (t: number | null | undefined) => {
  if (!t) return "never";
  const s = Math.max(0, Math.floor((clock.value - t) / 1000));
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`;
};
const released = computed(() => releaseLine(st.value, clock.value).split(" · ").find((p) => p.startsWith("Released")) ?? "");
const serverTone = computed(() => (!st.value ? "off" : available.value || late.value ? "warn" : ""));
// The last finished update, also one that ran in the night: when, between which versions, and who did not move.
const lastUpdate = computed(() => lastUpdateLine(st.value?.job ?? null, clock.value));
const serverWord = computed(() => (!st.value ? "Checking" : available.value ? `${vee(st.value.latest)} is out` : late.value ? "Behind this app" : "Up to date"));
const appTone = computed(() => ({ ok: "", new: "warn", bad: "bad", off: "off" } as const)[appView.value?.tone ?? "off"]);
/** Why the button is off, or "" when it works. */
const whyNoCheck = computed(() => (!u.canCheck.value ? "Checking works only from the machine agentnet runs on, or from the root agent." : st.value && !st.value.checkEnabled ? "The release check is off (AGENTNET_UPDATE_CHECK=0)." : ""));
const releaseUrl = computed(() => (st.value?.releaseUrl?.startsWith("https://") ? st.value.releaseUrl : ""));
const sheetOpen = ref(false);
function reload() { u.dispatch({ type: "dismiss" }); location.reload(); }
function openSheet() { sheetOpen.value = true; void u.refresh(); }
function openLate() { openSheet(); if (!available.value) void u.check(); } // behind, and it has not looked yet: look now

// ---- director ----
const dirState = computed(() => (dir.value ? directorState(dir.value) : null));
const dirWord = computed(() => { const t = dirState.value?.text ?? "checking"; return t[0].toUpperCase() + t.slice(1); });
const dirTone = computed(() => ({ ok: "", warn: "warn", neutral: "off" } as const)[dirState.value?.tone ?? "neutral"]);
const dirFolder = computed(() => folderText(dir.value?.dir, dir.value?.home).replace(" (home)", ""));
const TRIAGE: Record<string, string> = { ok: "Working", off: "Off" };
const confirming = ref(false), busy = ref(false), cancelBtn = ref<HTMLButtonElement | null>(null), askBtn = ref<HTMLButtonElement | null>(null);
const ask = () => { confirming.value = true; nextTick(() => cancelBtn.value?.focus()); };
const cancel = () => { confirming.value = false; nextTick(() => askBtn.value?.focus()); };
async function reset() {
  if (busy.value) return; busy.value = true;
  try { await api("v1/panel/director/reset", { method: "POST" }); confirming.value = false; toast("Director reset. Set it up again on Home."); location.hash = "#/agents"; }
  catch (e) { toast((e as Error).message || "Could not reset the director"); }
  finally { busy.value = false; }
}

// ---- servers (desktop app) and paired devices ----
const list = computed(() => (app?.servers && servers.state ? rows(servers.state) : null));
const shown = computed(() => shownServer(servers.state));
const remote = computed(() => remoteServer(servers.state));
const accountName = computed(() => shown.value?.name ?? accountInitial(host));
const say = (p: Promise<unknown>) => void p.then((s) => takeState(s as Parameters<typeof takeState>[0]), (e: Error) => toast(e.message || "The app did not answer."));
function pick(r: ServerRow) { if (app?.servers && r.id !== servers.state?.active) say(app.servers.switch(r.id)); }
const removing = ref("");
function removeServer(r: ServerRow) {
  if (removing.value !== r.id) { removing.value = r.id; return; } // second press confirms
  removing.value = ""; if (app?.servers) say(app.servers.remove(r.id));
}
interface Device { id: string; name: string; created: number; last_used: number | null }
const devices = ref<Device[] | null>(null), revoking = ref("");
async function loadDevices() { try { devices.value = (await api<{ devices: Device[] }>("v1/panel/devices")).devices; } catch { devices.value = devices.value ?? []; } }
onMounted(loadDevices);
const deciding = ref("");
async function decideRequest(r: { user_code: string; name: string }, op: "approve" | "deny") {
  if (deciding.value) return; deciding.value = r.user_code;
  const e = await decidePair(r.user_code, op); deciding.value = "";
  toast(e || (op === "approve" ? `${r.name} is signed in` : "Request denied")); if (!e && op === "approve") await loadDevices();
}
async function revoke(d: Device) {
  if (revoking.value !== d.id) { revoking.value = d.id; return; } // second press confirms
  try { await api(`v1/panel/devices/${encodeURIComponent(d.id)}`, { method: "DELETE" }); toast(`${d.name} is signed out`); } catch (e) { toast((e as Error).message); }
  revoking.value = ""; await loadDevices();
}

// ---- this device ----
const THEMES = [["system", "System"], ["light", "Light"], ["dark", "Dark"]] as const;
const device = app?.platform === "darwin" ? "This Mac" : "This device";

// ---- notifications (desktop app): what it can show, a test, one switch per kind ----
const notices = ref<NotifyState | null>(null), tested = ref("");
const noticeView = computed(() => notifyView(notices.value));
onMounted(() => { void app?.notify?.state().then((s) => { notices.value = s; }, () => {}); });
async function testNotice() {
  const r = await app?.notify?.test().catch(() => null);
  if (r?.state) notices.value = r.state;
  tested.value = r ? testWords(r) : "The app did not answer.";
}
async function setNotice(kind: string, on: boolean) {
  try { notices.value = (await app?.notify?.set?.(kind, on)) ?? notices.value; } catch (e) { toast((e as Error).message || "The app did not answer."); }
}

// ---- the service: this app's own one gets Start, Stop and Restart; a server elsewhere is looked after there ----
const service = ref<ServiceStatus | null>(null), acting = ref(false), pressed = ref<Control | "">("");
const local = computed(() => !!app && !remote.value);
async function call(control: keyof NonNullable<typeof app>["service"]) {
  if (!app || !local.value) return;
  try { service.value = await app.service[control](); } catch (e) { toast((e as Error).message || "The app did not answer."); }
}
const controls = computed(() => (local.value ? serviceButtons(service.value, acting.value).reverse() : [])); // Restart, then Stop
async function act(c: Control) {
  if (c !== "start" && pressed.value !== c) { pressed.value = c; return; } // Stop and Restart ask first
  pressed.value = ""; acting.value = true;
  const done = call(c);
  setTimeout(() => { if (acting.value) void call("status"); }, 200); // shows Starting or Stopping at once
  try { await done; } finally { acting.value = false; }
}
let poll: ReturnType<typeof setInterval> | undefined;
onMounted(() => { if (app) { void call("status"); poll = setInterval(() => { if (!document.hidden) void call("status"); }, 2000); } });
onBeforeUnmount(() => clearInterval(poll));
const LABEL: Record<Control, string> = { start: "Start", stop: "Stop", restart: "Restart" };
const footTone = computed(() => (local.value ? ({ ok: "", warn: "warn", bad: "bad", neutral: "off" } as const)[serviceTone(service.value)] : net.connected ? "" : "bad"));
const footWord = computed(() => (local.value ? `Service ${serviceWord(service.value).toLowerCase()}` : net.connected ? "Service running" : "Service not reachable"));
/** Versions and places only: nothing in it is secret. */
async function copyDiagnostics() {
  const h = health.value, s = service.value;
  const lines = [
    `agentnet ${vee(h?.version)} (API ${h?.api ?? "unknown"}, clients from API ${h?.minClientApi ?? "unknown"})`,
    appState.value || s ? `app ${vee(appState.value?.running ?? s?.appVersion)}` : "",
    `address ${host}`, `data folder ${h?.home ?? "unknown"}`,
    st.value?.mode ? `runs as ${st.value.mode}` : "", s ? `service ${serviceWord(s)}${s.pid ? `, pid ${s.pid}` : ""}, log ${s.logPath}` : "",
    h?.features?.length ? `features ${h.features.join(", ")}` : "", `browser ${navigator.userAgent}`,
  ];
  try { await navigator.clipboard.writeText(lines.filter(Boolean).join("\n")); toast("Diagnostics copied"); } catch { toast("Copy failed"); }
}
</script>

<template>
  <BasePage class="st" title="Settings">
        <div class="sx-hero">
          <div class="sx-tile" style="--th:150">
            <span class="t"><Icon name="circle-arrow-down" :size="14" />Version</span>
            <span class="n">{{ vee(health?.version ?? st?.current) }}<small v-if="appState">this app {{ appState.running }}</small></span>
            <div class="f">
              <template v-if="ownApp"><span class="sx-st" :class="appTone" role="status">{{ appView?.pill ?? "Checking" }}</span></template>
              <template v-else><span class="sx-st" :class="serverTone" role="status">{{ serverWord }}</span></template>
              <span class="grow" />
              <button v-if="ownApp && au?.view.value?.restart" type="button" class="sx-b pri" @click="au.restart()">Restart to update this app</button>
              <button v-else-if="ownApp && au" type="button" class="sx-b" :disabled="appBusy || !appView?.check" @click="au.check()">{{ au.asked.value ? "Checking…" : appView?.check ?? "Check now" }}</button>
              <button v-else type="button" class="sx-b" :disabled="u.checking.value || !!whyNoCheck" :title="whyNoCheck || undefined" @click="u.check()">{{ u.checking.value ? "Checking…" : "Check now" }}</button>
              <span class="chk">checked {{ ago(ownApp ? appState?.checkedAt : st?.checkedAt ? st.checkedAt * 1000 : null) }}</span>
            </div>
          </div>
          <div class="sx-tile" style="--th:262">
            <span class="t"><Icon name="bot" :size="14" />Director</span>
            <span class="n">{{ dir ? dir.sessionName || "Not set up" : "…" }}</span>
            <div class="f"><span class="sx-st" :class="dirTone">{{ dirWord }}</span><span class="grow" /><a class="sx-b" href="#/home">Open its window</a></div>
          </div>
          <div class="sx-tile" style="--th:307">
            <span class="t"><Icon name="user" :size="14" />Account</span>
            <span class="n">{{ accountName }}<small class="mono">{{ shown?.address ?? host }}</small></span>
            <div class="f"><span class="sx-st" :class="{ warn: writeRefused }">{{ writeRefused ? "Read only" : "Signed in" }}</span><span class="clip">{{ app ? "in this app" : "in this browser" }}</span></div>
          </div>
        </div>
        <div v-for="d in health?.deprecations ?? []" :key="d" class="sx-ban" role="status"><Icon name="triangle-alert" :size="14" /><span class="grow">{{ d }}</span></div>

        <section class="sx-sec" aria-labelledby="st-setup">
          <h2 id="st-setup" class="sx-h" style="--th:212"><Icon name="bot" :size="14" />Agent setup</h2>
          <div class="sx-card"><div class="sx-r"><span class="st-k"><span class="k">Bring your setup</span><span class="s">Choose what new agents get, or undo a copy.</span></span><span class="sx-v"><button type="button" class="sx-b" @click="openMove">Review setup</button></span></div></div>
        </section>
        <section class="sx-sec" aria-labelledby="st-this">
          <h2 id="st-this" class="sx-h" style="--th:212"><Icon name="laptop" :size="14" />{{ device }}</h2>
          <div class="sx-card">
            <div class="sx-r"><span class="st-k"><span class="k">Theme</span></span><span class="sx-v"><Seg :model-value="themePref" :items="THEMES" label="Theme" @update:model-value="setThemePref($event as ThemePref)" /></span></div>
            <div class="sx-r"><span class="st-k"><span class="k">Motion</span><span class="s">Follows Reduce Motion in the system settings</span></span><span class="sx-v">System</span></div>
          </div>
        </section>
        <section class="sx-sec" aria-labelledby="st-ver">
          <h2 id="st-ver" class="sx-h" style="--th:150"><Icon name="circle-arrow-down" :size="14" />Version</h2>
          <div class="sx-card">
            <div class="sx-r">
              <span class="st-k"><span class="k">{{ serverLabel }}</span><span class="s">{{ released || "Release date unknown" }}<template v-if="st?.mode"> · runs as {{ st.mode }}</template></span></span>
              <span class="sx-v"><span class="mono">{{ vee(health?.version ?? st?.current) }}</span><span class="sx-st" :class="serverTone">{{ serverWord }}</span>
                <button v-if="!ownApp && available" type="button" class="sx-b pri" @click="openSheet">Update {{ serverLabel }} to {{ vee(st?.latest) }}</button>
                <button v-else-if="late" type="button" class="sx-b pri" @click="openLate">Update {{ serverLabel }}</button></span>
            </div>
            <div v-if="late" class="sx-r"><span class="st-k"><span class="k">{{ late }}</span><span class="s">An update of this app does not update {{ serverLabel }}: it updates itself.</span></span></div>
            <div v-if="lastUpdate" class="sx-r">
              <span class="st-k"><span class="k">Last update of {{ serverLabel }}</span><span class="s">{{ lastUpdate.line }}</span></span>
              <span class="sx-v"><span class="sx-st" :class="lastUpdate.tone">{{ lastUpdate.word }}</span></span>
            </div>
            <div v-if="au" class="sx-r st-app">
              <span class="st-k"><span class="k">This app</span><span class="s st-note">{{ appView?.note }}</span></span>
              <span class="sx-v"><span class="mono">{{ appState?.running ?? "…" }}</span><span class="sx-st" :class="appTone">{{ appView?.pill ?? "Checking" }}</span></span>
              <span class="st-bar" :class="{ on: appView?.percent != null }" role="progressbar" aria-label="Download" :aria-hidden="appView?.percent == null" :aria-valuenow="appView?.percent ?? 0" aria-valuemin="0" aria-valuemax="100"><i :style="{ transform: `scaleX(${(appView?.percent ?? 0) / 100})` }" /></span>
            </div>
            <template v-if="!ownApp">
              <div class="sx-r"><span class="st-k"><span class="k">Check for updates automatically</span><span class="s">Set by <span class="mono">AGENTNET_UPDATE_CHECK</span>; a change needs a restart</span></span>
                <span class="sx-v"><Switch :model-value="!!st?.checkEnabled" label="Check for updates automatically" disabled /></span></div>
              <div class="sx-r"><span class="st-k"><span class="k">Install updates automatically</span><span class="s">Set by <span class="mono">AGENTNET_AUTO_UPDATE</span>{{ st?.auto?.enabled ? `, runs at ${String(st.auto.hour).padStart(2, "0")}:00` : "" }}</span></span>
                <span class="sx-v"><Switch :model-value="!!st?.auto?.enabled" label="Install updates automatically" disabled /></span></div>
            </template>
            <div class="sx-notes">
              <h3>{{ st?.latest ? `New in ${vee(st.latest)}` : "Release notes" }}<span class="grow" />
                <a v-if="releaseUrl" class="st-link" :href="releaseUrl" target="_blank" rel="noopener noreferrer">On GitHub</a>
                <button type="button" class="sx-b" @click="openSheet">Release notes</button></h3>
              <div v-if="st?.notes" v-more class="st-md" tabindex="0" aria-label="What is new"><UpdateNotes :md="st.notes" /></div>
              <p v-if="st?.error" class="st-p bad" role="alert">Last check failed: {{ st.error }}</p>
              <p v-if="!ownApp && whyNoCheck" class="st-p">{{ whyNoCheck }}</p>
            </div>
          </div>
        </section>
    <section v-if="list" class="sx-sec" aria-labelledby="st-acc">
      <h2 id="st-acc" class="sx-h" style="--th:307"><Icon name="users" :size="14" />Accounts</h2>
      <div class="sx-card">
        <button v-for="(r, i) in list" :key="r.id" type="button" class="sx-r tab" :class="{ cur: r.id === servers.state?.active }" :aria-current="r.id === servers.state?.active || undefined" @click="pick(r)">
          <span class="sx-am" :class="{ off: r.id !== servers.state?.active }">{{ accountInitial(r.name) }}</span>
          <span class="st-k"><span class="k">{{ r.name }}</span><span class="s mono">{{ r.address }}</span></span>
          <span class="sx-v"><span v-if="r.removed || r.live === false" class="sx-st bad">{{ rowState(r).word }}</span><Icon v-if="r.id === servers.state?.active" name="check" :size="14" />
            <span v-if="i < 9" class="st-keys" aria-hidden="true"><kbd>⌃</kbd><kbd>⌘</kbd><kbd>{{ i + 1 }}</kbd></span></span>
        </button>
        <div class="sx-r">
          <button type="button" class="sx-b" @click="servers.adding = true"><Icon name="plus" :size="14" />Add account</button>
          <span class="sx-v"><button v-if="remote && remote.id !== LOCAL" type="button" class="sx-b dng" @click="removeServer(remote)" @blur="removing = ''">{{ removing === remote.id ? `Remove ${remote.name} now` : "Remove" }}</button></span>
        </div>
      </div>
    </section>
        <section class="sx-sec" aria-labelledby="st-dir">
          <h2 id="st-dir" class="sx-h" style="--th:262"><Icon name="bot" :size="14" />Director</h2>
          <div class="sx-card">
            <div class="sx-r">
              <span class="st-k"><span class="k">Runs in {{ dirFolder === "–" ? "unknown" : dirFolder }}</span><span class="s">{{ dir?.sessionName ? `tmux session ${dir.sessionName}` : "no session" }}</span></span>
              <span class="sx-v"><a class="sx-b" href="#/home?setup=1">Set up again…</a><button ref="askBtn" type="button" class="sx-b dng" :disabled="busy || confirming" :aria-expanded="confirming" @click="ask">Reset…</button></span>
            </div>
            <Transition name="cf">
              <div v-if="confirming" class="cf" role="alertdialog" aria-label="Reset the director?" @keydown.esc.stop="cancel">
                <div class="cf-clip"><div class="cf-in">
                  <div class="cf-tx">
                    <b>Reset the director?</b>
                    <p>The director stops now and its folder and session are forgotten. Kept: agents, teams, tasks, scores and conversation files. You set it up again from Home.</p>
                  </div>
                  <div class="cf-act">
                    <button ref="cancelBtn" type="button" class="sx-b" :disabled="busy" @click="cancel">Cancel</button>
                    <button type="button" class="sx-b dng" :disabled="busy" @click="reset">{{ busy ? "Resetting…" : "Reset director" }}</button>
                  </div>
                </div></div>
              </div>
            </Transition>
            <div class="sx-r"><span class="st-k"><span class="k">Prompt triage</span><span class="s">Sorts each request before work starts</span></span><span class="sx-v">{{ dir?.triage ? (TRIAGE[dir.triage] ?? dir.triage) : "unknown" }}</span></div>
            <div v-if="dir?.tools" class="sx-r"><span class="st-k"><span class="k">Tools on this machine</span></span><span class="sx-v"><span v-for="(ok, k) in dir.tools" :key="k" class="chip st-tool" :class="{ no: !ok }" :title="ok ? 'found' : 'not found'"><i />{{ k }}</span></span></div>
            <div v-if="dir?.precheck?.repos != null" class="sx-r"><span class="st-k"><span class="k">Repos it can see</span><span class="s">Folders with a git repo under its folder</span></span><span class="sx-v"><span class="mono">{{ dir.precheck.repos }}</span></span></div>
            <AgentnetImportAccount rows />
          </div>
        </section>
    <section v-if="app?.notify" class="sx-sec" aria-labelledby="st-ntf">
      <h2 id="st-ntf" class="sx-h" style="--th:60"><Icon name="bell" :size="14" />Notifications</h2>
      <div class="sx-card">
        <div class="sx-r"><span class="st-k"><span class="k">This app</span><span class="s">{{ tested || noticeView.note }}</span></span>
          <span class="sx-v"><span class="sx-st" :class="noticeView.tone === 'neutral' ? 'off' : noticeView.tone" role="status">{{ noticeView.word }}</span><button type="button" class="sx-b" @click="testNotice">Send test notification</button></span></div>
        <div v-for="k in notices?.kinds ?? []" :key="k.id" class="sx-r"><span class="st-k"><span class="k">{{ k.label }}</span></span>
          <span class="sx-v"><Switch :model-value="k.on" :label="k.label" @update:model-value="setNotice(k.id, $event)" /></span></div>
      </div>
    </section>
        <section class="sx-sec" aria-labelledby="st-dev">
          <h2 id="st-dev" class="sx-h" style="--th:285"><Icon name="smartphone" :size="14" />Paired devices <span v-if="devices" class="cnt2">{{ devices.length }}</span></h2>
          <div class="sx-card">
            <div v-for="r in pairRequests" :key="r.user_code" class="sx-r"><span class="st-k"><span class="k">{{ r.name }} wants to pair</span><span class="s">code {{ r.user_code }}</span></span>
              <span class="sx-v"><button type="button" class="sx-b pri" :disabled="!!deciding" @click="decideRequest(r, 'approve')">Approve</button><button type="button" class="sx-b dng" :disabled="!!deciding" @click="decideRequest(r, 'deny')">Deny</button></span></div>
            <div v-for="d in devices ?? []" :key="d.id" class="sx-r"><span class="st-k"><span class="k">{{ d.name }}</span><span class="s">last used {{ ago(d.last_used) }}</span></span>
              <span class="sx-v"><button type="button" class="sx-b dng" @click="revoke(d)" @blur="revoking === d.id && (revoking = '')">{{ revoking === d.id ? "Revoke now" : "Revoke" }}</button></span></div>
            <div class="sx-r"><span class="s">{{ !devices ? "Loading…" : devices.length ? "Revoke signs that app out at once; it asks to pair again." : "No paired apps. An app asks to pair by itself; you approve it here or in the sheet its link opens." }}</span></div>
          </div>
        </section>
        <section class="sx-sec" aria-labelledby="st-term">
          <h2 id="st-term" class="sx-h" style="--th:160"><Icon name="terminal" :size="14" />Terminal sessions</h2>
          <div class="sx-card">
            <div class="sx-r"><span class="st-k"><span class="k">agentnet in claude sessions you start yourself</span><span class="s">{{ pluginHint(tp.status) }}</span></span>
              <span class="sx-v"><span class="sx-st" :class="pluginTone" role="status">{{ pluginPill(tp.status).text }}</span></span></div>
            <div v-if="tp.error" class="sx-r"><span class="s" role="alert">{{ tp.error }}</span></div>
            <div class="sx-r">
              <button v-if="tp.status?.state !== 'current'" type="button" class="sx-b" :disabled="tp.busy || mainButton(tp.status).disabled" @click="runPlugin('install')">{{ tp.busy ? "Working…" : mainButton(tp.status).label }}</button>
              <span class="sx-v"><button v-if="tp.status?.installed" type="button" class="sx-b" :disabled="tp.busy" @click="runPlugin('uninstall')">Remove</button></span>
            </div>
          </div>
        </section>
        <section class="sx-sec" aria-labelledby="st-svc">
          <h2 id="st-svc" class="sx-h" style="--th:200"><Icon name="server" :size="14" />Service <span v-if="health?.features" class="cnt2">{{ health.features.length }} features on</span></h2>
          <div class="sx-card">
            <div class="sx-r"><span class="st-k"><span class="k">API {{ health?.api ?? "unknown" }}</span><span class="s">Works with clients from API {{ health?.minClientApi ?? "unknown" }}</span></span>
              <span class="sx-v"><span v-for="f in health?.features ?? []" :key="f" class="chip">{{ f }}</span></span></div>
          </div>
        </section>

        <div class="sx-foot">
          <span class="sx-st" :class="footTone" role="status">{{ footWord }}</span><span class="mono">{{ host }}</span><span class="mono st-path">{{ health?.home ?? "" }}</span>
          <span class="grow" />
          <button v-for="b in controls" :key="b.id" type="button" class="sx-b" :class="{ dng: b.id === 'stop' }" :disabled="!b.on" @click="act(b.id)" @blur="pressed = ''">{{ pressed === b.id ? `${LABEL[b.id]} now` : LABEL[b.id] }}</button>
          <button v-if="local" type="button" class="sx-b" :disabled="!service" @click="call('openLog')">Open logs</button>
          <button type="button" class="sx-b" @click="copyDiagnostics">Copy diagnostics</button>
        </div>
  </BasePage>
    <UpdateSheet :open="sheetOpen" :m="u.m.value" :now="clock" :can-check="u.canCheck.value" :checking="u.checking.value" :name="serverLabel" :late="late"
      @close="sheetOpen = false" @ask="u.dispatch({ type: 'ask' })" @cancel="u.dispatch({ type: 'cancel' })" @start="u.start()" @check="u.check()"
      @dismiss="u.dispatch({ type: 'dismiss' })" @reload="reload" />
</template>

<style scoped>
/* the tiles are 312 px wide: the check time has its own line, the name shows whole; the row of tiles keeps its height */
.st .sx-tile .f{flex-wrap:wrap}
.st .sx-tile .chk{flex:1 0 100%;min-width:0}
.st .sx-tile .n{white-space:normal;overflow-wrap:anywhere}
.st-k{min-width:0;overflow-wrap:anywhere}
.st-k .k{white-space:normal}
.sx-tile .f a,.sx-r a.sx-b,.st-link{text-decoration:none}
.st-link{font:var(--an-font-sx-small);color:var(--an-sx-soft)}
.st-link:hover{color:var(--an-ink)}
.st :deep(.an-sw:disabled){opacity:.8}
/* the desktop app's download: its room is there in every state */
.st-app{padding-bottom:12px}
.st-note{min-height:1.4em}
.st-bar{position:absolute;left:16px;right:16px;bottom:5px;height:3px;overflow:hidden;border-radius:2px;background:var(--an-ink-8);opacity:0;transition:opacity .2s}
.st-bar.on{opacity:1}
.st-bar i{display:block;height:100%;background:var(--an-on);transform-origin:left;transition:transform .2s linear}
/* long notes scroll in their own slot; the last lines fade, so a cut line reads as "more below" */
.st-md :deep(:is(.un-p,.un-ul,.un-h,.un-meta)){font-family:var(--an-sans)}
.st-md{max-height:80px;padding-bottom:18px;overflow:auto;overscroll-behavior:contain}
.st-md.more{mask-image:linear-gradient(var(--an-shade) 58px,transparent 80px)}
.st-p{margin:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft);overflow-wrap:anywhere}
.st-p.bad{color:var(--an-bad)}
.st-tool i{width:7px;height:7px;border-radius:50%;background:var(--an-on)}
.st-tool.no i{background:var(--an-bad)}
.st-keys{display:inline-flex;gap:8px;margin-left:8px}
.st-keys kbd{display:grid;place-items:center;width:20px;height:20px;border-radius:6px;font:var(--an-font-sx-tag);font-style:normal;color:var(--an-bg);background:var(--an-sx-soft)}
.st-path{min-width:0;overflow-wrap:anywhere}
.cf{display:grid;grid-template-rows:1fr;overflow:hidden;flex:none}
.cf-clip{min-height:0;overflow:hidden}
.cf-in{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px 16px;padding:12px 12px 12px 16px;background:color-mix(in srgb,var(--an-bad) 9%,transparent)}
.cf-tx{display:grid;gap:4px;flex:1 1 280px;min-width:0}
.cf-tx b{font:var(--an-font-sx-h)}
.cf-tx p{margin:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.cf-act{display:flex;gap:8px;margin-left:auto}
.cf-enter-active,.cf-leave-active{transition:grid-template-rows .26s var(--ease,cubic-bezier(.2,.8,.2,1)),opacity .2s}
.cf-enter-from,.cf-leave-to{grid-template-rows:0fr;opacity:0}
@media (max-width:760px){.sx-r{flex-wrap:wrap}.st-keys{display:none}}
@media (prefers-reduced-motion:reduce){.st-bar,.st-bar i{transition:none}.cf-enter-active,.cf-leave-active{transition:opacity .15s}}
</style>
