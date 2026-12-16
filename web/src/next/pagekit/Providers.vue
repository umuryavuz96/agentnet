<script setup lang="ts">
// The providers' own CLIs on Connections.vue: one card for each provider of the registry (providers.ts), with a live status badge and a
// connect action for each method it offers. `device-code`: the link and the one-time code show here, the page asks again every 2 s until
// the sign-in ends. `oauth-browser` (the local browser of a paste-code provider, offered on the server's own machine): the CLI opens the browser on the service's machine; the page asks again until the login is there.
// `key`: one field, sent once and cleared; or the key of the owner's env file. `endpoint`: base URL, model and key. A program that is
// missing shows its install command. With no provider connected, one card says so. Nothing here names a provider.
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { api, toast } from "../../ui/api";
import { copy } from "../../ui/copy";
import VendorMark from "../../components/VendorMark.vue";
import Icon from "../../ui/Icon.vue";
import Logo from "../chat/Logos/Logo.vue";
import AnButton from "../ui/AnButton.vue";
import Confirm from "./Confirm.vue";
import TokenAccounts from "./TokenAccounts.vue";
import ProviderAccounts from "./ProviderAccounts.vue";
import { sentence } from "./connections";
import { followLogin, keepTab, openBlank, type Tab } from "./signInTab";
import { badgeOf, browserWords, failedWhy, hintOf, leftText, failWords, noneConnected, pasteWords, startFor, waiting, type ProviderView } from "./providers";

const list = ref<ProviderView[] | null>(null), loadErr = ref("");
const busy = reactive<Record<string, boolean>>({}), err = reactive<Record<string, string>>({});
const BASE = "v1/panel/connections/providers";

async function load() {
  try { list.value = (await api<{ providers: ProviderView[] }>(BASE)).providers; loadErr.value = ""; }
  catch (e) { loadErr.value = sentence((e as Error).message); }
}
/** One provider's answer replaces its row, and a login that ended well says so once. */
function take(v: ProviderView) {
  const had = list.value?.find((x) => x.kind === v.kind);
  if (list.value) list.value = list.value.map((x) => (x.kind === v.kind ? v : x));
  moveTab(v);
  if (v.status.connected === true && had && had.status.connected !== true) toast(`${v.label} is connected`);
}
async function post(kind: string, what: "start" | "finish" | "disconnect" | "cancel" | "code" | "choice", body: Record<string, unknown> = {}) {
  busy[kind] = true; if (what !== "finish") err[kind] = ""; // the 2 s check must not wipe the reason of a failed send
  try { take((await api<{ provider: ProviderView }>(`${BASE}/${kind}/${what}`, { method: "POST", body })).provider); return true; }
  catch (e) { err[kind] = failWords(sentence((e as Error).message)); return false; } finally { busy[kind] = false; }
}
// the sign-in tab: opened inside the Connect click, before any await; it gets the link when it arrives and closes when the sign-in ends
const tabs = new Map<string, Tab>();
function moveTab(v: ProviderView) {
  const t = tabs.get(v.kind); if (!t) return;
  if (!keepTab(followLogin(t, v.login))) tabs.delete(v.kind);
}
async function connect(kind: string, method: string) {
  const t = method === "oauth-browser" || method === "paste-code" ? openBlank() : null;
  if (t) tabs.set(kind, t); else tabs.delete(kind);
  const ok = await post(kind, "start", { method, ...(t ? { clientOpens: true } : {}) });
  if (!ok && t) { try { t.w.close(); } catch { /* gone */ } tabs.delete(kind); }
}

// the key form
const keying = ref(""), key = ref("");
function openKey(kind: string) { keying.value = kind; key.value = ""; err[kind] = ""; }
function closeKey() { keying.value = ""; key.value = ""; }
async function sendKey(kind: string, fromEnv: boolean) {
  const ok = await post(kind, "start", fromEnv ? { method: "key", from: "env" } : { method: "key", key: key.value.trim() });
  key.value = ""; if (ok) closeKey();
}

