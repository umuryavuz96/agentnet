<script setup lang="ts">
// The steps of "Connect" and "Sign in", with no frame, header or close button: the host draws those (ConnectSheet.vue on the Connections
// page, the discovery window). The host gives the size; the steps fill it, or take the height that they need when the host has none.
// In: `intent` (which service and why), `active` (the host shows it: each time it turns on, the steps start again from the intent).
// Out: `close` (Cancel, Close or Done), `title` (for the host's header), `connected` (the service id, once the connection is made),
// `big` (a sign-in in a box shows its own large sheet: the host hides meanwhile and keeps this mounted), `keep` (a sign-in runs on the
// service's page: a click beside the host does not close it; Esc, X and Cancel do). Slot `done`: the host's words under
// the done step (NeedConnect.vue: what the agent gets).
// A service can give tools (an API sign-in on its own page), a browser (a window on the
// computer where agentnet runs, docs/api.md "Sign-in window"), or both with one sign-in. A next account of a service gets a name, a purpose
// line and a browser of its own. Another site needs only its address. One size for every step, so nothing jumps. How a sign-in ended
// comes with the list and the stream (connectionsStore.ts), because the owner is in another window at that moment.
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from "vue";
import "./kit.css";
import type { SignInView } from "../../../../src/net/browser/types";
import type { Client, ConnectionView, Rights, SignInRunning, SignInStart } from "../../../../src/net/connections/types";
import Icon from "../../ui/Icon.vue";
import { api, toast } from "../../ui/api";
import AnButton from "../ui/AnButton.vue";
import Loading from "../ui/Loading.vue";
import Seg from "../ui/Seg.vue";
import SignInPicture from "./SignInPicture.vue";
import SignInWindow from "./SignInWindow.vue";
import { browserForKind, connectionFor, firstName, homeOf, isThisComputer, isWeb, MAIN, nextName, noneReads, RIGHTS, sentence, siteAddress, statusOf, toolsText, whatComes, type Intent, type Kind } from "./connections";
import { conn, loadConnections, noteSignIn } from "./connectionsStore";

const props = defineProps<{ active: boolean; intent: Intent | null }>();
const emit = defineEmits<{ close: []; title: [string]; connected: [string]; big: [boolean]; keep: [boolean] }>();

type Step = "form" | "start" | "client" | "key" | "browser" | "window" | "taken" | "done";
type Use = "both" | "tools" | "web";
const OTHER = "\u0000other";
const USES: Record<Use, string> = { both: "Tools and browser", tools: "Only the tools", web: "Only the browser" };
const step = ref<Step>("form"), busy = ref(false), err = ref("");
const name = ref(""), picked = ref(""), rights = ref<Rights>("read"), use = ref<Use>("both");
const site = ref(""), account = ref(""), purpose = ref("");
const apiKey = ref(""), client = reactive({ id: "", secret: "" }), page = ref(""), returnTo = ref(""), address = ref(""), copied = ref(false);
/** agentnet's own https origin that the service did not take: the sign-in returns to this computer instead */
const refused = ref("");
const body = ref<HTMLElement | null>(null);
/** The window step: which browser and service, a typed site, whether the service was signed in before this try, and a box browser. */
const win = reactive({ browser: "", service: "", typed: false, kept: false, box: false });
const here = isThisComputer(location.hostname);
const computerName = computed(() => Object.values(conn.signIns)[0]?.computer ?? "agentnet's computer");

