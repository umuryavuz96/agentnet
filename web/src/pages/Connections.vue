<script setup lang="ts">
// Connections: the hub of what agents can use (docs/api.md "Connections", "Browsers", "Every server of the library"). One centred column:
// the connected accounts first, each with its Tools (an API sign-in) and its Browser (a service in agentnet's own browser), who uses it,
// and the ways to repair or remove it; then the programs on this computer; then the owner's own services with no connection yet.
// "Connect new" opens the discovery page. Data and live changes: next/pagekit/connectionsStore.ts; the model: connections.ts accountsOf; the sign-in: ConnectSheet.vue.
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Logo from "../next/chat/Logos/Logo.vue";
import ConnectSheet from "../next/pagekit/ConnectSheet.vue";
import ConnectFlow from "../next/pagekit/ConnectFlow.vue";
import WhoSheet, { type WhoTarget } from "../next/pagekit/WhoSheet.vue";
import ChipLine from "../next/pagekit/ChipLine.vue";
import { usedChips, whoPath, whoQuery, type Choice, type WhoAnswer } from "../next/pagekit/who";
import Confirm from "../next/pagekit/Confirm.vue";
import { accountsOf, browserStatusOf, connectionFor, endOf, rowSignIns, isThisComputer, MAIN, sentence, statusOf, toolsText, usedText, type Account, type Intent } from "../next/pagekit/connections";
import { conn, loadConnections, showConnections } from "../next/pagekit/connectionsStore";
import { vMore } from "../next/pagekit/more";
import Icon from "../ui/Icon.vue";
import { api, toast } from "../ui/api";
import Discover from "../next/pagekit/Discover.vue";
import type { Card, Filter } from "../next/pagekit/discover";
import type { ServiceAuth } from "../../../src/net/catalog/types";
import { catalogOf, loadCatalog, logoOf } from "../next/pagekit/catalogStore";
import { route, toHash } from "../router";

let stop = () => {};
onMounted(() => { stop = showConnections(); });
onBeforeUnmount(() => stop());

/** Services before sites typed by address: a typed site has no tools. */
const accounts = computed(() => { const all = accountsOf(conn.list, conn.services, conn.browsers, conn.signIns); return [...all.filter((a) => !a.typed), ...all.filter((a) => a.typed)]; });
/** The owner's own services (library/servers.json) that have no account yet. */
const notYet = computed(() => conn.services.filter((s) => s.from === "own" && !accounts.value.some((a) => a.service === s.id)));

// The programs of library/servers.json: they run on this computer, need no sign-in, and a type gets one in the `servers` of its setup.
interface Program { id: string; label: string; about?: string; command: string; keys: string[]; env: string[]; types: string[] }
const programs = ref<Program[] | null>(null), programsErr = ref("");
async function loadPrograms() {
  try { programs.value = (await api<{ programs: Program[] }>("v1/panel/programs")).programs; programsErr.value = ""; }
  catch (e) { programsErr.value = sentence((e as Error).message); }
}
onMounted(loadPrograms);
// The window opens where agentnet runs: on this computer, or on another one that has its name.
const computerOf = (v: { computer: string }) => (isThisComputer(location.hostname) ? "this computer" : v.computer);
const web = (a: Account) => browserStatusOf(a, computerOf);
const signIns = (a: Account) => rowSignIns(!!a.tools && !!statusOf(a.tools, authOf(a.tools.service), a.label).signIn, web(a).again);
const sheet = ref<Intent | null>(null);