// the endpoint form (API row): the key goes with the request and is cleared at once
const adding = ref(""), ep = reactive({ baseUrl: "", model: "", key: "" });
function openEndpoint(kind: string) { adding.value = kind; ep.baseUrl = ep.model = ep.key = ""; err[kind] = ""; }
function closeEndpoint() { adding.value = ""; ep.key = ""; }
async function sendEndpoint(kind: string) {
  const ok = await post(kind, "start", { method: "endpoint", baseUrl: ep.baseUrl.trim(), model: ep.model.trim(), ...(ep.key.trim() ? { key: ep.key.trim() } : {}) });
  ep.key = ""; if (ok) closeEndpoint();
}

// the device-code sign-in: ask again every 2 s while one waits; the countdown ticks every second
const now = ref(Date.now());
let poll: ReturnType<typeof setInterval> | undefined, tick: ReturnType<typeof setInterval> | undefined;
const waits = computed(() => (list.value ?? []).filter((p) => waiting(p)));
watch(() => waits.value.map((p) => p.kind).join(), (k) => {
  clearInterval(poll); clearInterval(tick); poll = tick = undefined;
  if (!k) return;
  tick = setInterval(() => { now.value = Date.now(); }, 1000);
  poll = setInterval(() => { for (const p of waits.value) if (!busy[p.kind]) void post(p.kind, "finish"); }, 2000);
});
onMounted(() => void load());
onBeforeUnmount(() => { clearInterval(poll); clearInterval(tick); });
// the pasted code: sent once, and the field is cleared at the same moment, whatever the answer is
const codes = reactive<Record<string, string>>({}), host = location.hostname;
async function pick(kind: string, n: number) { await post(kind, "choice", { n }); }
async function sendCode(kind: string) {
  const code = (codes[kind] ?? "").trim(); codes[kind] = "";
  if (code) await post(kind, "code", { code });
}
const copied = ref("");
async function copyCode(code: string) { if (await copy(code)) { copied.value = code; setTimeout(() => { if (copied.value === code) copied.value = ""; }, 1500); } }

// disconnect
const asked = ref<{ p: ProviderView; at: HTMLElement } | null>(null);
async function disconnect() { const p = asked.value!.p; asked.value = null; if (await post(p.kind, "disconnect")) toast(`Disconnected ${p.label}`); }
</script>

