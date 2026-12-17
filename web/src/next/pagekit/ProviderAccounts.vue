<script setup lang="ts">
// The accounts of a provider whose own CLI signs each one in: the same rows as TokenAccounts.vue (name, plan, windows, agents, Remove), and
// one sheet for each way to sign in (link and code, pasted code, local browser). Nothing here names a provider.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api } from "../../ui/api";
import { copy } from "../../ui/copy";
import UsageGauge from "../../components/UsageGauge.vue";
import AnButton from "../ui/AnButton.vue";
import Confirm from "./Confirm.vue";
import Sheet from "./Sheet.vue";
import { usedBy } from "./accountView";
import { accountGauges, loginLine, noReading, planWord } from "./tokenAccountView";
import { useProviderAccounts } from "./providerAccounts";
import type { TokenAccount } from "./tokenAccountView";
import { browserWords, hintOf, leftText, pasteWords, startFor, type ProviderView } from "./providers";
import { followLogin, keepTab, openBlank, type Tab } from "./signInTab";
const props = defineProps<{ kind: string; label: string; provider?: ProviderView; accounts?: TokenAccount[] }>();
const s = useProviderAccounts(api, props.kind), name = ref(""), code = ref("");
const emit = defineEmits<{ changed: [] }>(); // a sign-in or a sign-out: the row above shows main's status
const host = location.hostname;
if (props.accounts) s.list.value = props.accounts;
const asked = ref<{ id: string; at: HTMLElement } | null>(null);
let poll: ReturnType<typeof setInterval> | undefined, tick: ReturnType<typeof setInterval> | undefined, tab: Tab | null = null;
/** What to do now, in the words the page already uses for each way to sign in. */
const words = computed(() => { const l = s.login.value; if (!l || l.state === "done" || l.state === "failed" || l.state === "timeout" || l.state === "cancelled") return "";
  if (l.note && l.method === "paste-code" && !l.needsCode && l.state === "waiting") return "The code was not accepted. Cancel, then start again to get a new one.";
  return l.method === "paste-code" ? pasteWords(l) : l.method === "oauth-browser" ? browserWords(l) : l.code ? "Open the sign-in page on any device, sign in, and enter this code:" : "Starting the sign-in…"; });
const now = ref(Date.now()), copied = ref("");
watch(() => [s.signing.value, s.login.value?.state], ([id, state]) => {
  clearInterval(poll); clearInterval(tick);
  if (id && (state === "starting" || state === "waiting" || state === "waiting-choice")) { poll = setInterval(() => void s.post("finish"), 2000); tick = setInterval(() => { now.value = Date.now(); }, 1000); }
});
watch(s.login, (login) => { if (tab && !keepTab(followLogin(tab, login))) tab = null; });
onMounted(() => { if (!props.accounts) void s.load(); });
onBeforeUnmount(() => { clearInterval(poll); clearInterval(tick); if (s.signing.value) void s.close(); });
async function start(id: string) {
  const choice = props.provider ? startFor(props.provider, host) : null;
  tab = id.trim() && (choice?.start === "oauth-browser" || choice?.start === "paste-code") ? openBlank() : null;
  const ok = await s.start(id, choice?.start, !!tab);
  if (!ok && tab) { try { tab.w.close(); } catch { /* gone */ } tab = null; }
}
async function copyText(value: string) { if (await copy(value)) { copied.value = value; setTimeout(() => { if (copied.value === value) copied.value = ""; }, 1500); } }
async function submitCode() { const value = code.value.trim(); code.value = ""; if (value) await s.post("code", { code: value }); }
async function remove() { const id = asked.value!.id; asked.value = null; await s.remove(id); emit("changed"); }
async function close() { await s.close(); emit("changed"); }
</script>

