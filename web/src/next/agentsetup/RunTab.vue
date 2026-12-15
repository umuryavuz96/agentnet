<script setup lang="ts">
// The Run tab of an agent: its provider and model (left empty, agentnet picks as for any start), its effort, where it compacts, which
// memory it keeps, and whether its boss may start copies of it for a big piece of work. An identity has the provider and model only:
// its agents start on them unless they name their own. The kinds and their models come from the runtime registry, as in the spawn dialog.
import { computed, onMounted, ref } from "vue";
import ProviderModel from "../../components/ProviderModel.vue";
import { keepModel, kindOf, loadRuntimes, modelChoices, modelValue, providerChoices, startsOn, type RuntimeView } from "../agents/runtimes";
import Select from "../../ui/Select.vue";
import Seg from "../ui/Seg.vue";
import Switch from "../ui/Switch.vue";
import { lists } from "../../lists";
import { memoryWord, setField, tokensWord, type Draft, type Memory } from "../pagekit/standing";

const p = defineProps<{ level: "agent" | "identity" | "base"; draft: Draft; errs: Record<string, string>; /** the memory it keeps now, read from the files */ memory: Memory | null }>();
const runtimes = ref<RuntimeView[]>([]), loadErr = ref("");
onMounted(() => { loadRuntimes().then((l) => { runtimes.value = l; }).catch((e: Error) => { loadErr.value = e.message; }); });
const pick = (l: readonly string[], now: string | undefined) => [
  { value: "", label: "agentnet picks", hint: "The routing decides at each start" },
  ...[...l, ...(now && !l.includes(now) ? [now] : [])].map((m) => ({ value: m, label: m })),
];
const provider = computed({
  get: () => p.draft.own.provider ?? "",
  set: (v: string) => { setField(p.draft, "provider", v || undefined); setField(p.draft, "model", keepModel(runtimes.value, kindOf(runtimes.value, v || undefined), p.draft.own.model)); }, // a model of another provider does not stay
});
const model = computed({ get: () => modelValue(runtimes.value, kind.value, p.draft.own.model), set: (v: string) => setField(p.draft, "model", v || undefined) });
const kind = computed(() => kindOf(runtimes.value, p.draft.own.provider));
const startsChip = computed(() => startsOn(runtimes.value, p.draft.own.provider, p.draft.own.model));
const effort = computed({ get: () => p.draft.own.effort ?? "", set: (v: string) => setField(p.draft, "effort", v || undefined) });
/** The window in thousands of tokens, as the field shows it. */
const windowK = computed({
  get: () => (p.draft.own.context_window ? String(Math.round(p.draft.own.context_window / 1000)) : ""),
  set: (v: string) => { const n = Math.round(Number(v)); setField(p.draft, "context_window", v.trim() && n > 0 ? n * 1000 : undefined); },
});
const MEMORY = [["own", "Its own"], ["project", "The project's"]] as const;
const memory = computed({ get: () => p.draft.own.memory ?? "own", set: (v: "own" | "project") => setField(p.draft, "memory", v === "own" ? undefined : v) });
const copies = computed(() => p.draft.own.copies ?? { allowed: false, max: 2 });
function setCopies(c: { allowed: boolean; max: number }) { setField(p.draft, "copies", c.allowed ? c : undefined); }
</script>