const other = computed(() => picked.value === OTHER);
const row = computed(() => conn.list.find((c) => c.name === name.value));
const serviceId = computed(() => (step.value === "form" ? picked.value : step.value === "window" || step.value === "taken" ? win.service : row.value?.service ?? picked.value));
const service = computed(() => conn.services.find((s) => s.id === serviceId.value));
const label = computed(() => (other.value && step.value === "form" ? "Another site" : service.value?.label ?? (serviceId.value || "the service")));
const offers = computed(() => ({ tools: !!service.value?.url, web: !!service.value?.browser || other.value }));
const uses = computed(() => (Object.keys(USES) as Use[]).filter((u) => (u === "both" ? offers.value.tools && offers.value.web : u === "tools" ? offers.value.tools : offers.value.web)).map((u) => [u, USES[u]] as const));
const withTools = computed(() => use.value !== "web" && offers.value.tools);
const withWeb = computed(() => use.value !== "tools" && offers.value.web);
/** The first account of this service is there: Connect then adds a next account, with its own name and browser. */
const taken = (id: string) => conn.list.some((c) => c.service === id && c.name === firstName(id)) || homeOf(id, conn.browsers) !== null;
const next = computed(() => props.intent?.kind === "another" || (!other.value && !!picked.value && taken(picked.value)));
const title = computed(() => {
  if (step.value === "done") return `${label.value} is connected`;
  if (step.value === "form") return next.value ? `Add another ${label.value} account` : other.value ? "Connect another site" : `Connect ${label.value}`;
  if (step.value === "key") return `Connect ${label.value}`;
  return `Sign in to ${win.typed ? win.service : label.value}`;
});
const status = computed(() => (row.value ? statusOf(row.value, service.value?.auth, label.value) : null));
const view = computed<SignInView | null>(() => (win.browser ? conn.signIns[win.browser] ?? null : null));
/** An open sign-in in a box shows in the large sheet with its picture; its end comes back to this sheet. */
const big = computed(() => step.value === "window" && !!view.value?.picture && view.value.state === "open");
watch(big, (b) => emit("big", b), { immediate: true });
watch(title, (x) => emit("title", x), { immediate: true });
watch(step, (s) => { if (s === "done" && serviceId.value) emit("connected", serviceId.value); });
/** A sign-in shows Chrome in this page, with no question (the owner's word). Only where no container service runs is it a window on agentnet's computer. */
const kind = computed<Kind>(() => (conn.box.ready ? "box" : "window"));
/** The browser of a first account (also of another site): the one of the chosen kind (connections.ts browserForKind). */
const siteHost = computed(() => { const a = siteAddress(site.value); return a ? new URL(a).hostname : ""; });
const target = computed(() => browserForKind(kind.value, other.value ? siteHost.value : picked.value, conn.browsers, conn.services));
const openRun = computed(() => Object.values(conn.signIns).find((v) => v.state === "open" || v.state === "checking") ?? null);
function pick(id: string) {
  picked.value = id; err.value = "";
  const s = conn.services.find((x) => x.id === id);
  use.value = s?.url && s.browser ? "both" : s?.url ? "tools" : "web";
}

const focusFirst = () => body.value?.querySelector<HTMLElement>("[data-first]")?.focus();
watch(() => props.active, async (open) => {
  Object.assign(client, { id: "", secret: "" }); apiKey.value = ""; // a typed secret or key does not outlive the sheet
  if (!open) return;
  busy.value = false; err.value = ""; address.value = ""; page.value = ""; rights.value = "read"; site.value = ""; account.value = ""; purpose.value = "";
  Object.assign(win, { browser: "", service: "", typed: false, kept: false, box: false });
  const i: Intent = props.intent ?? { kind: "site" };
  if (i.kind === "tools") {
    name.value = i.name; step.value = "start"; // the service comes from the row only after the step is set
    if (service.value?.auth === "key") { step.value = "key"; await nextTick(); return focusFirst(); }
    const r = row.value?.running; if (r && r.until > Date.now()) return resume(r); // the window was closed while its sign-in ran
    return void start();
  }
  if (i.kind === "browser") {
    picked.value = i.service; step.value = "start";
    const b = conn.browsers.find((x) => x.name === i.browser);
    // an account that has only tools yet: its browser is chosen as for a new one
    if (!i.typed && i.browser === MAIN && !b?.services?.[i.service]) { const t = browserForKind(kind.value, i.service, conn.browsers, conn.services); return void openWindow(t.name, i.service, false, { service: i.service, ...withKind(t.add) }); }
    return void openWindow(i.browser, i.service, i.typed, i.typed ? { address: conn.browsers.find((b) => b.name === i.browser)?.addresses?.[i.service]?.start ?? `https://${i.service}/` } : { service: i.service });
  }
  if (i.kind === "show") { const v = conn.signIns[i.browser]; if (v) { Object.assign(win, { browser: v.browser, service: v.service, typed: !conn.services.some((s) => s.id === v.service), box: v.picture }); step.value = "window"; } return; }
  if (i.kind === "add-tools") { pick(i.service); use.value = "tools"; name.value = i.name; return void add(); }
  step.value = "form";
  pick(i.kind === "another" || i.kind === "new" ? i.service : OTHER); // the discovery page chose it (Connections.vue)
  if (i.kind === "site") site.value = i.address ?? "";
  await nextTick(); focusFirst();
}, { immediate: true }); // the steps mount with their frame, already open

