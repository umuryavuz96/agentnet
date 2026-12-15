<script setup lang="ts">
// One provider on Connections with all its accounts (AGENT-1261). Header, always visible: the mark, the label, "3 accounts: main, work, test",
// one status chip for each account, the Add account button and the chevron. Body, when open: one AccountRow for each account.
// Collapsed by default. A provider with no account shows "Not connected" and Add account. Opening animates opacity and transform only,
// and the header box never changes size. The page owns the sign-in forms and the server calls: this section only emits `add` and `remove`.
// Nothing here names a provider: everything comes from the ProviderAccountsView.
import { ref } from "vue";
import VendorMark from "../../components/VendorMark.vue";
import Icon from "../../ui/Icon.vue";
import AnButton from "../ui/AnButton.vue";
import AccountRow from "./AccountRow.vue";
import { accountsLine, chipOf, type ProviderAccountsView } from "./accountView";
const props = defineProps<{ provider: ProviderAccountsView; open?: boolean; busy?: boolean }>();
defineEmits<{ add: []; remove: [id: string] }>();
const shown = ref(props.open === true);
const toggle = () => { if (props.provider.accounts.length) shown.value = !shown.value; };
</script>

<template>
  <section class="prov-section" :data-kind="provider.kind">
    <header class="head">
      <button type="button" class="toggle" :aria-expanded="shown" :disabled="provider.accounts.length === 0" @click="toggle">
        <VendorMark v-if="provider.mark" :mark="provider.mark" :size="32" />
        <span class="text">
          <b class="label">{{ provider.label }}</b>
          <span class="line">{{ accountsLine(provider.accounts) }}</span>
        </span>
        <span class="chips">
          <span v-for="a in provider.accounts" :key="a.id" class="chip" :class="chipOf(a, provider.status.missing).tone" :title="a.id">{{ chipOf(a, provider.status.missing).word }}</span>
        </span>
        <Icon name="chevron-down" :size="16" class="chev" :class="{ up: shown }" />
      </button>
      <AnButton small :disabled="busy" @click="$emit('add')">Add account</AnButton>
    </header>
    <Transition name="fold">
      <div v-if="shown && provider.accounts.length" class="body">
        <AccountRow v-for="a in provider.accounts" :key="a.id" :account="a" :missing="provider.status.missing" :busy="busy" @remove="(id) => $emit('remove', id)">
          <template #usage><slot name="usage" :account="a" /></template>
        </AccountRow>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.prov-section{display:flex;flex-direction:column;padding:0 12px;border-radius:var(--an-radius-card);background:var(--an-ink-5)}
.head{display:flex;align-items:center;gap:12px;height:64px;flex:none}
.toggle{display:flex;align-items:center;gap:12px;flex:1;min-width:0;height:100%;padding:0;border:0;background:none;color:var(--an-ink);font:inherit;text-align:left;cursor:pointer}
.toggle:disabled{cursor:default}
.text{display:flex;flex-direction:column;min-width:0;flex:1}
.label{font:var(--an-font-small);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.line{font-size:var(--an-text-aux);color:var(--an-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chips{display:flex;gap:6px;flex:none;overflow:hidden}
.chip{padding:2px 8px;border-radius:999px;background:var(--an-ink-8);color:var(--an-muted);font-size:var(--an-text-aux);white-space:nowrap}
.chip.ok{background:var(--an-soft-on);color:var(--an-on)}
.chip.warn{background:var(--an-soft-pend);color:var(--an-pend)}
.chip.bad{background:var(--an-soft-bad);color:var(--an-bad)}
.chev{flex:none;color:var(--an-muted);transition:transform var(--an-dur-fold) var(--an-ease-fold)}
.chev.up{transform:rotate(180deg)}
.toggle:disabled .chev{visibility:hidden}
.body{padding-bottom:4px}
.fold-enter-active,.fold-leave-active{transition:opacity var(--an-dur-fold) var(--an-ease-fold),transform var(--an-dur-fold) var(--an-ease-fold)}
.fold-enter-from,.fold-leave-to{opacity:0;transform:translateY(-4px)}
@media (prefers-reduced-motion:reduce){.fold-enter-active,.fold-leave-active,.chev{transition:none}}
</style>