// "Connect new" opens the discovery window over this page (#/connections?add=services, Discover.vue): picks, uses, starter sets and
// categories of the public catalog (docs/api.md "Public catalog"), the owner's own services and another site. Connecting is the next
// step in the same window (ConnectFlow.vue); the rows of this page use the same flow in ConnectSheet.vue.
const adding = computed(() => route.value.query.add === "services");
const catalog = catalogOf("services");
let fromList = false;
function discover() { fromList = true; location.hash = toHash({ page: "connections", query: { add: "services" } }); }
function backToList() { if (fromList) { fromList = false; history.back(); } else location.replace(toHash({ page: "connections", query: {} })); }
/** The list of services is read again with the catalog, so a service of the catalog is there for the flow. */
async function readCatalog(fresh = false) { await loadCatalog("services", fresh); await loadConnections(); }
watch(adding, (a) => { if (a) void readCatalog(); }, { immediate: true });
const SITE = "-site";
interface ServiceCard extends Card { logo?: boolean; color?: string; auth?: ServiceAuth; home?: string; keyHelp?: string }
const cards = computed<ServiceCard[]>(() => {
  const own = conn.services.filter((s) => s.from === "own"), mine = new Set(own.map((s) => s.id));
  const listed = new Map((catalog.view?.items ?? []).map((c) => [c.id, c]));
  return [
    // an own service that the list also has keeps the list's line, words and logo, so a search finds it
    ...own.map((s): ServiceCard => { const c = listed.get(s.id), use = s.url && s.browser ? "Tools and a browser" : s.url ? "Tools" : "A browser";
      return { id: s.id, label: s.label, about: c?.about || use, category: c?.category ?? "own", words: c?.words ?? [], maker: c?.maker, logo: c?.logo, color: c?.color, auth: s.auth, home: c?.home, keyHelp: c?.key?.help, group: "top" }; }),
    { id: SITE, label: "Another site", about: "Any site with a web address, in agentnet's own browser", category: "own", words: ["web", "address", "url", "site"], group: "top" },
    ...(catalog.view?.items ?? []).filter((c) => !mine.has(c.id)).map((c): ServiceCard => ({
      id: c.id, label: c.label, about: c.about, category: c.category, words: c.words, maker: c.maker, logo: c.logo, color: c.color, auth: c.auth, home: c.home, keyHelp: c.key?.help,
      group: "list",
    })),
  ];
});
/** The filters of a category: what connecting asks for, the property that decides (the service's auth kind). */
const FILTERS: Filter<ServiceCard>[] = [
  { id: "none", label: "No sign-in", test: (c) => c.auth === "none" },
  { id: "sign-in", label: "Sign-in", test: (c) => c.auth === "oauth" || c.auth === "oauth-client" },
  { id: "key", label: "API key", test: (c) => c.auth === "key" },
];
const hostOf = (u?: string) => { try { return u ? new URL(u).host : ""; } catch { return ""; } };
/** What connecting asks for, in one line, from the service's auth kind. */
function asks(c: ServiceCard): { icon: "check" | "user" | "key-round" | "globe"; text: string } {
  if (c.id === SITE) return { icon: "globe", text: "Its web address. You sign in there as you always do, in agentnet's own browser." };
  if (c.auth === "none") return { icon: "check", text: "Nothing: no sign-in and no key. Your agents can use it at once." };
  if (c.auth === "key") return { icon: "key-round", text: `An API key${c.keyHelp ? ` that you make on ${hostOf(c.keyHelp)}` : ""}. agentnet keeps it and sends it to ${c.label} only.` };
  if (c.auth === "oauth-client") return { icon: "user", text: `A client ID that you make on the site of ${c.label} first, then you sign in once.` };
  return { icon: "user", text: `You sign in once on the page of ${c.maker || c.label}. Your agents use the sign-in and never see it.` };
}
const authOf = (id: string) => conn.services.find((s) => s.id === id)?.auth;
const keyed = (id: string) => authOf(id) === "key";
/** Connected: agents can use it now. A connection that still waits for its sign-in or key is not. */
const connected = (id: string) => conn.list.some((c) => c.service === id && c.state === "ready") || conn.browsers.some((b) => b.services?.[id]?.state === "signed-in");
const isOn = (c: Card) => c.id !== SITE && connected(c.id);
/** The flow of the window's connecting step. A service with a connection that is not finished (no sign-in or no key yet) goes on with
 *  that one, not a second account. A typed address that matched no service goes to another site. */
