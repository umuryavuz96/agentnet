<script setup lang="ts">
// The accounts a pasted token signs in, under their provider on Connections (AGENT-1308): one row for each account with its name, plan,
// windows (the Usage tab's gauge), how many agents use it and Remove with a confirm; and a form for a name and a token.
// The token goes to the server once and the field is emptied before the call returns. Nothing here names a provider.
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api } from "../../ui/api";
import UsageGauge from "../../components/UsageGauge.vue";
import AnButton from "../ui/AnButton.vue";
import Confirm from "./Confirm.vue";
import Sheet from "./Sheet.vue";
import { usedBy } from "./accountView";
import { accountGauges, loginLine, noReading, planWord, type TokenAccount } from "./tokenAccountView";
import { useTokenAccounts } from "./tokenAccounts";
const props = defineProps<{ label?: string; setupHint: string; signinHint?: string; accounts?: TokenAccount[] }>();
const s = useTokenAccounts(api);
const name = ref<HTMLInputElement | null>(null), token = ref<HTMLInputElement | null>(null);
const paste = ref(false), code = ref(""), kind = ref<"normal" | "token">("normal");
let poll: ReturnType<typeof setInterval> | undefined;
watch(() => [s.signing.value, s.login.value?.state] as const, ([id, state]) => { clearInterval(poll); if (id && (state === "starting" || state === "waiting")) poll = setInterval(() => void s.refresh(), 1500); });
onBeforeUnmount(() => { clearInterval(poll); if (s.signing.value) void s.cancel(); });
async function start() { if (name.value) await s.start(name.value.value, kind.value); }
async function again(id: string) { await s.start(id, "normal"); }
async function sendCode() { const value = code.value.trim(); code.value = ""; if (value) await s.sendCode(value); }
const asked = ref<{ id: string; at: HTMLElement } | null>(null);
if (props.accounts) s.list.value = props.accounts; // a story or a test hands the list in
onMounted(() => { if (!props.accounts) void s.load(); });
async function submit() { if (name.value && token.value) { const ok = await s.save(name.value, token.value); if (!ok) token.value.focus(); } }
async function confirmed() { const id = asked.value!.id; asked.value = null; await s.remove(id); }
</script>

