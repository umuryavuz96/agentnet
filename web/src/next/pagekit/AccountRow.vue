<script setup lang="ts">
// One account of a provider inside ProviderSection.vue: its name, the signed-in label, a status chip, how many agents use it, a slot for
// its usage windows (AGENT-1255), and Disconnect. The page confirms and calls the server; this row only says `remove`. No provider name here.
import AnButton from "../ui/AnButton.vue";
import { chipOf, usedBy, type AccountView } from "./accountView";
const props = defineProps<{ account: AccountView; missing?: string | null; busy?: boolean }>();
defineEmits<{ remove: [id: string] }>();
const chip = () => chipOf(props.account, props.missing);
</script>

<template>
  <div class="acct-row" :data-account="account.id">
    <div class="who">
      <b class="name">{{ account.id }}</b>
      <span v-if="account.label" class="label">{{ account.label }}</span>
    </div>
    <span class="chip" :class="chip().tone">{{ chip().word }}</span>
    <span class="used">{{ usedBy(account.agents) }}</span>
    <div class="usage"><slot name="usage" /></div>
    <AnButton small kind="danger" :disabled="busy" @click="$emit('remove', account.id)">Disconnect</AnButton>
  </div>
</template>

<style scoped>
.acct-row{display:flex;align-items:center;gap:12px;min-height:48px;padding:8px 0;border-top:1px solid var(--an-ink-8)}
.who{display:flex;flex-direction:column;min-width:0;flex:1 1 140px}
.name{font:var(--an-font-small);font-weight:600;overflow-wrap:anywhere}
.label{font-size:var(--an-text-aux);color:var(--an-muted);overflow-wrap:anywhere}
.chip{flex:none;padding:2px 8px;border-radius:999px;background:var(--an-ink-8);color:var(--an-muted);font-size:var(--an-text-aux)}
.chip.ok{background:var(--an-soft-on);color:var(--an-on)}
.chip.warn{background:var(--an-soft-pend);color:var(--an-pend)}
.chip.bad{background:var(--an-soft-bad);color:var(--an-bad)}
.used{flex:none;font-size:var(--an-text-aux);color:var(--an-muted)}
.usage{flex:1 1 160px;min-width:0}
.usage:empty{display:none}
</style>