/** The names of this account: the connection's and the browser's, and the kind to send when the sign-in adds the browser. */
function names(): { name: string; browser: string; add: Kind | null } {
  if (!next.value) return { name: firstName(picked.value), browser: target.value.name, add: target.value.add };
  const n = nextName(picked.value, account.value, [...conn.list.map((c) => c.name), ...conn.browsers.map((b) => b.name)]);
  return { name: n, browser: n, add: null };
}
const withKind = (add: Kind | null): Record<string, string> => (add ? { kind: add } : {});
const ready = computed(() => !busy.value && (other.value ? !!siteAddress(site.value) : !!service.value) && (!next.value || !!account.value.trim()));

async function connect() {
  if (!ready.value) return;
  if (other.value) { const a = siteAddress(site.value)!, t = target.value; return void openWindow(t.name, new URL(a).hostname, true, { address: a, ...withKind(t.add) }); }
  const n = names();
  busy.value = true; err.value = "";
  try {
    // a next account keeps its name and purpose in its own browser, also when it has only tools for now
    if (next.value && !conn.browsers.some((b) => b.name === n.browser))
      await api("v1/panel/browsers", { method: "POST", body: { name: n.browser, label: account.value.trim(), ...(purpose.value.trim() ? { purpose: purpose.value.trim() } : {}), ...withKind(withWeb.value ? kind.value : null) } });
    if (withTools.value && !conn.list.some((c) => c.name === n.name))
      await api("v1/panel/connections", { method: "POST", body: { service: picked.value, name: n.name, rights: rights.value } });
    name.value = n.name;
    await loadConnections();
  } catch (e) { err.value = sentence((e as Error).message); return; } finally { busy.value = false; }
  if (!withWeb.value && service.value?.auth === "none") { step.value = "done"; return; } // no sign-in: its tools are read already
  if (!withWeb.value && service.value?.auth === "key") { step.value = "key"; return; } // the owner pastes the key next
  if (!withWeb.value) { step.value = "start"; return void start(); }
  await openWindow(n.browser, picked.value, false, { ...(withTools.value ? { connection: n.name } : { service: picked.value }), ...withKind(n.add) });
}
/** An account with a browser gets its tools: the connection is added, then its sign-in page opens. */
async function add() {
  busy.value = true; err.value = ""; step.value = "start";
  try { if (!conn.list.some((c) => c.name === name.value)) await api("v1/panel/connections", { method: "POST", body: { service: picked.value, name: name.value, rights: rights.value } }); await loadConnections(); }
  catch (e) { err.value = sentence((e as Error).message); return; } finally { busy.value = false; }
  await start();
}