const siteQ = ref("");
function intentFor(c: Card): Intent {
  if (c.id === SITE) return { kind: "site", ...(siteQ.value ? { address: siteQ.value } : {}) };
  const open = connected(c.id) ? undefined : conn.list.find((x) => x.service === c.id && x.state !== "ready");
  return open ? { kind: "tools", name: open.name } : connected(c.id) ? { kind: "another", service: c.id } : { kind: "new", service: c.id };
}
const win = ref<{ connect: (id: string) => void } | null>(null);
function anotherSite(q: string) { siteQ.value = q; win.value?.connect(SITE); }
const readyRow = (id: string) => conn.list.find((c) => c.service === id && c.state === "ready") ?? null;
/** The window's end view says what the row and the sheet say (statusOf): a key the service has not checked yet is saved, not connected. */
const endOfCard = (c: { id: string; label: string }) => { const r = readyRow(c.id); return r ? endOf(statusOf(r, authOf(c.id), c.label), c.label) : null; };
/** "Choose agents" at the end of a connecting: the window closes, and the sheet of who uses the new account opens on this page. */
function chooseAgents(id: string) {
  backToList();
  const a = accounts.value.find((x) => x.service === id && x.account === null) ?? accounts.value.find((x) => x.service === id);
  if (a && whoQuery(a)) setTimeout(() => { choosing.value = accountTarget(a); }, 0);
}
function sheetClosed() { sheet.value = null; }
/** The first account is there, so the service can get another one. A service with no sign-in, no key and no browser has one account
 *  only: a second one would be the same. */
const canAnother = (a: Account) => a.account === null && !a.typed && (a.hasBrowser || a.hasTools) && (!!a.tools || a.inBrowser) && (a.hasBrowser || authOf(a.service) !== "none");
const browserAgain = (a: Account): Intent => ({ kind: "browser", browser: a.browser, service: a.service, typed: a.typed });
const addTools = (a: Account): Intent => ({ kind: "add-tools", service: a.service, name: connectionFor(a.browser, a.service, conn.browsers) });
/** An open sign-in comes back after a reload of the page, and when another page asks for it (the question's Allow): never a sign-in
 *  that waits with no sheet. */
let looked = false;
const isOpen = (v: { state: string } | undefined) => v?.state === "open" || v?.state === "checking";
watch(() => conn.loaded, (loaded) => {
  if (!loaded || looked) return;
  looked = true;
  const v = Object.values(conn.signIns).find(isOpen);
  if (v && !sheet.value && !conn.show) sheet.value = { kind: "show", browser: v.browser };
}, { immediate: true });
// The list read before the ask can be older than the sign-in that it asks for: the page waits for that sign-in in the list (each read
// of the list replaces the one before, so an answer of one read is not the list), for 20 s at most.
let wanted: { browser: string; until: number } | null = null;
watch(() => conn.show, (want) => {
  if (!want) return;
  conn.show = null; wanted = { browser: want, until: Date.now() + 20_000 };
  void loadConnections();
}, { immediate: true });
watch(() => conn.signIns, (runs) => {
  if (!wanted) return;
  if (Date.now() > wanted.until) { wanted = null; return; }
  if (isOpen(runs[wanted.browser])) { sheet.value = { kind: "show", browser: wanted.browser }; wanted = null; }
}, { immediate: true });

