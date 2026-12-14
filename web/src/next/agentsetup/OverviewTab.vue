<script setup lang="ts">
// The Overview tab: who the agent is and whether it runs. An agent: its identity (opens it), what it is for, its boss,
// its state with Start/Stop/Restart and its channel (shown only). An identity: what it is for, the caller's facts about
// it (slot "about": grade, roles, changes) and the standing agents made from it, with "New agent from this".
import { computed } from "vue";
import AnButton from "../ui/AnButton.vue";
import Icon from "../../ui/Icon.vue";
import { CHANGED_WORD, setField, showChanged, stateWord, type Draft, type Level, type SetupView, type StandingRow } from "../pagekit/standing";

const p = defineProps<{
  level: Level; id: string; view: SetupView; draft: Draft; errs: Record<string, string>;
  row?: StandingRow | null; busy: string;
}>();
const emit = defineEmits<{ identity: [id: string]; agent: [name: string]; newFrom: [id: string]; act: [what: "start" | "stop" | "restart"] }>();
const state = computed(() => (p.row ? stateWord(p.row) : null));
const description = computed({ get: () => p.draft.own.description ?? "", set: (v: string) => setField(p.draft, "description", v) });
const boss = computed({ get: () => p.draft.own.boss ?? "", set: (v: string) => setField(p.draft, "boss", v.trim() || undefined) });
</script>

<template>
  <div class="ov">
    <section v-if="level === 'agent'" class="as-card">
      <div class="as-grid">
        <div class="as-field">
          <span class="as-lbl">Identity</span>
          <button type="button" class="idl" :title="`Open the identity ${draft.own.identity}`" @click="emit('identity', draft.own.identity ?? '')">
            <Icon name="brain" :size="14" /><span>{{ draft.own.identity || "none" }}</span><Icon name="chevron-right" :size="12" />
          </button>
          <p v-if="errs.identity" class="as-bad" role="alert">{{ errs.identity }}</p>
        </div>
        <div class="as-field">
          <span class="as-lbl">State</span>
          <div class="as-line st">
            <span class="as-tag" :class="state?.tone === 'bad' ? 'bad' : state?.tone === 'warn' ? 'warn' : state?.tone === 'off' ? '' : 'new'">{{ state?.text ?? "Stopped" }}</span>
            <span class="grow" />
            <AnButton v-if="!row?.live" small icon="play" :disabled="!!busy" @click="emit('act', 'start')">{{ busy === "start" ? "Starting…" : "Start" }}</AnButton>
            <template v-else>
              <AnButton small icon="refresh-cw" :disabled="!!busy" @click="emit('act', 'restart')">{{ busy === "restart" ? "Restarting…" : "Restart" }}</AnButton>
              <AnButton small icon="circle-stop" :disabled="!!busy" @click="emit('act', 'stop')">{{ busy === "stop" ? "Stopping…" : "Stop" }}</AnButton>
            </template>
          </div>
          <p v-if="row && showChanged(row)" class="chg" role="status">{{ CHANGED_WORD }}. Press Restart to use the change now.</p>
          <p v-if="row?.error || view.error" class="as-bad" role="alert">{{ row?.error || view.error }}</p>
        </div>
      </div>
    </section>

    <section class="as-card">
      <label class="as-field">
        <span class="as-lbl">{{ level === "agent" ? "What it is for" : "What this identity is for" }}</span>
        <textarea v-model="description" class="as-in" :class="{ bad: errs.description }" rows="3" :placeholder="level === 'agent' ? 'Answers questions about the shop' : 'Builds small web apps from a brief'" />
      </label>
      <p v-if="errs.description" class="as-bad" role="alert">{{ errs.description }}</p>
      <div v-if="level === 'agent'" class="as-grid">
        <label class="as-field">
          <span class="as-lbl">Boss</span>
          <input v-model.lazy="boss" class="as-in" :class="{ bad: errs.boss }" placeholder="Nobody: it answers you" />
          <p v-if="errs.boss" class="as-bad" role="alert">{{ errs.boss }}</p>
        </label>
        <div class="as-field">
          <span class="as-lbl">Channel</span>
          <span class="as-in ro" :title="draft.own.channel?.spec">{{ draft.own.channel?.spec ?? "None: you reach it in agentnet" }}</span>
          <p v-if="errs.channel" class="as-bad" role="alert">{{ errs.channel }}</p>
        </div>
      </div>
    </section>

    <slot name="about" />

    <section v-if="level === 'identity'" class="as-card">
      <h3 class="as-h">Its agents <span class="n">{{ view.agents.length }}</span><span class="grow" />
        <AnButton small icon="plus" @click="emit('newFrom', id)">New agent from this</AnButton>
      </h3>
      <div v-if="view.agents.length" class="as-rows">
        <button v-for="a in view.agents" :key="a" type="button" class="as-row ag" @click="emit('agent', a)">
          <Icon name="bot" :size="14" /><span class="tx"><span class="nm">{{ a }}</span></span><Icon name="chevron-right" :size="12" />
        </button>
      </div>
      <p v-else class="as-none">No standing agent uses this identity yet.</p>
    </section>
  </div>
</template>

<style scoped>
.ov{display:flex;flex-direction:column;gap:12px}
.idl{display:flex;align-items:center;gap:8px;height:36px;padding:0 10px;border:0;border-radius:var(--an-r-in);background:var(--an-sx-fill);box-shadow:inset 0 0 0 1px var(--an-sx-edge-2);color:var(--an-ink);font:var(--an-font-sx-k);cursor:pointer;text-align:left}
.idl span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.idl:hover{background:var(--an-sx-fill-2)}
.idl:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
.st{min-height:36px}
/* a changed setup: what it means and that Restart, beside it, uses it now */
.chg{margin:4px 0 0;font:var(--an-font-sx-sub);color:var(--an-pend)}
.st .grow{flex:1}
.ro{display:flex;align-items:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-sx-soft);background:none}
.ag{width:100%;border-left:0;border-right:0;border-bottom:0;background:none;color:var(--an-ink);cursor:pointer;text-align:left;padding:6px 4px}
.ag:first-child{border-top:0}
.ag:hover{background:var(--an-sx-row-hover)}
</style>