<template>
  <section class="sx-sec" aria-labelledby="pv-h">
    <h2 id="pv-h" class="sx-h">Coding agents<span class="cnt2">{{ list?.length ?? 0 }}</span></h2>
    <div v-if="loadErr" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">Could not read the providers: {{ loadErr }}</span><button type="button" class="sx-b" @click="load">Retry</button></div>
    <p v-else-if="!list" class="sx-card msg" role="status">Reading the providers…</p>
    <template v-else>
    <div v-if="noneConnected(list)" class="sx-card msg empty" role="status">No coding agent is connected. Connect one below so the director can spawn agents.</div>
    <div class="sx-card" role="list">
      <template v-for="p in list" :key="p.kind">
        <div class="sx-r row" role="listitem" :aria-label="p.label" :data-provider="p.kind">
          <div class="who">
            <VendorMark v-if="p.mark" :mark="p.mark" :size="32" />
            <Logo v-else :server="p.kind" :size="32" />
            <div><b>{{ p.label }}</b><span class="s">{{ hintOf(p, host) }}</span></div>
          </div>
          <div class="st"><span class="stc" :class="badgeOf(p).tone" :title="badgeOf(p).note">{{ badgeOf(p).word }}</span><span v-if="badgeOf(p).note && (p.status.connected || p.status.missing) && !p.install" class="s nt">{{ badgeOf(p).note }}</span></div>
          <div v-if="!p.multiAccount" class="do">
            <button v-if="p.status.connected !== true && p.method.manual" type="button" class="sx-b" :disabled="busy[p.kind]" :aria-label="`Check the sign-in of ${p.label} again`" @click="load">Check again</button>
            <template v-if="p.status.connected !== true && !p.install">
              <button v-if="startFor(p, host)" type="button" class="sx-b pri" :disabled="busy[p.kind] || !!waiting(p)" :aria-label="`Connect ${p.label}`" :title="startFor(p, host)!.label" @click="connect(p.kind, startFor(p, host)!.start)"><Icon name="plug" :size="14" />{{ busy[p.kind] && !waiting(p) ? "Starting…" : "Connect" }}</button>
              <button v-if="p.method.kind === 'endpoint'" type="button" class="sx-b pri" :disabled="busy[p.kind]" :aria-label="`Add an endpoint for ${p.label}`" @click="openEndpoint(p.kind)"><Icon name="plug" :size="14" />Add endpoint</button>
              <button v-if="p.method.kind === 'key'" type="button" class="sx-b pri" :disabled="busy[p.kind]" :aria-label="`Enter the API key of ${p.label}`" @click="openKey(p.kind)"><Icon name="key-round" :size="14" />Enter key</button>
            </template>
            <button v-else-if="p.status.connected === true && p.disconnect" type="button" class="sx-b rm" :disabled="busy[p.kind]" :aria-label="`Disconnect ${p.label}`" @click="asked = { p, at: $event.currentTarget as HTMLElement }">Disconnect</button>
          </div>
        </div>

        <TokenAccounts v-if="p.tokenAccounts && !p.install" :label="p.label" :setup-hint="p.tokenAccounts.setupHint" :signin-hint="p.tokenAccounts.hint" />
        <ProviderAccounts v-if="p.multiAccount && !p.install" :kind="p.kind" :label="p.label" :provider="p" @changed="load" />
        <div v-if="p.install" class="sx-r pan" role="group" :aria-label="`Install ${p.label}`">
          <span>{{ p.label }} is not installed on this machine. Install it, then reload this page.</span>
          <div class="ins"><code class="cmd">{{ p.install.command }}</code>
            <button type="button" class="lnk" :aria-label="`Copy the install command of ${p.label}`" @click="copyCode(p.install.command)"><Icon :name="copied === p.install.command ? 'check' : 'copy'" :size="13" />{{ copied === p.install.command ? "Copied" : "Copy" }}</button>
            <a class="lnk" :href="p.install.url" target="_blank" rel="noopener noreferrer">How to install<Icon name="external-link" :size="13" /></a></div>
        </div>
        <div v-else-if="waiting(p) && waiting(p)!.method === 'paste-code'" class="sx-r pan" role="group" :aria-label="`Sign in to ${p.label}`">
          <span class="bw">{{ pasteWords(waiting(p)!) }}</span>
          <span v-if="waiting(p)!.note" class="s" role="status">{{ waiting(p)!.note }}</span>
          <div v-if="waiting(p)!.state === 'waiting-choice' && waiting(p)!.choices" class="do chs" role="group" :aria-label="`Choices of the sign-in of ${p.label}`">
            <button v-for="c in waiting(p)!.choices" :key="c.n" type="button" class="sx-b pri" :disabled="busy[p.kind]" @click="pick(p.kind, c.n)">{{ c.label }}</button>
          </div>
          <div v-if="waiting(p)!.url" class="ins"><code class="cmd" :title="waiting(p)!.url ?? ''">{{ waiting(p)!.url }}</code>
            <a class="lnk" :href="waiting(p)!.url ?? ''" target="_blank" rel="noopener noreferrer" :aria-label="`Open the sign-in link of ${p.label}`"><Icon name="external-link" :size="13" />Open</a>
            <button type="button" class="lnk" :aria-label="`Copy the sign-in link of ${p.label}`" @click="copyCode(waiting(p)!.url!)"><Icon :name="copied === waiting(p)!.url ? 'check' : 'copy'" :size="13" />{{ copied === waiting(p)!.url ? "Copied" : "Copy" }}</button></div>
          <form v-if="waiting(p)!.url && waiting(p)!.needsCode && waiting(p)!.state === 'waiting'" class="ins" @submit.prevent="sendCode(p.kind)">
            <input v-model="codes[p.kind]" class="sx-in" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" :aria-label="`Code from the sign-in page of ${p.label}`" placeholder="Paste the code" />
            <button type="submit" class="sx-b pri sub" :disabled="busy[p.kind] || !(codes[p.kind] ?? '').trim()" :aria-label="`Send the code of ${p.label}`">Submit</button>
          </form>
          <div class="ft"><span class="s">Waiting for you · this ends in {{ leftText(waiting(p)!.expiresAt, now) }}</span><button type="button" class="sx-b" :disabled="busy[p.kind]" :aria-label="`Cancel the sign-in of ${p.label}`" @click="post(p.kind, 'cancel')">Cancel</button></div>
        </div>
        <div v-else-if="waiting(p) && waiting(p)!.method === 'oauth-browser'" class="sx-r pan" role="group" :aria-label="`Sign in to ${p.label}`">
          <span class="bw">{{ browserWords(waiting(p)!) }}</span>
          <div v-if="waiting(p)!.url" class="ins"><code class="cmd" :title="waiting(p)!.url ?? ''">{{ waiting(p)!.url }}</code>
            <a class="lnk" :href="waiting(p)!.url ?? ''" target="_blank" rel="noopener noreferrer" :aria-label="`Open the sign-in link of ${p.label}`"><Icon name="external-link" :size="13" />Open</a>
            <button type="button" class="lnk" :aria-label="`Copy the sign-in link of ${p.label}`" @click="copyCode(waiting(p)!.url!)"><Icon :name="copied === waiting(p)!.url ? 'check' : 'copy'" :size="13" />{{ copied === waiting(p)!.url ? "Copied" : "Copy" }}</button></div>
          <div class="ft"><span class="s">Waiting for you · this ends in {{ leftText(waiting(p)!.expiresAt, now) }}</span><button type="button" class="sx-b" :disabled="busy[p.kind]" :aria-label="`Cancel the sign-in of ${p.label}`" @click="post(p.kind, 'cancel')">Cancel</button></div>
        </div>
        <div v-else-if="waiting(p) && !waiting(p)!.url" class="sx-r pan" role="group" :aria-label="`Sign in to ${p.label}`">
          <span>A browser window opened on the machine that runs agentnet. Sign in there.</span>
          <div class="ft"><span class="s">Waiting for you · this ends in {{ leftText(waiting(p)!.expiresAt, now) }}</span><button type="button" class="sx-b" :disabled="busy[p.kind]" :aria-label="`Cancel the sign-in of ${p.label}`" @click="post(p.kind, 'cancel')">Cancel</button></div>
        </div>
        <div v-else-if="waiting(p)" class="sx-r pan" role="group" :aria-label="`Sign in to ${p.label}`">
          <ol class="steps">
            <li>Open <a class="lnk" :href="waiting(p)!.url ?? ''" target="_blank" rel="noopener noreferrer">{{ waiting(p)!.url }}<Icon name="external-link" :size="13" /></a> on any device and sign in.</li>
            <li>Enter this one-time code:
              <span class="code" aria-live="polite">{{ waiting(p)!.code ?? "…" }}</span>
              <button v-if="waiting(p)!.code" type="button" class="lnk" :aria-label="`Copy the code of ${p.label}`" @click="copyCode(waiting(p)!.code!)"><Icon :name="copied === waiting(p)!.code ? 'check' : 'copy'" :size="13" />{{ copied === waiting(p)!.code ? "Copied" : "Copy" }}</button>
            </li>
          </ol>
          <div class="ft"><span class="s">Waiting for you · the code ends in {{ leftText(waiting(p)!.expiresAt, now) }}</span><button type="button" class="sx-b" :disabled="busy[p.kind]" :aria-label="`Cancel the sign-in of ${p.label}`" @click="post(p.kind, 'cancel')">Cancel</button></div>
        </div>
        <form v-else-if="adding === p.kind" class="sx-r pan key" autocomplete="off" @submit.prevent="sendEndpoint(p.kind)">
          <label class="fld"><span>Base URL</span><input v-model="ep.baseUrl" class="sx-in" type="url" name="endpoint-url" autocomplete="off" spellcheck="false" placeholder="https://host/v1" :aria-label="`${p.label} base URL`" :disabled="busy[p.kind]" /></label>
          <label class="fld"><span>Model id</span><input v-model="ep.model" class="sx-in" type="text" name="endpoint-model" autocomplete="off" spellcheck="false" placeholder="model-name" :aria-label="`${p.label} model id`" :disabled="busy[p.kind]" /></label>
          <label class="fld"><span>API key (optional for a local endpoint)</span><input v-model="ep.key" class="sx-in" type="password" name="endpoint-key" autocomplete="off" spellcheck="false" placeholder="Paste the key" :aria-label="`${p.label} API key`" :disabled="busy[p.kind]" /></label>
          <div class="ft">
            <span class="s">agentnet keeps the key in a private file and never shows it again.</span>
            <AnButton :disabled="busy[p.kind]" @click="closeEndpoint">Cancel</AnButton><AnButton type="submit" kind="primary" :disabled="busy[p.kind] || !ep.baseUrl.trim() || !ep.model.trim()">{{ busy[p.kind] ? "Saving…" : "Save endpoint" }}</AnButton>
          </div>
        </form>
        <form v-else-if="keying === p.kind" class="sx-r pan key" autocomplete="off" @submit.prevent="sendKey(p.kind, false)">
          <label class="fld"><span>{{ p.label }} API key</span>
            <input v-model="key" class="sx-in" type="password" name="provider-key" autocomplete="off" spellcheck="false" placeholder="Paste the key" :aria-label="`${p.label} API key`" :disabled="busy[p.kind]" /></label>
          <div class="ft">
            <span class="s">agentnet keeps the key in a private file and never shows it again.</span>
            <button type="button" class="lnk" :disabled="busy[p.kind]" @click="sendKey(p.kind, true)"><Icon name="key-round" :size="13" />Use the key from your env file</button>
            <AnButton :disabled="busy[p.kind]" @click="closeKey">Cancel</AnButton><AnButton type="submit" kind="primary" :disabled="busy[p.kind] || !key.trim()">{{ busy[p.kind] ? "Saving…" : "Save key" }}</AnButton>
          </div>
        </form>
        <div v-if="err[p.kind] || failedWhy(p)" class="sx-r pan er" role="alert"><Icon name="triangle-alert" :size="15" />{{ err[p.kind] || failedWhy(p) }}</div>
      </template>
    </div>
    </template>
    <Confirm :open="!!asked" :anchor="asked?.at" :title="`Disconnect ${asked?.p.label ?? ''}?`" note="agentnet signs the account out and deletes its login from the account folder. Agents of this provider need a new sign-in." action="Disconnect" danger @yes="disconnect" @close="asked = null" />
  </section>