/** Open the sign-in window of a browser (docs/api.md "Sign-in window"). One window at a time in all of agentnet. */
async function openWindow(browser: string, svc: string, typed: boolean, req: Record<string, string>) {
  if (busy.value) return;
  const rec = conn.browsers.find((b) => b.name === browser);
  Object.assign(win, { browser, service: svc, typed, kept: rec?.services?.[svc]?.state === "signed-in", box: rec ? rec.kind === "box" : req.kind === "box" });
  if (openRun.value) { step.value = "taken"; return; }
  busy.value = true; err.value = "";
  if (win.box) step.value = "start"; // a box can take minutes to start: the start step says why
  // no frame comes while a box starts: the list is read again, so the row shows the sign-in when the sheet is closed
  const poll = win.box ? setInterval(() => void loadConnections(), 3000) : undefined;
  try {
    const r = await api<{ signIn: SignInView }>(`v1/panel/browsers/${browser}/sign-in`, { method: "POST", body: req });
    noteSignIn(r.signIn);
    if (win.browser !== browser) return; // the sheet shows another sign-in now
    win.service = r.signIn.service; step.value = "window";
    void loadConnections();
  } catch (e) {
    await loadConnections();
    if (win.browser !== browser) return;
    if (openRun.value) step.value = "taken";
    else {
      err.value = sentence((e as Error).message); step.value = step.value === "form" ? "form" : "start";
      if (!props.active) toast(`The sign-in to ${label.value} did not open. ${err.value}`); // the sheet was closed while the box started
    }
  } finally { busy.value = false; clearInterval(poll); }
}
/** The sign-in of the sheet ended before its window opened (a box that did not start while the sheet was closed): say so, not a spinner. */
watch(view, (v) => { if (!v && step.value === "window" && !busy.value) { err.value = "The sign-in ended before its window opened."; step.value = "start"; } });
async function windowCall(op: "done" | "cancel") {
  busy.value = true;
  try { const r = await api<{ signIn: SignInView }>(`v1/panel/browsers/${win.browser}/sign-in/${op}`, { method: "POST" }); noteSignIn(r.signIn); }
  catch (e) { err.value = sentence((e as Error).message); await loadConnections(); } finally { busy.value = false; }
}
const again = () => void openWindow(win.browser, win.service, win.typed, win.typed ? { address: conn.browsers.find((b) => b.name === win.browser)?.addresses?.[win.service]?.start ?? `https://${win.service}/` } : { service: win.service });
/** The site did not take the browser: its tools are the other way in, signed in on the service's own page. */
function useTools() { picked.value = win.service; use.value = "tools"; name.value = connectionFor(win.browser, win.service, conn.browsers); void add(); }
function showOpen() { const v = openRun.value; if (!v) return; Object.assign(win, { browser: v.browser, service: v.service, typed: !conn.services.some((s) => s.id === v.service), kept: false, box: v.picture }); step.value = "window"; }
const otherLabel = computed(() => { const v = openRun.value; return v ? conn.services.find((s) => s.id === v.service)?.label ?? v.service : ""; });