// Who uses each account: its Tools and its Browser, from the setups of the agent types (who.ts). Read again when an account changes.
const used = reactive<Record<string, Choice[]>>({}), choosing = ref<WhoTarget | null>(null);
const accountTarget = (a: Account): WhoTarget => ({ key: a.key, title: a.account ? `${a.label} (${a.account})` : a.label, query: whoQuery(a)!, service: a.label });
const programTarget = (p: Program): WhoTarget => ({ key: `program/${p.id}`, title: p.label, query: { server: p.id } });
function saved() { void loadUsed(); void loadConnections(); void loadPrograms(); }
async function loadUsed() {
  for (const a of accounts.value) {
    const q = whoQuery(a);
    if (!q) { delete used[a.key]; continue; }
    try { used[a.key] = (await api<WhoAnswer>(whoPath(q))).types; } catch { /* the row keeps what it showed */ }
  }
}
watch(() => accounts.value.map((a) => `${a.key} ${a.tools?.name ?? ""} ${a.inBrowser}`).join(), loadUsed, { immediate: true });
const chipsOf = (a: Account) => usedChips(used[a.key] ?? []).map((c) => ({ ...c, text: usedText(a.tools?.usedBy.find((u) => u.type === c.type) ?? { type: c.type, agents: 0 }) }));

const asked = ref<{ a: Account; at: HTMLElement } | null>(null), removing = ref("");
/** What goes when the owner removes an account: its tools' sign-in, and its browser or only its part of the shared browser. */
function removeNote(a: Account): string {
  const parts: string[] = [];
  if (a.tools) parts.push(`This ends the sign-in of the tools to ${a.label}.`);
  if (a.inBrowser) {
    const others = conn.browsers.find((b) => b.name === a.browser);
    const shared = Object.keys({ ...others?.services, ...others?.addresses }).filter((s) => s !== a.service).length > 0;
    parts.push(shared
      ? `agentnet's browser signs out of ${a.label}: its cookies go. The other sites in that browser stay signed in, unless they share that account.`
      : `The browser ${a.account ?? a.browser} and its sign-in are deleted.`);
  }
  if (a.tools?.usedBy.length) parts.push(`It stops for ${a.tools.usedBy.map(usedText).join(", ")}.`);
  return parts.join(" ");
}
async function remove() {
  const a = asked.value!.a;
  asked.value = null; removing.value = a.key;
  try {
    if (a.tools) await api(`v1/panel/connections/${a.tools.name}`, { method: "DELETE" });
    if (a.inBrowser) {
      const b = conn.browsers.find((x) => x.name === a.browser);
      const shared = Object.keys({ ...b?.services, ...b?.addresses }).some((s) => s !== a.service);
      await api(shared ? `v1/panel/browsers/${a.browser}/services/${a.service}` : `v1/panel/browsers/${a.browser}`, { method: "DELETE" });
    } else if (a.browser !== MAIN && conn.browsers.some((x) => x.name === a.browser)) await api(`v1/panel/browsers/${a.browser}`, { method: "DELETE" }); // the name of a tools-only account
    await loadConnections(); toast(`Removed ${a.account ? `${a.label} (${a.account})` : a.label}`);
  } catch (e) { toast(sentence((e as Error).message)); await loadConnections(); } finally { removing.value = ""; }
}
</script>

