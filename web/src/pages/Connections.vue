<script setup lang="ts">
// Connections: the owner signs in once per account, and agents use it (docs/api.md "Connections", "Browsers"). One row per account with
// its Tools (an API sign-in) and its Browser (a service in agentnet's own browser) side by side, who uses it, and the ways to repair or
// remove it. Data and live changes: next/pagekit/connectionsStore.ts; the model: connections.ts accountsOf; the sign-in: ConnectSheet.vue.
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Logo from "../next/chat/Logos/Logo.vue";
import ConnectSheet from "../next/pagekit/ConnectSheet.vue";
import WhoSheet from "../next/pagekit/WhoSheet.vue";
import { usedChips, whoPath, whoQuery, type Choice, type WhoAnswer } from "../next/pagekit/who";
import Confirm from "../next/pagekit/Confirm.vue";
import { accountsOf, browserStatusOf, connectionFor, rowSignIns, isThisComputer, MAIN, rightsText, sentence, statusOf, usedText, type Account, type Intent } from "../next/pagekit/connections";
import { conn, loadConnections, showConnections } from "../next/pagekit/connectionsStore";
import { vMore } from "../next/pagekit/more";
import Icon from "../ui/Icon.vue";
import { api, toast } from "../ui/api";

let stop = () => {};
onMounted(() => { stop = showConnections(); });
onBeforeUnmount(() => stop());

const accounts = computed(() => accountsOf(conn.list, conn.services, conn.browsers, conn.signIns));
// The window opens where agentnet runs: on this computer, or on another one that has its name.
const computerOf = (v: { computer: string }) => (isThisComputer(location.hostname) ? "this computer" : v.computer);
const web = (a: Account) => browserStatusOf(a, computerOf);
const signIns = (a: Account) => rowSignIns(!!a.tools && !!statusOf(a.tools).signIn, web(a).again);
const sheet = ref<Intent | null>(null);
/** The first account is there, so the service can get another one. */
const canAnother = (a: Account) => a.account === null && !a.typed && (a.hasBrowser || a.hasTools) && (!!a.tools || a.inBrowser);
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
const used = reactive<Record<string, Choice[]>>({}), choosing = ref<Account | null>(null);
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
  <div class="sx cn">
    <div class="sx-top">
      <h1>Connections</h1>
      <span class="sub">Sign in once per service. Your agents use it and never see the key.</span>
      <div class="acts"><button type="button" class="sx-b pri" @click="sheet = { kind: 'new' }"><Icon name="plus" :size="14" />Connect</button></div>
    </div>

    <div v-if="conn.err" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">Could not read the connections: {{ conn.err }}</span><button type="button" class="sx-b" @click="loadConnections">Retry</button></div>

    <p v-if="!conn.loaded && !conn.err" class="sx-card msg" role="status">Reading the connections…</p>

    <div v-else-if="conn.loaded && !accounts.length" class="sx-card msg empty">
      <span class="big"><Icon name="plug" :size="26" /></span>
      <b>No connection yet</b>
      <span>Sign in to a service or a site here, and your agents can use it.</span>
      <button type="button" class="sx-b pri" @click="sheet = { kind: 'new' }"><Icon name="plus" :size="14" />Connect</button>
    </div>

    <section v-else-if="conn.loaded" class="sx-sec" aria-label="Connections">
      <div class="pg-colh cols" aria-hidden="true"><span>Service</span><span><Icon name="wrench" :size="13" />Tools</span><span><Icon name="globe" :size="13" />Browser</span><span>Used by</span><span /></div>
      <TransitionGroup v-more tag="div" name="cn-row" class="sx-card sx-fill" role="list">
        <div v-for="a in accounts" :key="a.key" class="sx-r cols" role="listitem" :aria-label="a.account ? `${a.label}, ${a.account}` : a.label">
          <div class="who">
            <Logo v-if="!a.typed" :server="a.service" :size="24" /><span v-else class="site"><Icon name="globe" :size="16" /></span>
            <div><b>{{ a.label }}<span v-if="a.account" class="acc"> · {{ a.account }}</span></b><span v-if="a.purpose" class="s">{{ a.purpose }}</span><span class="mono">{{ a.tools?.name ?? (a.browser === "main" ? a.service : a.browser) }}</span></div>
          </div>
          <div class="st">
            <template v-if="a.tools">
              <span class="stc" :class="statusOf(a.tools).tone">{{ statusOf(a.tools).word }}</span>
              <span class="s">{{ statusOf(a.tools).note }}<template v-if="!statusOf(a.tools).tone || statusOf(a.tools).tone === 'ok'"> · {{ rightsText(a.tools.rights) }}</template></span>
            </template>
            <template v-else-if="a.hasTools"><span class="s">Not connected</span><button type="button" class="lnk" :disabled="removing === a.key" @click="sheet = addTools(a)"><Icon name="plus" :size="13" />Add the tools</button></template>
            <span v-else class="s">No tools for this site</span>
          </div>
          <div class="st">
            <!-- The link to an open window sits beside the chip: a row keeps its height while a sign-in runs -->
            <span v-if="web(a).word && web(a).word !== 'Not connected'" class="top">
              <span class="stc" :class="web(a).tone">{{ web(a).word }}</span>
              <button v-if="a.signIn?.state === 'open' || a.signIn?.state === 'checking'" type="button" class="lnk" @click="sheet = { kind: 'show', browser: a.browser }"><Icon name="app-window" :size="13" />Show the sign-in</button>
            </span>
            <span v-else-if="web(a).word" class="s">{{ web(a).word }}</span>
            <span v-if="web(a).note" class="s">{{ web(a).note }}</span>
            <button v-if="web(a).add" type="button" class="lnk" :disabled="removing === a.key" @click="sheet = browserAgain(a)"><Icon name="plus" :size="13" />Add the browser</button>
            <button v-else-if="signIns(a).browserLink" type="button" class="lnk" :disabled="removing === a.key" :aria-label="`Sign in to ${a.label} in the browser`" @click="sheet = browserAgain(a)"><Icon name="app-window" :size="13" />Sign in to the browser</button>
          </div>
          <div class="used">
            <span v-for="c in chipsOf(a)" :key="c.type" class="chip" :title="[c.tools && 'tools', c.browser && 'browser'].filter(Boolean).join(' and ')">{{ c.text }}<Icon v-if="c.tools" name="wrench" :size="11" /><Icon v-if="c.browser" name="globe" :size="11" /></span>
            <span v-if="!chipsOf(a).length" class="s">No agent yet</span>
            <button v-if="whoQuery(a)" type="button" class="lnk" :disabled="removing === a.key" :aria-label="`Choose who uses ${a.label}${a.account ? ` ${a.account}` : ''}`" @click="choosing = a"><Icon :name="chipsOf(a).length ? 'users' : 'user-plus'" :size="13" />{{ chipsOf(a).length ? "Change" : "Choose agents" }}</button>
          </div>
          <div class="do">
            <button v-if="a.tools && signIns(a).button === 'tools'" type="button" class="sx-b" :class="{ pri: statusOf(a.tools).tone }" :disabled="removing === a.key" :aria-label="`Sign in the tools of ${a.label} again`" @click="sheet = { kind: 'tools', name: a.tools.name }">Sign in</button>
            <button v-else-if="signIns(a).button === 'browser'" type="button" class="sx-b" :class="{ pri: web(a).tone }" :disabled="removing === a.key" :aria-label="`Sign in to ${a.label} again`" @click="sheet = browserAgain(a)">Sign in again</button>
            <button v-if="canAnother(a)" type="button" class="sx-b ic" :disabled="removing === a.key" :aria-label="`Add another ${a.label} account`" :title="`Add another ${a.label} account`" @click="sheet = { kind: 'another', service: a.service }"><Icon name="user-plus" :size="15" /></button>
            <button type="button" class="sx-b rm" :disabled="removing === a.key || a.signIn?.state === 'open' || a.signIn?.state === 'checking'" :aria-label="`Remove ${a.label}${a.account ? ` ${a.account}` : ''}`" @click="asked = { a, at: $event.currentTarget as HTMLElement }">{{ removing === a.key ? "Removing…" : "Remove" }}</button>
          </div>
        </div>
      </TransitionGroup>
    </section>

    <ConnectSheet :open="!!sheet" :intent="sheet" @close="sheet = null" />
    <WhoSheet :account="choosing" @close="choosing = null" @saved="loadUsed(); loadConnections()" />
    <Confirm :open="!!asked" :anchor="asked?.at" :title="`Remove ${asked ? asked.a.label + (asked.a.account ? ` (${asked.a.account})` : '') : ''}?`" :note="asked ? removeNote(asked.a) : ''" action="Remove" danger @yes="remove" @close="asked = null" />
  </div>