/** Ask for the sign-in page of the tools. `own`: the client ID that the owner made. */
/** The owner's API key: kept by agentnet (secret.json) and tested at once by reading the tools. A refused key is cleared here too. */
/** Where the owner makes a key: the list's key page, else the service's own page from the list (`home`). Never a made-up address. */
const keyHelp = computed(() => {
  const s = service.value, h = s?.key?.help || s?.home, make = !!s?.key?.help;
  try { const u = h ? new URL(h) : null; return u && u.protocol === "https:" ? { url: h!, host: u.host, make } : null; } catch { return null; }
});
/** `fromEnv`: the key that the owner's env file holds (Service.keyFrom); the value stays on the server. */
async function sendKey(fromEnv = false) {
  const k = apiKey.value.trim();
  if ((!k && !fromEnv) || busy.value) return;
  busy.value = true; err.value = "";
  try { await api(`v1/panel/connections/${encodeURIComponent(name.value)}/key`, { method: "POST", body: fromEnv ? { from: "env" } : { key: k } }); apiKey.value = ""; await loadConnections(); step.value = "done"; }
  catch (e) { apiKey.value = ""; err.value = sentence((e as Error).message); focusFirst(); }
  finally { busy.value = false; }
}
/** Read rights, and no tool says that it only reads: give the connection all its tools (a service with no sign-in or with a key). */
async function allowAll() {
  if (busy.value) return;
  busy.value = true; err.value = "";
  try { await api(`v1/panel/connections/${encodeURIComponent(name.value)}`, { method: "PATCH", body: { rights: "all" } }); await loadConnections(); }
  catch (e) { err.value = sentence((e as Error).message); }
  finally { busy.value = false; }
}
async function start(own?: Client) {
  if (busy.value) return;
  busy.value = true; err.value = ""; address.value = "";
  const at = name.value;
  try {
    // the page's own origin: the service returns there when it is https and the server sees the same (docs/api.md "The return address")
    const r = await api<SignInStart>(`v1/panel/connections/${at}/sign-in`, { method: "POST", body: { origin: location.origin, ...(own ? { client: own } : {}) } });
    if (!props.active || at !== name.value) return;
    if ("needsClient" in r) { returnTo.value = r.returnTo; step.value = "client"; return; }
    if (!isWeb(r.url)) throw new Error("the sign-in page of the service has no web address");
    client.secret = "";
    page.value = r.url; returnTo.value = r.returnTo; refused.value = r.refused ?? "";
    await loadConnections();
    if (row.value) row.value.signIn = null; // the end of the sign-in before this one
    step.value = "browser"; if (!far.value) openPage(); // else the owner reads where it returns first
  } catch (e) { if (at === name.value) err.value = sentence((e as Error).message); } finally { busy.value = false; }
}
const openPage = () => { window.open(page.value, "_blank", "noopener"); };
/** The started sign-in of the connection, again: its page and its paste box, no new start. */
function resume(r: SignInRunning) { page.value = r.url; returnTo.value = r.returnTo; refused.value = r.refused ?? ""; err.value = ""; step.value = "browser"; }
/** The service returns to loopback (agentnet's computer), and this page is open on another device: say so before its page opens. */
const far = computed(() => { try { return !here && isThisComputer(new URL(returnTo.value).hostname); } catch { return false; } });
const sendClient = () => { const id = client.id.trim(), secret = client.secret.trim(); if (id) void start({ id, ...(secret ? { secret } : {}) }); };
function otherClient() { err.value = ""; Object.assign(client, { id: "", secret: "" }); step.value = "client"; }

/** The paste field: the address of the page that did not open on the other computer. */
async function finish() {
  if (busy.value || !address.value.trim()) return;
  busy.value = true; err.value = "";
  try {
    const r = await api<{ connection: ConnectionView }>("v1/panel/connections/finish", { method: "POST", body: { address: address.value.trim() } });
    await loadConnections(); name.value = r.connection.name; step.value = "done";
  } catch (e) { err.value = sentence((e as Error).message); } finally { busy.value = false; }
}
/** While the owner signs in on the service's page (another tab, or a phone that returned to agentnet's own address), the list is read
 *  again every few seconds and when this tab shows again: the stream reaches only the Connections page, and a hidden tab gets no frame. */
let looking: ReturnType<typeof setInterval> | undefined;
const look = () => { if (!document.hidden) void loadConnections(); };
watch(() => props.active && step.value === "browser", (on) => {
  clearInterval(looking); document.removeEventListener("visibilitychange", look);
  if (on) { looking = setInterval(look, 3000); document.addEventListener("visibilitychange", look); }
  emit("keep", on); // from the service's page until done or Cancel, a click beside the window does not lose the sign-in
}, { immediate: true });
onBeforeUnmount(() => { clearInterval(looking); document.removeEventListener("visibilitychange", look); emit("keep", false); });
watch(() => (step.value === "browser" ? row.value?.signIn : null), (end) => {
  if (!end) return;
  if (end.ok) { err.value = ""; step.value = "done"; } else { err.value = sentence(end.reason ?? ""); step.value = "start"; }
});
const copy = () => navigator.clipboard.writeText(returnTo.value).then(() => { copied.value = true; setTimeout(() => { copied.value = false; }, 1500); }, () => {});
</script>

