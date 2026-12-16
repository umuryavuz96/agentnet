<script setup lang="ts">
// The accounts a pasted token signs in, under their provider on Connections (AGENT-1308): one row for each account with its name, plan,
// windows (the Usage tab's gauge), how many agents use it and Remove with a confirm; and a form for a name and a token.
// The token goes to the server once and the field is emptied before the call returns. Nothing here names a provider.
import { onMounted, ref } from "vue";
import { api } from "../../ui/api";
import UsageGauge from "../../components/UsageGauge.vue";
import AnButton from "../ui/AnButton.vue";
import Confirm from "./Confirm.vue";
import { usedBy } from "./accountView";
import { accountGauges, noReading, planWord, type TokenAccount } from "./tokenAccountView";
import { useTokenAccounts } from "./tokenAccounts";
const props = defineProps<{ label?: string; setupHint: string; accounts?: TokenAccount[] }>();
const s = useTokenAccounts(api);
const name = ref<HTMLInputElement | null>(null), token = ref<HTMLInputElement | null>(null);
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
        <div class="who"><b>{{ a.id }}</b><span class="s">{{ planWord(a) ?? "Plan not known" }} · {{ usedBy(a.agents) }}</span></div>
        <div class="gs">
          <UsageGauge v-for="g in accountGauges(a)" :key="g.id" :g="g" compact />
          <span v-if="!accountGauges(a).length" class="s nr">{{ noReading(a) }}</span>
        </div>
        <AnButton small kind="danger" :disabled="s.removing.value === a.id" :aria-label="`Remove account ${a.id}`" @click="asked = { id: a.id, at: $event.currentTarget as HTMLElement }">{{ s.removing.value === a.id ? "Removing…" : "Remove" }}</AnButton>
      </li>
      <li v-if="!s.list.value.length" class="s">No account yet. Add one: run <code>{{ setupHint }}</code> in a terminal and paste the token.</li>
    </ul>
    <form class="add" autocomplete="off" @submit.prevent="submit">
      <input ref="name" class="sx-in nm" type="text" name="account-name" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="Account name" aria-label="Account name" />
      <input ref="token" class="sx-in tk" type="password" name="account-token" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="Paste the token the command prints" aria-label="Token" :aria-invalid="!!s.err.value" />
      <AnButton type="submit" kind="primary" :disabled="s.saving.value">{{ s.saving.value ? "Saving…" : "Add account" }}</AnButton>
    </form>
    <p class="s">To add an account, sign in to it and run <code>{{ setupHint }}</code> in a terminal, then paste the token it prints. agentnet keeps the token in a private file and never shows it again.</p>
    <p v-if="s.err.value" class="er" role="alert">{{ s.err.value }}</p>
    <Confirm :open="!!asked" :anchor="asked?.at" :title="`Remove account ${asked?.id ?? ''}?`" note="agentnet deletes the token of this account. An agent that uses it must be stopped first." action="Remove" danger @yes="confirmed" @close="asked = null" />
  </div>
</template>

<style scoped>
.ta{gap:12px}
.rows{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;align-self:stretch}
.ar{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,420px) auto;gap:20px;align-items:center;min-height:56px;padding:8px 0;border-top:1px solid var(--an-ink-8)}
.ar:first-child{border-top:0}
.who{display:flex;flex-direction:column;gap:2px;min-width:0;overflow-wrap:anywhere}
.s{color:var(--an-sx-soft)}
.gs{display:flex;flex-direction:column;gap:8px;min-width:0}
.nr{font:var(--an-font-sx-v)}
.add{display:flex;align-items:center;gap:8px;align-self:stretch;min-width:0}
.add .nm{flex:0 0 200px;height:36px;border-radius:var(--an-r-in)}
.add .tk{flex:1 1 auto;min-width:0;height:36px;border-radius:var(--an-r-in)}
.er{margin:0;color:var(--an-bad)}
</style>