</template>

<style scoped>
.sub{font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.cols{display:grid;grid-template-columns:minmax(220px,1.2fr) minmax(240px,1.5fr) minmax(240px,1.5fr) minmax(160px,1fr) 260px;gap:24px;align-items:center}
.pg-colh span{display:inline-flex;align-items:center;gap:6px}
/* room for a reason of two lines in every row: a new state never changes its height */
.sx-r.cols{min-height:76px;font:var(--an-font-sx-v)}
.who{display:flex;align-items:center;gap:12px;min-width:0}
.who>div{display:flex;flex-direction:column;gap:2px;min-width:0;overflow-wrap:anywhere}
.who :deep(.letter){border-radius:var(--an-r-in)}
.who>div b{font:var(--an-font-sx-kb)}
.who .acc{font-weight:400;color:var(--an-sx-soft)}
.who .mono{font:var(--an-font-sx-mono);color:var(--an-sx-soft)}
.site{display:grid;place-items:center;width:24px;height:24px;border-radius:var(--an-r-in);background:var(--an-sx-fill);color:var(--an-sx-soft)}
.st{display:flex;flex-direction:column;align-items:flex-start;gap:5px;min-width:0}
.top{display:flex;align-items:center;gap:10px;min-height:24px}
.s{color:var(--an-sx-soft)}
.lnk{display:inline-flex;align-items:center;gap:5px;min-height:24px;padding:0;border:0;background:none;color:var(--an-sel);font:var(--an-font-sx-v);cursor:pointer}
.lnk:hover{text-decoration:underline}
.lnk:disabled{opacity:.5;pointer-events:none}
.used{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
.used .chip{display:inline-flex;align-items:center;gap:5px}
.do{display:flex;justify-content:flex-end;gap:8px}
.ic{width:36px;padding:0;justify-content:center}
.rm{min-width:84px}
.msg{padding:16px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.empty{flex:1;align-items:center;justify-content:center;gap:10px;text-align:center}
.empty b{font:var(--an-font-sx-det);color:var(--an-ink)}
.empty .sx-b{margin-top:6px}
.big{display:grid;place-items:center;width:56px;height:56px;border-radius:50%;background:var(--an-sx-fill);color:var(--an-sx-soft2)}
.cn-row-enter-active,.cn-row-leave-active{transition:opacity var(--an-dur-pop) var(--an-ease-pop)}
.cn-row-enter-from,.cn-row-leave-to{opacity:0}
</style>