<template>
  <div class="ta sx-r pan" role="group" :aria-label="`${label ?? 'Provider'} accounts`">
    <p v-if="s.list.value === null" class="s" role="status">Reading the accounts…</p>
    <ul v-else class="rows" aria-label="Accounts">
      <li v-for="a in s.list.value" :key="a.id" class="ar" :data-account="a.id">
        <div class="who"><b>{{ a.id }}</b><span class="s">{{ planWord(a) ?? "Plan not known" }} · {{ usedBy(a.agents) }}</span>
          <span class="s lg" :class="{ out: loginLine(a).out }" data-login>{{ loginLine(a).text }}</span><span v-if="a.sameAs" class="s lg out" data-same>Same account as {{ a.sameAs }}. Remove one of them.</span></div>
        <div class="gs">
          <UsageGauge v-for="g in accountGauges(a)" :key="g.id" :g="g" compact />
          <span v-if="!accountGauges(a).length" class="s nr">{{ noReading(a) }}</span>
        </div>
        <div class="act">
        <AnButton v-if="a.login === 'normal' && loginLine(a).out" small kind="primary" :aria-label="`Sign in to ${a.id} again`" @click="again(a.id)">Sign in again</AnButton>
        <AnButton small kind="danger" :disabled="s.removing.value === a.id" :aria-label="`Remove account ${a.id}`" @click="asked = { id: a.id, at: $event.currentTarget as HTMLElement }">{{ s.removing.value === a.id ? "Removing…" : "Remove" }}</AnButton>
        </div>
      </li>
      <li v-if="!s.list.value.length" class="s">No account yet. Add one below.</li>
    </ul>
    <form class="add" autocomplete="off" @submit.prevent="start">
      <input ref="name" class="sx-in nm" type="text" name="account-name" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="Account name" aria-label="Account name" />
      <select v-model="kind" class="sx-in sel" aria-label="Sign-in type">
        <option value="normal">Normal sign-in (recommended)</option>
        <option value="token">Setup token</option>
      </select>
      <AnButton type="submit" kind="primary">Add account</AnButton>
      <button type="button" class="link" @click="paste = !paste; kind = 'token'">Paste a token instead</button>
    </form>
    <p class="s">{{ kind === "normal" ? "Signs in with the provider's own sign-in, in a folder of its own inside agentnet. It renews itself, and after some weeks it asks to sign in again." : "A token that holds one year. It runs agents only: no usage numbers and no connectors of the account." }}</p>
    <form v-if="paste && kind === 'token'" class="add" autocomplete="off" @submit.prevent="submit">
      <input ref="token" class="sx-in tk" type="password" name="account-token" autocomplete="off" placeholder="Paste the token the command prints" aria-label="Token" :aria-invalid="!!s.err.value" />
      <AnButton type="submit" :disabled="s.saving.value">Save token</AnButton>
    </form>
    <p v-if="paste && kind === 'token'" class="s">Run <code>{{ setupHint }}</code> in a terminal, then paste the token.</p>
    <Sheet :open="!!s.signing.value" :width="520" :height="500" label="Sign in" fit @close="s.cancel()">
      <h2>Sign in to {{ s.signing.value }}</h2>
      <p v-if="s.login.value?.state === 'starting'" role="status">Preparing sign-in…</p>
      <template v-if="s.login.value?.state === 'waiting'">
        <p>{{ signinHint }}</p>
        <a v-if="s.login.value.url" :href="s.login.value.url" target="_blank" rel="noopener noreferrer">Open sign-in page</a>
        <form v-if="s.login.value.needsCode" class="add" @submit.prevent="sendCode">
          <input v-model="code" class="sx-in tk" aria-label="Sign-in code" autocomplete="off" placeholder="Paste sign-in code" />
          <AnButton type="submit" kind="primary">Continue</AnButton>
        </form>
      </template>
      <p v-if="s.login.value?.state === 'done'" role="status">Signed in.</p>
      <p v-if="s.login.value?.state === 'failed'" class="er" role="alert">{{ s.login.value.reason }}</p>
      <p v-if="s.err.value" class="er" role="alert">{{ s.err.value }}</p>
      <AnButton @click="s.cancel()">{{ s.login.value?.state === 'done' ? 'Close' : 'Cancel' }}</AnButton>
    </Sheet>
    <p v-if="s.err.value" class="er" role="alert">{{ s.err.value }}</p>
    <Confirm :open="!!asked" :anchor="asked?.at" :title="`Remove account ${asked?.id ?? ''}?`" note="agentnet signs this account out and deletes its folder. An agent that uses it must be stopped first." action="Remove" danger @yes="confirmed" @close="asked = null" />
  </div>
</template>

<style scoped>
.ta{gap:12px}
.rows{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;align-self:stretch}
.act{display:flex;gap:8px;align-items:center}
.lg.out{color:var(--an-bad)}
.add .sel{flex:0 0 auto;height:36px;border-radius:var(--an-r-in);padding:0 8px}
.ar{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,420px) auto;gap:20px;align-items:center;min-height:56px;padding:8px 0;border-top:1px solid var(--an-ink-8)}
.ar:first-child{border-top:0}
.who{display:flex;flex-direction:column;gap:2px;min-width:0;overflow-wrap:anywhere}
.s{color:var(--an-sx-soft)}
.gs{display:flex;flex-direction:column;gap:8px;min-width:0}
.nr{font:var(--an-font-sx-v)}
.add{display:flex;flex-wrap:wrap;align-items:center;gap:8px;align-self:stretch;min-width:0}
.add .nm{flex:0 0 200px;height:36px;border-radius:var(--an-r-in)}
.add .tk{flex:1 1 auto;min-width:0;height:36px;border-radius:var(--an-r-in)}
.link{border:0;background:none;color:var(--an-sx-soft);text-decoration:underline;cursor:pointer}
.er{margin:0;color:var(--an-bad)}
</style>