<template>
  <SignInPicture v-if="active && big && view" :view="view" :label="win.typed ? win.service : label" :typed="win.typed" :busy="busy" @done="windowCall('done')" @cancel="windowCall('cancel')" @close="emit('close')" />
  <div class="cs">

    <div ref="body" class="steps">
      <Transition name="cn-step" mode="out-in" @after-enter="focusFirst">
        <form v-if="step === 'form'" key="form" class="step" @submit.prevent="connect">
          <p v-if="!other && !next && service?.about" class="about">{{ service.about }}<template v-if="service.maker"> · <span class="mono">{{ service.maker }}</span></template></p>
          <div v-if="other" class="f">
            <label for="cn-site">Its web address</label>
            <input id="cn-site" v-model="site" class="an-k-field" data-first type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="shop.example" aria-describedby="cn-site-hint" />
            <p id="cn-site-hint">agentnet opens this address. Sign in there as you always do.</p>
          </div>
          <div v-if="next" class="two-f">
            <div class="f"><label for="cn-account">Name of this account</label><input id="cn-account" v-model="account" class="an-k-field" :data-first="intent?.kind === 'another' ? '' : undefined" type="text" maxlength="40" autocomplete="off" placeholder="Work" /></div>
            <div class="f grow"><label for="cn-purpose">What it is for</label><input id="cn-purpose" v-model="purpose" class="an-k-field" type="text" maxlength="200" autocomplete="off" placeholder="Mail of the office" /></div>
          </div>
          <div v-if="uses.length > 1" class="f">
            <span>What may your agents use?</span>
            <Seg v-model="use" :items="uses" fill label="What may your agents use?" />
            <p>{{ use === "both" ? "One sign-in gives both." : use === "tools" ? `Agents use ${label}'s own tools on your data.` : `Agents open ${label} as you, in agentnet's own browser.` }}</p>
          </div>
          <div v-if="withTools" class="f">
            <span>The tools may</span>
            <Seg v-model="rights" :items="RIGHTS" fill label="The tools may" />
          </div>
          <p v-if="!other && !withWeb && service" class="note"><Icon name="info" :size="15" /><span>{{ whatComes(service) }}</span></p>
          <p v-if="withWeb && !conn.box.ready && conn.box.reason" class="note"><Icon name="monitor" :size="15" /><span>The sign-in opens in a window on {{ here ? "this computer" : computerName }}. {{ conn.box.reason }}</span></p>
          <p v-if="withWeb" class="note"><Icon name="info" :size="15" /><span><b>A signed-in browser is never read only.</b> On {{ other ? "this site" : label }}, an agent with the browser can do all that you can there. You choose which agents get it.</span></p>
          <p class="say" :class="{ bad: err }" :role="err ? 'alert' : undefined">{{ err }}</p>
          <div class="act"><AnButton @click="emit('close')">Cancel</AnButton><AnButton kind="primary" type="submit" :disabled="!ready">Connect</AnButton></div>
        </form>

        <SignInWindow v-else-if="step === 'window' && view" key="window" :view="view" :label="win.typed ? win.service : label" :tools="!!service?.url" :kept="win.kept" :typed="win.typed" :busy="busy"
          @done="windowCall('done')" @cancel="windowCall('cancel')" @close="emit('close')" @again="again" @tools="useTools" />

        <div v-else-if="step === 'taken'" key="taken" class="step">
          <div class="mid"><span class="stc warn">Wait</span><p class="big">A sign-in to {{ otherLabel }} is open.</p><p>Finish or cancel it first. One window opens at a time.</p></div>
          <div class="act"><AnButton @click="emit('close')">Close</AnButton><AnButton kind="primary" data-first @click="showOpen">Show that sign-in</AnButton></div>
        </div>

        <div v-else-if="step === 'start' || step === 'window'" key="start" class="step">
          <div class="mid">
            <template v-if="err && !busy"><span class="stc bad">Not signed in</span><p class="big" role="alert">{{ err }}</p></template>
            <template v-else-if="win.box && busy"><p class="wait" role="status"><Loading inline />Chrome starts.</p><p class="late">The first time, agentnet gets Google Chrome for Linux (about 150 MB, from dl.google.com): that takes some minutes. You can close this. The row of {{ label }} shows it.</p></template>
            <p v-else class="wait" role="status"><Loading inline />{{ step === "window" || withWeb ? "Opening the window…" : `Asking ${label} for its sign-in page…` }}</p>
          </div>
          <div class="act"><AnButton @click="emit('close')">Close</AnButton><AnButton v-if="err && !busy" kind="primary" data-first @click="win.browser ? again() : start()">Try again</AnButton></div>
        </div>

        <form v-else-if="step === 'client'" key="client" class="step" autocomplete="off" @submit.prevent="sendClient">
          <p>{{ label }} needs a client ID that you make on its site. Choose the type for a desktop app, and give it this return address.</p>
          <div v-if="returnTo" class="ret"><code>{{ returnTo }}</code><button type="button" @click="copy">{{ copied ? "Copied" : "Copy" }}</button></div>
          <a v-if="service?.clientHelp" class="lnk" :href="service.clientHelp" target="_blank" rel="noopener noreferrer">Where do I get this?<Icon name="external-link" :size="13" /></a>
          <div class="f"><label for="cn-id">Client ID</label><input id="cn-id" v-model="client.id" class="an-k-field" data-first type="text" autocomplete="off" autocapitalize="off" spellcheck="false" /></div>
          <div class="f"><label for="cn-secret">Client secret, if it gave one</label><input id="cn-secret" v-model="client.secret" class="an-k-field" type="password" autocomplete="new-password" /></div>
          <p class="say" :class="{ bad: err }" :role="err ? 'alert' : undefined">{{ err }}</p>
          <div class="act"><AnButton @click="emit('close')">Cancel</AnButton><AnButton kind="primary" type="submit" :disabled="busy || !client.id.trim()">Continue</AnButton></div>
        </form>

        <form v-else-if="step === 'browser'" key="browser" class="step" @submit.prevent="finish">
          <!-- the service returns to agentnet's computer, and this is another device: the owner reads that first, and pastes -->
          <template v-if="far">
            <p class="note"><Icon name="info" :size="15" /><span><template v-if="refused">{{ label }} does not take agentnet's address {{ refused }}. </template>After you agree, {{ label }} sends you to 127.0.0.1, which opens only on agentnet's computer. Copy the address of that page and paste it here.</span></p>
            <AnButton kind="primary" icon="external-link" data-first @click="openPage">Open the page of {{ label }}</AnButton>
          </template>
          <div v-else class="mid">
            <p class="wait" role="status"><Loading inline />Waiting for you to agree on the page of {{ label }}</p>
            <AnButton kind="primary" icon="external-link" data-first @click="openPage">Open the page again</AnButton>
          </div>
          <div class="f">
            <label for="cn-address">{{ far ? "The address of the page that did not open" : "Did you land on a page that does not open?" }}</label>
            <div class="paste"><input id="cn-address" v-model="address" class="an-k-field" type="text" inputmode="url" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Paste its address" :aria-invalid="!!err" aria-describedby="cn-address-hint" /><AnButton type="submit" :disabled="busy || !address.trim()">Finish</AnButton></div>
            <p v-if="!far" id="cn-address-hint">That happens when you sign in from another computer.</p>
          </div>
          <p class="say" :class="{ bad: err }" :role="err ? 'alert' : undefined">{{ err }}</p>
          <div class="act sp"><div class="two"><button type="button" class="lnk" :disabled="busy" @click="start()">Start again</button><button type="button" class="lnk" :disabled="busy" @click="otherClient">Use another client ID</button></div><AnButton @click="emit('close')">Cancel</AnButton></div>
        </form>

        <form v-else-if="step === 'key'" key="key" class="step" @submit.prevent="sendKey()">
          <div v-if="service?.keyFrom?.found" class="f">
            <AnButton icon="key-round" :disabled="busy" @click="sendKey(true)">Use the key you have</AnButton>
            <p>agentnet takes {{ service.keyFrom.name }} from your env file and tests it. The key stays on this computer. Or paste another one.</p>
          </div>
          <div class="f">
            <label for="cn-key">API key of {{ label }}</label>
            <input id="cn-key" v-model="apiKey" class="an-k-field" data-first type="password" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="cn-key-hint" />
            <p id="cn-key-hint">agentnet keeps the key and sends it to {{ label }} only. Your agents never see it.</p>
          </div>
          <a v-if="keyHelp" class="lnk" :href="keyHelp.url" target="_blank" rel="noopener noreferrer"><Icon name="external-link" :size="13" />{{ keyHelp.make ? `Make a key on ${keyHelp.host}` : `Its page on ${keyHelp.host}` }}</a>
          <p class="say" :class="{ bad: err }" :role="err ? 'alert' : undefined">{{ err }}</p>
          <div class="act"><AnButton @click="emit('close')">Cancel</AnButton><AnButton kind="primary" type="submit" :disabled="!apiKey.trim() || busy">{{ busy ? "Testing the key…" : "Save and test" }}</AnButton></div>
        </form>

        <div v-else key="done" class="step">
          <div class="mid">
            <template v-if="row && status"><span class="stc" :class="status.tone">{{ status.word }}</span><p class="big">{{ toolsText(row) }}</p><p v-if="row.reason || row.unproven">{{ status.note }}</p></template>
            <p v-if="err" class="say bad" role="alert">{{ err }}</p>
            <slot name="done" />
          </div>
          <div class="act">
            <AnButton v-if="row && noneReads(row) && (service?.auth === 'none' || service?.auth === 'key')" :disabled="busy" @click="allowAll">Allow all its tools</AnButton>
            <AnButton kind="primary" data-first @click="emit('close')">Done</AnButton>
          </div>
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
/* the steps fill a frame of a fixed size, or take their own height in a frame that fits them */
.cs{flex:1;min-height:0;display:flex;flex-direction:column;gap:12px}
/* a normal start takes a second: the words about the first time come only when it takes longer */
.late{opacity:0;animation:late .2s ease 2.5s forwards}@keyframes late{to{opacity:1}}
.steps{flex:1;min-height:0;display:flex}
.step{flex:1;min-width:0;display:flex;flex-direction:column;gap:14px;margin:0}
.f{display:flex;flex-direction:column;gap:6px;min-width:0;font:var(--an-font-card-title)}
.two-f{display:flex;gap:12px}
.two-f .f:first-child{flex:0 0 170px}
.two-f .grow{flex:1}
p{margin:0;font:var(--an-font-small);color:var(--an-muted);overflow-wrap:anywhere}
.note{display:flex;gap:10px;padding:12px 14px;border-radius:var(--an-radius-field);background:color-mix(in srgb,var(--an-sel) 10%,transparent);color:var(--an-ink)}
.note>.icon{margin-top:2px;color:var(--an-sel)}
/* a message keeps its two lines, so the buttons stay in their place */
.say{min-height:35px;margin-top:auto}
.say.bad{color:var(--an-bad)}
.act{display:flex;justify-content:flex-end;gap:8px}
.act.sp{justify-content:space-between;align-items:center}
.mid{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center}
.mid .big{font:var(--an-font-reading);color:var(--an-ink);max-width:38ch}
.wait{display:flex;align-items:center;gap:8px;color:var(--an-ink)}
.two{display:flex;gap:16px}
.lnk{display:inline-flex;align-items:center;gap:5px;align-self:flex-start;min-height:24px;padding:0;border:0;background:none;color:var(--an-sel);font:var(--an-font-small);text-decoration:none;cursor:pointer}
.lnk:hover{text-decoration:underline}
.lnk:disabled{opacity:.5;pointer-events:none}
.ret{display:flex;align-items:center;gap:8px;min-height:36px;padding:0 4px 0 12px;border-radius:var(--an-radius-field);background:var(--an-ink-6);--an-r:var(--an-radius-field);--an-inset:4px}
.ret code{flex:1;min-width:0;font:var(--an-font-sx-mono);overflow-wrap:anywhere;user-select:all}
.ret button{height:28px;min-width:64px;padding:0 10px;border:0;border-radius:var(--an-r-in);background:var(--an-ink-8);font:var(--an-font-button-sm);cursor:pointer}
.paste{display:flex;gap:8px}
.paste .an-k-field{flex:1;width:auto;min-width:0}
.cn-step-enter-active,.cn-step-leave-active{transition:opacity var(--an-dur-page) var(--an-ease-page)}
.cn-step-enter-from,.cn-step-leave-to{opacity:0}
</style>