<template>
  <Discover ref="win" :open="adding" title="Connect a service" placeholder="Search services by name, use or maker" :cards="cards" :categories="catalog.view?.categories ?? []" :end-of="endOfCard"
    :curated="catalog.view?.curated ?? null" :view="catalog.view" :loading="catalog.loading" :refreshing="catalog.refreshing" :err="catalog.err"
    :on="isOn" on-word="Connected" plus="Connect" plus-to="step" uses-label="What do you want to do?" because-label="Because you use" own-label="Your own" :filters="FILTERS"
    @close="backToList" @refresh="readCatalog(true)" @agents="chooseAgents">
    <template #mark="{ card }"><Icon v-if="card.id === SITE" name="globe" :size="22" /><Logo v-else :server="card.id" :size="26" v-bind="logoOf(card)" /></template>
    <template #body="{ card }">
      <div class="asks"><h4>What connecting asks for</h4><p><Icon :name="asks(card).icon" :size="16" />{{ asks(card).text }}</p>
        <a v-if="card.home" class="lnk" :href="card.home" target="_blank" rel="noopener noreferrer"><Icon name="external-link" :size="13" />Its page on {{ hostOf(card.home) }}</a></div>
    </template>
    <template #side="{ card }">
      <h4 class="sd">What connecting asks for</h4><p class="sd"><Icon :name="asks(card).icon" :size="15" />{{ asks(card).text }}</p>
      <a v-if="card.keyHelp && card.auth === 'key'" class="lnk sd" :href="card.keyHelp" target="_blank" rel="noopener noreferrer"><Icon name="external-link" :size="13" />Get a key on {{ hostOf(card.keyHelp) }}</a>
      <a v-else-if="card.home" class="lnk sd" :href="card.home" target="_blank" rel="noopener noreferrer"><Icon name="external-link" :size="13" />Its page on {{ hostOf(card.home) }}</a>
    </template>
    <template #step="{ card, title, big, done, close }"><!-- the flow picks its service from the connections list once: an address that opens this step waits for that list -->
      <ConnectFlow v-if="conn.loaded" :key="card.id" :active="adding" :intent="intentFor(card)" @title="title" @big="big" @connected="done" @close="close" /></template>
    <template #end="{ card }"><p v-if="readyRow(card.id)" class="s">{{ toolsText(readyRow(card.id)!) }}</p></template>
    <template #none="{ q }"><p>No service matches "{{ q }}". You can sign in to any site in agentnet's own browser.</p><button type="button" class="sx-b pri" @click="anotherSite(q)"><Icon name="globe" :size="14" />Another site: {{ q }}</button></template>
  </Discover>
  <div class="sx cn">
    <div v-more class="hub sx-fill">
      <div class="col">
        <div class="sx-top">
          <h1>Connections</h1>
          <div class="acts"><button type="button" class="sx-b pri" @click="discover"><Icon name="plus" :size="14" />Connect new</button></div>
        </div>
        <p class="sub">Sign in once per service. Your agents use it and never see the key.</p>

        <div v-if="conn.err" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">Could not read the connections: {{ conn.err }}</span><button type="button" class="sx-b" @click="loadConnections">Retry</button></div>

        <p v-if="!conn.loaded && !conn.err" class="sx-card msg" role="status">Reading the connections…</p>

        <template v-else-if="conn.loaded">
          <section class="sx-sec" aria-labelledby="cn-h-on">
            <h2 id="cn-h-on" class="sx-h">Connected<span class="cnt2">{{ accounts.length }}</span></h2>
            <div v-if="!accounts.length" class="sx-card msg empty">
              <span class="big"><Icon name="plug" :size="22" /></span>
              <b>No connection yet</b>
              <span>Sign in to a service or a site here, and your agents can use it.</span>
            </div>
            <TransitionGroup v-else tag="div" name="cn-row" class="sx-card" role="list">
              <div v-for="a in accounts" :key="a.key" class="sx-r row" role="listitem" :aria-label="a.account ? `${a.label}, ${a.account}` : a.label">
                <div class="who">
                  <Logo v-if="!a.typed" :server="a.service" :size="32" v-bind="logoOf(conn.services.find((s) => s.id === a.service))" /><span v-else class="site"><Icon name="globe" :size="18" /></span>
                  <div>
                    <b>{{ a.label }}<span v-if="a.account" class="acc"> · {{ a.account }}</span></b>
                    <span v-if="a.purpose" class="s">{{ a.purpose }}</span>
                    <span class="used">
                      <ChipLine v-if="chipsOf(a).length" :items="chipsOf(a).map((c) => ({ key: c.type, text: c.text, tools: c.tools, browser: c.browser, title: [c.tools && 'tools', c.browser && 'browser'].filter(Boolean).join(' and ') }))" />
                      <span v-if="!chipsOf(a).length" class="s">No agent yet</span>
                      <button v-if="whoQuery(a)" type="button" class="lnk" :disabled="removing === a.key" :aria-label="`Choose who uses ${a.label}${a.account ? ` ${a.account}` : ''}`" @click="choosing = accountTarget(a)"><Icon :name="chipsOf(a).length ? 'users' : 'user-plus'" :size="13" />{{ chipsOf(a).length ? "Change" : "Choose agents" }}</button>
                    </span>
                  </div>
                </div>
                <div class="st">
                  <span class="part tl" :title="'Tools'"><Icon name="wrench" :size="13" class="pi" />
                    <template v-if="a.tools">
                      <span class="stc" :class="statusOf(a.tools, authOf(a.tools.service), a.label).tone">{{ statusOf(a.tools, authOf(a.tools.service), a.label).word }}</span>
                      <span class="s nt">{{ statusOf(a.tools, authOf(a.tools.service), a.label).note }}</span>
                    </template>
                    <template v-else-if="a.hasTools"><button type="button" class="lnk" :disabled="removing === a.key" @click="sheet = addTools(a)"><Icon name="plus" :size="13" />Add the tools</button></template>
                    <span v-else class="s">No tools for this site</span>
                  </span>
                  <span v-if="a.hasBrowser || a.inBrowser" class="part" :title="'Browser'"><Icon name="globe" :size="13" class="pi" />
                    <!-- The link to an open window sits beside the chip: a row keeps its height while a sign-in runs -->
                    <span v-if="web(a).word && web(a).word !== 'Not connected'" class="stc" :class="web(a).tone">{{ web(a).word }}</span>
                    <button v-if="a.signIn?.state === 'open' || a.signIn?.state === 'checking'" type="button" class="lnk" @click="sheet = { kind: 'show', browser: a.browser }"><Icon name="app-window" :size="13" />Show the sign-in</button>
                    <button v-else-if="web(a).add" type="button" class="lnk" :disabled="removing === a.key" @click="sheet = browserAgain(a)"><Icon name="plus" :size="13" />Add the browser</button>
                    <button v-else-if="signIns(a).browserLink" type="button" class="lnk" :disabled="removing === a.key" :aria-label="`Sign in to ${a.label} in the browser`" @click="sheet = browserAgain(a)"><Icon name="app-window" :size="13" />Sign in to the browser</button>
                    <span v-else-if="web(a).note || web(a).word" class="s clip">{{ web(a).word === "Not connected" ? web(a).note || "No browser" : web(a).note }}</span>
                  </span>
                </div>
                <div class="do">
                  <button v-if="a.tools && signIns(a).button === 'tools'" type="button" class="sx-b" :class="{ pri: statusOf(a.tools, authOf(a.tools.service), a.label).tone }" :disabled="removing === a.key" :aria-label="`${keyed(a.tools.service) ? 'Give the API key' : 'Sign in the tools'} of ${a.label} again`" @click="sheet = { kind: 'tools', name: a.tools.name }">{{ keyed(a.tools.service) ? "Enter key" : "Sign in" }}</button>
                  <button v-else-if="signIns(a).button === 'browser'" type="button" class="sx-b" :class="{ pri: web(a).tone }" :disabled="removing === a.key" :aria-label="`Sign in to ${a.label} again`" @click="sheet = browserAgain(a)">Sign in again</button>
                  <button v-if="canAnother(a)" type="button" class="sx-b ic" :disabled="removing === a.key" :aria-label="`Add another ${a.label} account`" :title="`Add another ${a.label} account`" @click="sheet = { kind: 'another', service: a.service }"><Icon name="plus" :size="15" /></button>
                  <button type="button" class="sx-b rm" :disabled="removing === a.key || a.signIn?.state === 'open' || a.signIn?.state === 'checking'" :aria-label="`Remove ${a.label}${a.account ? ` ${a.account}` : ''}`" @click="asked = { a, at: $event.currentTarget as HTMLElement }">{{ removing === a.key ? "Removing…" : "Remove" }}</button>
                </div>
              </div>
            </TransitionGroup>
          </section>

          <section v-if="programs?.length || programsErr" class="sx-sec" aria-labelledby="cn-h-pc">
            <h2 id="cn-h-pc" class="sx-h">On this computer<span class="cnt2">{{ programs?.length ?? 0 }}</span></h2>
            <div v-if="programsErr" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">Could not read the programs: {{ programsErr }}</span><button type="button" class="sx-b" @click="loadPrograms">Retry</button></div>
            <div v-else class="sx-card" role="list">
              <div v-for="p in programs" :key="p.id" class="sx-r row pr" role="listitem" :aria-label="p.label">
                <div class="who">
                  <span class="site"><Icon name="square-terminal" :size="18" /></span>
                  <div>
                    <b>{{ p.label }}</b>
                    <span v-if="p.about || p.env.length || p.keys.length" class="s">{{ p.about }}<template v-if="p.about && (p.env.length || p.keys.length)"> · </template><template v-if="p.env.length || p.keys.length">reads {{ [...p.keys, ...p.env].join(", ") }}</template></span>
                    <code class="cmd" :title="p.command">{{ p.command }}</code>
                  </div>
                </div>
                <div class="used">
                  <ChipLine v-if="p.types.length" :items="p.types.map((ty) => ({ key: ty, text: ty }))" />
                  <span v-if="!p.types.length" class="s">No agent yet</span>
                </div>
                <div class="do"><button type="button" class="sx-b" :aria-label="`Choose the agents that run ${p.label}`" @click="choosing = programTarget(p)"><Icon :name="p.types.length ? 'users' : 'user-plus'" :size="14" />{{ p.types.length ? "Change" : "Choose agents" }}</button></div>
              </div>
            </div>
          </section>

          <section v-if="notYet.length" class="sx-sec" aria-labelledby="cn-h-not">
            <h2 id="cn-h-not" class="sx-h">Yours, not connected yet<span class="cnt2">{{ notYet.length }}</span></h2>
            <div class="sx-card" role="list">
              <div v-for="s in notYet" :key="s.id" class="sx-r row pr" role="listitem" :aria-label="s.label">
                <div class="who">
                  <Logo :server="s.id" :size="32" v-bind="logoOf(s)" />
                  <div><b>{{ s.label }}</b><span class="s">{{ s.about || (s.url && s.browser ? "Tools and a browser" : s.url ? "Tools" : "A browser") }}</span></div>
                </div>
                <span class="s">Not connected</span>
                <div class="do"><button type="button" class="sx-b" :aria-label="`Connect ${s.label}`" @click="sheet = { kind: 'new', service: s.id }"><Icon name="plus" :size="14" />Connect</button></div>
              </div>
            </div>
          </section>
        </template>
      </div>
    </div>

    <WhoSheet :target="choosing" @close="choosing = null" @saved="saved" />
    <Confirm :open="!!asked" :anchor="asked?.at" :title="`Remove ${asked ? asked.a.label + (asked.a.account ? ` (${asked.a.account})` : '') : ''}?`" :note="asked ? removeNote(asked.a) : ''" action="Remove" danger @yes="remove" @close="asked = null" />
  </div>
  <ConnectSheet :open="!!sheet" :intent="sheet" @close="sheetClosed" />
