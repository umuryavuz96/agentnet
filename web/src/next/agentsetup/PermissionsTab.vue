<script setup lang="ts">
// The Permissions tab: the mode in plain words (the one that asks for nothing says so), the tools allowed and blocked,
// the keys by name (never a value) and the hooks (read only). A block of the base stays for every agent: it shows a lock.
import { computed } from "vue";
import Icon from "../../ui/Icon.vue";
import Select from "../../ui/Select.vue";
import AddFrom from "./AddFrom.vue";
import SetupList from "./SetupList.vue";
import { isBypass, modeHint, modeText, MODES } from "../../permissionMode";
import { addRule, addTo, fromWord, removeFrom, removeRule, ruleRowsOf, rowsOf, type Draft, type Level, type SetupView } from "../pagekit/standing";

const p = defineProps<{ level: Level; view: SetupView; draft: Draft; errs: Record<string, string> }>();
/** The base changes its mode and rules here; its keys and hooks change in its file only. */
const fileOnly = computed(() => p.level === "base");
const eff = computed(() => p.view.effective);
/** The mode a lower level gives: the effective mode when this level sets none. */
const given = computed(() => (p.view.own.permissions?.defaultMode ? null : eff.value.permissions.mode));
const mode = computed({
  get: () => p.draft.own.permissions?.defaultMode ?? "",
  set: (m: string) => {
    if (m) (p.draft.own.permissions ??= {}).defaultMode = m;
    else if (p.draft.own.permissions) { delete p.draft.own.permissions.defaultMode; if (!Object.keys(p.draft.own.permissions).length) delete p.draft.own.permissions; }
  },
});
const shown = computed(() => mode.value || given.value || null);
const options = computed(() => [
  { value: "", label: p.level === "base" ? "Claude's own setting" : p.level === "identity" ? `As the base says: ${modeText(given.value)}` : `As given: ${modeText(given.value)}`, hint: modeHint(p.level === "base" ? null : given.value) },
  ...MODES.map((m) => ({ value: m, label: modeText(m), hint: modeHint(m) })),
]);
const allow = computed(() => ruleRowsOf(p.level, eff.value.permissions.allow, p.draft, "allow"));
const deny = computed(() => ruleRowsOf(p.level, eff.value.permissions.deny, p.draft, "deny"));
const keys = computed(() => rowsOf(p.level, eff.value.keys, p.draft, "keys").map((r) => ({ ...r, about: eff.value.keys.find((k) => k.name === r.name)?.set === false ? "Not in its env file" : r.about })));
const RULE = /^\S.{0,200}$/, KEY = /^[A-Z_][A-Z0-9_]{0,63}$/;
</script>

<template>
  <div class="pm">
    <section class="as-card" aria-label="Mode">
      <h3 class="as-h">Mode</h3>
      <Select v-model="mode" :options="options" label="Mode" id="setup-mode" :invalid="!!errs.permissions" />
      <p class="as-sub">{{ modeHint(shown) }}</p>
      <p v-if="isBypass(shown)" class="warn" role="note"><Icon name="triangle-alert" :size="14" />This mode asks for nothing: the agent runs every command without asking you first. Only the blocked tools below stop it.</p>
      <p v-if="errs.permissions" class="as-bad" role="alert">{{ errs.permissions }}</p>
    </section>

    <div class="two">
      <section v-for="[which, title, rows, note] in ([['allow', 'Allowed tools', allow, 'Runs without asking.'], ['deny', 'Blocked tools', deny, 'Never runs, in any mode.']] as const)" :key="which" class="as-card" :aria-label="title">
        <h3 class="as-h">{{ title }} <span class="n">{{ rows.length }}</span></h3>
        <p class="as-sub">{{ note }}</p>
        <AddFrom :lib="[]" :have="rows.map((r) => r.name)" :free="RULE" :placeholder="which === 'allow' ? 'Bash(git status:*)' : 'Bash(sudo rm:*)'" :label="`Add to ${title.toLowerCase()}`" free-note="Add this rule" @add="addRule(draft, which, $event, eff.permissions[which])" />
        <div v-if="rows.length" class="as-rows">
          <div v-for="r in rows" :key="r.name" class="as-row">
            <span class="tx"><span class="nm as-mono" :title="r.name">{{ r.name }}</span></span>
            <span class="as-tag" :class="{ own: r.mine }">{{ fromWord(r.from, level) }}</span>
            <span v-if="r.locked" class="as-x lk" :title="r.from === level ? 'A block of the base goes only by a change of its file' : `Given ${fromWord(r.from, level)}: blocks add up, so no setup above can take this one away`" :aria-label="`Locked, given ${fromWord(r.from, level)}`"><Icon name="lock" :size="14" /></span>
            <button v-else-if="r.mine" type="button" class="as-x" :aria-label="`Remove ${r.name}`" @click="removeRule(draft, which, r.name)"><Icon name="x" :size="14" /></button>
          </div>
        </div>
        <p v-else class="as-none">None.</p>
      </section>
    </div>

    <SetupList title="Keys" :level="level" :rows="keys" :lib="[]" noun="key" :can-off="false" :readonly="fileOnly" :err="errs.keys"
      sub="Keys by name only: the agent reads their values from its env file. agentnet never shows a value."
      :free="KEY" place="Add a key by its name, e.g. SHOP_TOKEN" empty="No key." @add="addTo(draft, 'keys', $event)" @remove="removeFrom(draft, 'keys', $event)" />

    <section class="as-card" aria-label="Hooks">
      <h3 class="as-h">Hooks <span class="n">read only</span></h3>
      <div v-if="eff.hooks.length" class="as-rows">
        <div v-for="(h, i) in eff.hooks" :key="i" class="as-row">
          <span class="ev as-tag">{{ h.event }}</span>
          <span class="tx"><span class="nm as-mono" :title="h.command">{{ h.command }}</span></span>
          <span class="as-tag">{{ fromWord(h.from, level) }}</span>
        </div>
      </div>
      <p v-else class="as-none">No hook. The Hooks page changes them.</p>
    </section>
  </div>
</template>

<style scoped>
.pm{display:flex;flex-direction:column;gap:12px}
.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.warn{display:flex;align-items:center;gap:8px;margin:0;padding:8px 10px;border-radius:var(--an-r-in);background:color-mix(in srgb,var(--an-bad) 12%,transparent);color:var(--an-ink);font:var(--an-font-sx-v)}
.warn :deep(svg){flex:none;color:var(--an-bad)}
.lk{cursor:default;color:var(--an-sx-soft)}
.lk:hover{background:none;color:var(--an-sx-soft)}
.ev{min-width:96px;justify-content:center}
</style>
