<script setup lang="ts">
// One provider on the Usage tab: its gauges (from its caps), then tokens, cost and agents. Labels come from the API.
import { computed } from "vue";
import UsageGauge from "./UsageGauge.vue";
import VendorMark from "./VendorMark.vue";
import { costLine, gaugesOf, tokenWords, type ProviderUsage } from "../next/pagekit/providerUsage";
const props = defineProps<{ p: ProviderUsage }>();
const gauges = computed(() => gaugesOf(props.p));
</script>

<template>
  <section class="pc" :aria-label="p.label">
    <h3><span class="n"><VendorMark :mark="p.mark" :size="16" />{{ p.label }}</span><span class="st" :class="{ on: p.connected }">{{ p.connected ? "Connected" : "Not connected" }}</span></h3>
    <div class="gs">
      <UsageGauge v-for="g in gauges" :key="g.id" :g="g" />
      <p v-if="!gauges.length" class="none">No limit reading for this provider.</p>
    </div>
    <p v-if="p.period" class="pd">Tokens and cost: {{ p.period }}</p>
    <dl class="tk">
      <div><dt>Input</dt><dd>{{ tokenWords(p.tokens.input) }}</dd></div>
      <div><dt>Cached</dt><dd>{{ tokenWords(p.tokens.cachedInput) }}</dd></div>
      <div><dt>Output</dt><dd>{{ tokenWords(p.tokens.output) }}</dd></div>
      <div><dt>Agents live</dt><dd>{{ p.agents }}</dd></div>
    </dl>
    <p class="cs"><span>Cost</span><b>{{ costLine(p) }}</b></p>
  </section>
</template>

<style scoped>
.pc{display:flex;flex-direction:column;gap:12px;padding:14px 16px;border-radius:12px;background:color-mix(in srgb,var(--ink) 4%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 9%,transparent)}
h3{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin:0}
.n{display:inline-flex;align-items:center;gap:6px;min-width:0;font:700 15px var(--body);color:var(--ink)}
.st{font:500 11.5px var(--mono);color:var(--muted)}.st.on{color:var(--on)}
.gs{display:flex;flex-direction:column;gap:10px;min-height:44px}
.none{margin:0;font:500 12.5px var(--body);color:var(--muted)}
.pd{margin:0;font:500 11.5px var(--mono);color:var(--muted)}
.tk{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:0}
.tk div{min-width:0}
.cs{display:flex;flex-wrap:wrap;gap:4px 8px;margin:0;font:500 11px var(--body);color:var(--muted)}
.cs b{font:600 13px var(--mono);font-variant-numeric:tabular-nums;color:var(--ink)}
dt{font:500 11px var(--body);color:var(--muted)}
dd{margin:2px 0 0;font:600 13px var(--mono);font-variant-numeric:tabular-nums;color:var(--ink)}
</style>