</template>

<style scoped>
.row{display:grid;grid-template-columns:minmax(0,1fr) 400px 200px;gap:20px;align-items:center;min-height:84px;padding:12px 14px 12px 16px;font:var(--an-font-sx-v)}
.who{display:flex;align-items:center;gap:14px;min-width:0}
.who>div{display:flex;flex-direction:column;gap:3px;min-width:0;overflow-wrap:anywhere}
.who>div b{font:var(--an-font-sx-kb)}
.who :deep(.letter){border-radius:var(--an-r-in)}
.st{display:flex;align-items:center;gap:8px;min-width:0}
.nt{min-width:0}
.s{color:var(--an-sx-soft)}
.do{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;min-width:0}
.rm{min-width:84px}
.ins .cmd{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* the many-option prompt: buttons of the page's own style, one row that wraps */
.chs{justify-content:flex-start}
.ins .lnk,.ins .sub{flex:none;white-space:nowrap}
/* .pan aligns its children to the start, so .ins stretches to the panel width: a long link then shrinks to an ellipsis and Open and Copy stay in view */
.ins{display:flex;flex-wrap:nowrap;align-items:center;align-self:stretch;min-width:0;max-width:100%;gap:12px}
.cmd{font:var(--an-font-sx-mono);padding:6px 12px;border-radius:var(--an-r-in);background:var(--an-sx-fill);color:var(--an-ink);user-select:all}
.empty{margin-bottom:12px}
.msg{padding:16px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
/* the panel under a row: the sign-in steps or the key field; it opens below the row, so no row changes its height */
.pan{display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;text-align:left;gap:12px;padding:14px 16px 16px 62px;font:var(--an-font-sx-v);background:var(--an-sx-det)}
.pan.er{flex-direction:row;align-items:center;gap:8px;color:var(--an-bad)}
.steps{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:10px}
.steps li{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.code{font:var(--an-font-stat);letter-spacing:.08em;padding:6px 12px;border-radius:var(--an-r-in);background:var(--an-sx-fill);color:var(--an-ink);user-select:all}
.ft{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.ft .s{flex:1;min-width:0}
.lnk{display:inline-flex;align-items:center;gap:5px;min-height:24px;padding:0;border:0;background:none;color:var(--an-sel);font:var(--an-font-sx-v);cursor:pointer}
.lnk:hover{text-decoration:underline}
.lnk:disabled{opacity:.5;pointer-events:none}
.fld{display:flex;flex-direction:column;gap:6px;font:var(--an-font-small);color:var(--an-ink)}
.fld .sx-in{flex:none;height:36px;width:100%;max-width:520px;border-radius:var(--an-r-in)}
</style>