<template>
  <div class="ta sx-r pan" role="group" :aria-label="`${label} accounts`">
    <p v-if="s.list.value === null" class="s">Reading the accounts…</p>
    <ul v-else class="rows" aria-label="Accounts">
      <li v-for="a in s.list.value" :key="a.id" class="ar" :data-account="a.id">
        <div class="who"><b>{{ a.id }}</b><span class="s">{{ planWord(a) ?? "Plan not known" }} · {{ usedBy(a.agents) }}</span><span class="s lg" :class="{ out: loginLine(a).out }" data-login>{{ loginLine(a).text }}</span><span v-if="a.sameAs" class="s lg out" data-same>Same account as {{ a.sameAs }}. Remove one of them.</span></div>
        <div class="gs"><UsageGauge v-for="g in accountGauges(a)" :key="g.id" :g="g" compact /><span v-if="!accountGauges(a).length" class="s nr">{{ noReading(a) }}</span></div>
        <div class="act"><AnButton v-if="a.signedIn === false" small kind="primary" :aria-label="`Sign in to ${a.id} again`" @click="start(a.id)">Sign in again</AnButton><AnButton v-if="a.removable !== false" small kind="danger" :aria-label="`Remove account ${a.id}`" @click="asked = { id: a.id, at: $event.currentTarget as HTMLElement }">Remove</AnButton></div>
      </li>
      <li v-if="!s.list.value.length" class="s">No account yet. Add one below.</li>
    </ul>
    <form class="add" @submit.prevent="start(name)"><input v-model="name" class="sx-in nm" aria-label="Account name" placeholder="Account name" autocomplete="off" /><AnButton type="submit" kind="primary">Add account</AnButton></form>
    <Sheet :open="!!s.signing.value" :width="520" :height="500" label="Sign in" fit @close="close()">
      <h2>Sign in to {{ s.signing.value }}</h2>
      <p v-if="!s.login.value" role="status">Preparing sign-in…</p>
      <p v-else-if="words" role="status">{{ words }}</p>
      <p v-if="provider && !s.login.value" class="s">{{ hintOf(provider, host) }}</p>
      <p v-if="s.login.value?.code && words" class="lk"><b class="cd">{{ s.login.value.code }}</b><button type="button" class="link" @click="copyText(s.login.value.code)">{{ copied === s.login.value.code ? "Copied" : "Copy code" }}</button></p>
      <p v-if="s.login.value?.url && words" class="lk"><a class="link" :href="s.login.value.url" target="_blank" rel="noopener noreferrer">Open sign-in page</a><button type="button" class="link" @click="copyText(s.login.value.url)">{{ copied === s.login.value.url ? "Copied" : "Copy link" }}</button></p>
      <form v-if="s.login.value?.needsCode && s.login.value.state === 'waiting'" class="add" autocomplete="off" @submit.prevent="submitCode"><input v-model="code" class="sx-in tk" aria-label="Sign-in code" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste the code" /><AnButton type="submit" kind="primary" :disabled="!code.trim()">Continue</AnButton></form>
      <div v-if="s.login.value?.state === 'waiting-choice'" class="add"><AnButton v-for="choice in s.login.value.choices" :key="choice.n" @click="s.post('choice', { n: choice.n })">{{ choice.label }}</AnButton></div>
      <p v-if="s.login.value?.note && words" class="er" role="alert">{{ s.login.value.note }}</p>
      <p v-if="s.login.value?.expiresAt && words" class="s">Time left: {{ leftText(s.login.value.expiresAt, now) }}</p>
      <p v-if="s.login.value?.state === 'done'" role="status">Signed in.</p>
      <p v-if="s.login.value?.reason" class="er" role="alert">{{ s.login.value.reason }}</p>
      <p v-if="s.err.value" class="er" role="alert">{{ s.err.value }}</p>
      <AnButton @click="close()">{{ s.login.value?.state === 'done' ? 'Close' : 'Cancel' }}</AnButton>
    </Sheet>
    <p v-if="s.err.value && !s.signing.value" class="er" role="alert">{{ s.err.value }}</p>
    <Confirm :open="!!asked" :anchor="asked?.at" :title="`Remove account ${asked?.id ?? ''}?`" note="agentnet signs this account out and deletes its login from its folder. An agent that uses it must be stopped first." action="Remove" danger @yes="remove" @close="asked = null" />
  </div>
</template>

<style scoped>
.ta{gap:12px}
.rows{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;align-self:stretch}
.act{display:flex;gap:8px;align-items:center;justify-content:flex-end;min-width:70px}
.lg.out{color:var(--an-bad)}
.ar{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,420px) auto;gap:20px;align-items:center;min-height:56px;padding:8px 0;border-top:1px solid var(--an-ink-8)}
.ar:first-child{border-top:0}
.who{display:flex;flex-direction:column;gap:2px;min-width:0;overflow-wrap:anywhere}
.s{color:var(--an-sx-soft)}
.gs{display:flex;flex-direction:column;gap:8px;min-width:0}
.nr{font:var(--an-font-sx-v)}
.add{display:flex;flex-wrap:wrap;align-items:center;gap:8px;align-self:stretch;min-width:0}
.add .nm{flex:0 0 200px;height:36px;border-radius:var(--an-r-in)}
.add .tk{flex:1 1 auto;min-width:0;height:36px;border-radius:var(--an-r-in)}
.lk{display:flex;align-items:center;gap:16px}
.cd{font-family:var(--an-mono,ui-monospace,monospace);letter-spacing:.04em;user-select:all}
.link{border:0;padding:0;background:none;color:var(--an-sx-soft);font:inherit;text-decoration:underline;cursor:pointer}
.er{margin:0;color:var(--an-bad)}
</style>