</template>

<style scoped>
/* one centred column, like a settings hub: it scrolls as a whole inside the page, the page never scrolls */
.hub{flex:1;min-height:0}
.col{display:flex;flex-direction:column;gap:20px;width:100%;max-width:960px;margin:0 auto;padding:8px 0 0}
.col .sx-top{margin:0}
.sub{margin:-16px 0 0;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
/* room for two lines in every part: a new state never changes the row's height */
.row{display:grid;grid-template-columns:minmax(0,1fr) 400px 200px;gap:20px;align-items:center;min-height:96px;padding:12px 14px 12px 16px;font:var(--an-font-sx-v)}
/* a program's lines never change: they wrap, so the whole command shows */
.row.pr{grid-template-columns:minmax(0,1fr) 220px 160px;min-height:84px}
.who{display:flex;align-items:center;gap:14px;min-width:0}
.who>div{display:flex;flex-direction:column;gap:3px;min-width:0;overflow-wrap:anywhere}
/* the window's entry (Discover.vue body slot): what connecting asks for; a box of the window's first level, so 13 (Discover.vue --dw-r) */
.asks{display:flex;flex-direction:column;gap:8px;padding:16px;border-radius:var(--dw-r,13px);background:var(--an-sx-det);box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.asks h4{margin:0;font:var(--an-font-sx-h);color:var(--an-ink)}
.asks p{display:flex;align-items:flex-start;gap:10px;margin:0;font:var(--an-font-sx-v);color:var(--an-ink)}
.asks p .icon{margin-top:2px;color:var(--an-sel)}
.asks .lnk{align-self:flex-start;font:var(--an-font-sx-sub)}
/* the side of the window's connecting step */
h4.sd{margin:0 0 4px;font:var(--an-font-sx-h);color:var(--an-ink)}
p.sd{display:flex;align-items:flex-start;gap:8px;margin:0;font:var(--an-font-sx-sub);color:var(--an-ink)}
p.sd .icon{flex:none;margin-top:2px;color:var(--an-sel)}
a.sd{display:inline-flex;align-items:center;gap:5px;margin-top:4px;font:var(--an-font-sx-sub);color:var(--an-sel);text-decoration:none}
a.sd:hover{text-decoration:underline}
.who :deep(.letter){border-radius:var(--an-r-in)}
.who>div b{font:var(--an-font-sx-kb)}
.who .acc{font-weight:400;color:var(--an-sx-soft)}
.site{flex:none;display:grid;place-items:center;width:32px;height:32px;border-radius:var(--an-r-in);background:var(--an-sx-fill);color:var(--an-sx-soft)}
.cmd{display:block;min-width:0;overflow-wrap:anywhere;font:var(--an-font-sx-mono);color:var(--an-sx-soft)}
.st{display:flex;flex-direction:column;gap:6px;min-width:0}
.part{display:flex;align-items:center;gap:8px;min-width:0;min-height:24px}
.pi{flex:none;color:var(--an-sx-soft)}
/* the tools part may take two lines: every row has the room, so a new state never changes its height */
.part.tl{align-items:flex-start;flex-wrap:nowrap}
.part.tl > .pi{margin-top:5px}
.part.tl > .stc{flex:none}
.nt{min-width:0;padding-top:3px;line-height:18px}
.clip{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s{color:var(--an-sx-soft)}
.lnk{display:inline-flex;align-items:center;gap:5px;min-height:24px;padding:0;border:0;background:none;color:var(--an-sel);font:var(--an-font-sx-v);cursor:pointer;white-space:nowrap}
.lnk:hover{text-decoration:underline}
.lnk:disabled{opacity:.5;pointer-events:none}
/* one line: ChipLine shrinks to the room and shows "+N"; the link beside it stays whole */
.used{display:flex;flex-wrap:nowrap;align-items:center;gap:6px;min-width:0}
.used .lnk,.used > .s{flex:none}
.used .chip{display:inline-flex;align-items:center;gap:5px}
.do{display:flex;justify-content:flex-end;gap:8px}
.ic{width:36px;padding:0;justify-content:center}
.rm{min-width:84px}
.msg{padding:16px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.empty{align-items:center;justify-content:center;gap:8px;padding:28px 16px;text-align:center}
.empty b{font:var(--an-font-sx-det);color:var(--an-ink)}
.big{display:grid;place-items:center;width:48px;height:48px;border-radius:50%;background:var(--an-sx-fill);color:var(--an-sx-soft2)}
.cn-row-enter-active,.cn-row-leave-active{transition:opacity var(--an-dur-pop) var(--an-ease-pop)}
.cn-row-enter-from,.cn-row-leave-to{opacity:0}
@media (prefers-reduced-motion: reduce){.cn-row-enter-active,.cn-row-leave-active{transition:none}}
</style>