<template>
  <div class="rn">
    <section class="as-card" aria-label="Provider and model">
      <div class="as-grid">
        <div class="as-field">
          <span class="as-lbl">Provider</span>
          <Select v-model="provider" :options="providerChoices(runtimes, draft.own.provider)" label="Provider" id="setup-provider" :invalid="!!errs.provider" />
          <p v-if="errs.provider" class="as-bad" role="alert">{{ errs.provider }}</p>
        </div>
        <div class="as-field">
          <span class="as-lbl">Model</span>
          <Select v-model="model" :options="modelChoices(runtimes, kind, draft.own.model)" label="Model" id="setup-model" :invalid="!!errs.model" />
          <p v-if="errs.model" class="as-bad" role="alert">{{ errs.model }}</p>
        </div>
      </div>
      <p v-if="loadErr" class="as-bad" role="alert">Could not read the providers: {{ loadErr }}</p>
      <p v-else class="as-sub starts"><span>Starts on</span><ProviderModel v-if="startsChip" :row="startsChip" /></p>
      <p class="as-sub">{{ level === "identity" ? "Its agents start on this unless they name their own." : "A spawn that names a provider or model wins over this." }} Empty: agentnet picks as for any start.</p>
    </section>

    <section v-if="level === 'agent'" class="as-card" aria-label="Effort">
      <div class="as-grid">
        <div class="as-field">
          <span class="as-lbl">Effort</span>
          <Select v-model="effort" :options="pick(lists.efforts, draft.own.effort)" label="Effort" id="setup-effort" :invalid="!!errs.effort" />
          <p v-if="errs.effort" class="as-bad" role="alert">{{ errs.effort }}</p>
        </div>
      </div>
      <p class="as-sub">Effort counts at every start.</p>
    </section>

    <section v-if="level === 'agent'" class="as-card" aria-label="Context window">
      <label class="as-field">
        <span class="as-lbl">Context window</span>
        <span class="as-line"><input v-model.lazy="windowK" class="as-in num" :class="{ bad: errs.context_window }" inputmode="numeric" placeholder="Default" aria-label="Context window in thousands of tokens" /><span class="as-sub">thousand tokens{{ draft.own.context_window ? ` (${tokensWord(draft.own.context_window)})` : "" }}</span></span>
      </label>
      <p class="as-sub">Where the agent compacts its conversation. Empty: the default.</p>
      <p v-if="errs.context_window" class="as-bad" role="alert">{{ errs.context_window }}</p>
    </section>

    <section v-if="level === 'agent'" class="as-card" aria-label="Memory">
      <h3 class="as-h">Memory</h3>
      <Seg v-model="memory" class="mem" :items="MEMORY" label="Memory" fill />
      <p class="as-sub">{{ memory === "own" ? "It keeps its own memory folder: what it learns stays with it." : "It shares the memory of the project it works on with the other agents there." }}</p>
      <div v-if="p.memory" class="now">
        <span class="as-lbl">Now</span>
        <span class="tx"><span class="as-v">{{ memoryWord(p.memory, "agent") }} {{ p.memory.file ? "It reads MEMORY.md there at every start." : "No MEMORY.md there yet." }}</span><span v-if="p.memory.path" class="pth" :title="p.memory.path">{{ p.memory.path }}</span></span>
      </div>
      <p v-if="errs.memory" class="as-bad" role="alert">{{ errs.memory }}</p>
    </section>

    <section v-if="level === 'agent'" class="as-card" aria-label="Copies">
      <div class="as-line">
        <span class="tx"><span class="as-h">Copies</span><span class="as-sub">Its boss may start copies of it while a big piece of work needs them. A copy ends with its work.</span></span>
        <Switch :model-value="copies.allowed" label="Copies allowed" @update:model-value="setCopies({ ...copies, allowed: $event })" />
      </div>
      <label v-if="copies.allowed" class="as-line">
        <span class="as-lbl">At the same time, at most</span>
        <input class="as-in num" type="number" min="1" max="20" :value="copies.max" aria-label="Copies at the same time, at most" @change="setCopies({ allowed: true, max: Math.max(1, Math.min(20, Math.round(Number(($event.target as HTMLInputElement).value)) || 1)) })" />
      </label>
      <p v-if="errs.copies" class="as-bad" role="alert">{{ errs.copies }}</p>
    </section>
  </div>
</template>

<style scoped>
.rn{display:flex;flex-direction:column;gap:12px}
.num{width:120px;flex:none}
.starts{display:flex;align-items:center;gap:8px}
.mem{max-width:360px}
.tx{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0}
.now{display:grid;grid-template-columns:48px minmax(0,1fr);gap:10px;align-items:baseline;padding-top:8px;border-top:1px solid var(--an-sx-edge)}
.as-v{font:var(--an-font-sx-v);color:var(--an-ink)}
.pth{font:var(--an-font-sx-mono);color:var(--an-sx-soft);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
</style>
