<script setup lang="ts">
// The Permissions tab: first what the settings say in plain words (what the agent does without asking, what it asks
// for, what it never does), then the mode, then the two lists. A list shows this level's own rules; the rules a lower
// level gives fold under one count. Adding starts from a few plain examples; a raw pattern can still be typed.
// The keys by name (never a value) and the hooks (read only). A block of the base stays for every agent: it shows a lock.
import { computed, reactive, ref } from "vue";
import Icon from "../../ui/Icon.vue";
import Select from "../../ui/Select.vue";
import AddFrom from "./AddFrom.vue";
import SetupList from "./SetupList.vue";
import { vFit } from "../pagekit/fitText";
import { isBypass, modeHint, modeText, MODES } from "../../permissionMode";
import { askWord, foldOf, picksFor, ruleWord, summaryOf, type PermPick } from "../pagekit/permWords";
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
/** The rules of this level and those below, then what its work folder and agentnet add: those add up and change in their own files. */
const allow = computed(() => [...ruleRowsOf(p.level, eff.value.permissions.allow, p.draft, "allow"), ...p.view.has.permissions.allow.map((i) => ({ name: i.name, from: i.from, mine: false, locked: false }))]);
const deny = computed(() => [...ruleRowsOf(p.level, eff.value.permissions.deny, p.draft, "deny"), ...p.view.has.permissions.deny.map((i) => ({ name: i.name, from: i.from, mine: false, locked: true }))]);
const hooks = computed(() => [...eff.value.hooks, ...p.view.has.hooks]);
const keys = computed(() => rowsOf(p.level, eff.value.keys, p.draft, "keys").map((r) => ({ ...r, about: eff.value.keys.find((k) => k.name === r.name)?.set === false ? "Not in its env file" : r.about })));
const RULE = /^\S.{0,200}$/, KEY = /^[A-Z_][A-Z0-9_]{0,63}$/;

// ---------- in plain words ----------
const sentence = (l: readonly string[]) => (l.length ? `${l.join("; ")}.`.replace(/^./, (c) => c.toUpperCase()) : "");
const plain = computed(() => [
  { k: "Without asking", v: isBypass(shown.value) ? "Every tool and command." : sentence(summaryOf(allow.value.map((r) => r.name))) || "Nothing yet: add a rule below." },
  { k: "Asks you first", v: askWord(shown.value) },
  { k: "Never", v: sentence(summaryOf(deny.value.map((r) => r.name))) || "Nothing is blocked." },
]);

// ---------- the two lists ----------
const LISTS = [["allow", "Allowed tools", "Runs without asking."], ["deny", "Blocked tools", "Never runs, in any mode."]] as const;
const rowsFor = (w: "allow" | "deny") => (w === "allow" ? allow.value : deny.value);
const folds = computed(() => ({ allow: foldOf(allow.value, p.level), deny: foldOf(deny.value, p.level) }));
const opened = reactive({ allow: false, deny: false });
const adders = ref<Record<string, InstanceType<typeof AddFrom> | null>>({});
function pick(which: "allow" | "deny", x: PermPick) {
  if (x.fill) { adders.value[which]?.fill(x.fill.text, x.fill.from, x.fill.to); return; }
  for (const r of x.rules) addRule(p.draft, which, r, eff.value.permissions[which]);
}
</script>

<template>
  <div class="pm">
    <section class="as-card" aria-label="In plain words">
      <h3 class="as-h">In plain words</h3>
      <dl class="pw">
        <div v-for="l in plain" :key="l.k" class="pw-r"><dt>{{ l.k }}</dt><dd>{{ l.v }}</dd></div>
      </dl>
    </section>

    <section class="as-card" aria-label="Mode">
      <h3 class="as-h">Mode</h3>
      <Select v-model="mode" :options="options" label="Mode" id="setup-mode" :invalid="!!errs.permissions" />
      <p class="as-sub">{{ modeHint(shown) }}</p>
      <p v-if="isBypass(shown)" class="warn" role="note"><Icon name="triangle-alert" :size="14" />This mode asks for nothing: the agent runs every command without asking you first. Only the blocked tools below stop it.</p>
      <p v-if="errs.permissions" class="as-bad" role="alert">{{ errs.permissions }}</p>
    </section>

    <div class="two">
      <section v-for="[which, title, note] in LISTS" :key="which" class="as-card" :aria-label="title">
        <h3 class="as-h">{{ title }} <span class="n">{{ rowsFor(which).length }}</span></h3>
        <p class="as-sub">{{ note }}</p>
        <div v-if="picksFor(which, rowsFor(which).map((r) => r.name)).length" class="picks" role="group" :aria-label="`Add to ${title.toLowerCase()}`">
          <button v-for="x in picksFor(which, rowsFor(which).map((r) => r.name))" :key="x.label" type="button" class="pk" :title="x.rules.join(', ') || x.fill?.text" @click="pick(which, x)">
            <Icon name="plus" :size="12" /><span class="pk-l">{{ x.label }}</span><span class="pk-a">{{ x.about }}</span>
          </button>
        </div>
        <AddFrom :ref="(c) => (adders[which] = c as InstanceType<typeof AddFrom> | null)" :lib="[]" :have="rowsFor(which).map((r) => r.name)" :free="RULE" :placeholder="which === 'allow' ? 'Or type a pattern, such as Bash(git status:*)' : 'Or type a pattern, such as Bash(sudo rm:*)'" :label="`Type a pattern for ${title.toLowerCase()}`" free-note="Add this rule" @add="addRule(draft, which, $event, eff.permissions[which])" />
        <div v-if="folds[which].open.length" class="as-rows">
          <div v-for="r in folds[which].open" :key="r.name" class="as-row">
            <span class="tx"><span v-fit="{ text: ruleWord(r.name), on: true }" class="nm" :title="ruleWord(r.name)" /><span v-fit="{ text: r.name, on: true }" class="ab as-mono" :title="r.name" /></span>
            <span class="as-tag" :class="{ own: r.mine }">{{ fromWord(r.from, level) }}</span>
            <span v-if="r.locked" class="as-x lk" title="A block of the base goes only by a change of its file" aria-label="Locked"><Icon name="lock" :size="14" /></span>
            <button v-else-if="r.mine" type="button" class="as-x" :aria-label="`Remove ${r.name}`" @click="removeRule(draft, which, r.name)"><Icon name="x" :size="14" /></button>
          </div>
        </div>
        <template v-if="folds[which].given.length">
          <button type="button" class="fold" :aria-expanded="opened[which]" :aria-controls="`pm-${which}-given`" @click="opened[which] = !opened[which]">
            <Icon name="chevron-right" :size="14" class="cv" /><span>{{ folds[which].label }}</span><span class="grow" /><span class="as-sub">{{ opened[which] ? "Hide" : "Show" }}</span>
          </button>
          <Transition name="pm-fd">
            <div v-show="opened[which]" :id="`pm-${which}-given`" class="as-rows">
              <div v-for="r in folds[which].given" :key="r.name" class="as-row">
                <span class="tx"><span v-fit="{ text: ruleWord(r.name), on: opened[which] }" class="nm" :title="ruleWord(r.name)" /><span v-fit="{ text: r.name, on: opened[which] }" class="ab as-mono" :title="r.name" /></span>
                <span v-if="r.locked" class="as-x lk" :title="`Given ${fromWord(r.from, level)}: blocks add up, so no setup above can take this one away`" :aria-label="`Locked, given ${fromWord(r.from, level)}`"><Icon name="lock" :size="14" /></span>
                <button v-else-if="r.mine" type="button" class="as-x" :aria-label="`Remove ${r.name}`" @click="removeRule(draft, which, r.name)"><Icon name="x" :size="14" /></button>
              </div>
            </div>
          </Transition>
        </template>
        <p v-if="!rowsFor(which).length" class="as-none">None.</p>
      </section>
    </div>

    <SetupList title="Keys" :level="level" :rows="keys" :lib="[]" noun="key" :can-off="false" :readonly="fileOnly" :err="errs.keys"
      sub="Keys by name only: the agent reads their values from its env file. agentnet never shows a value."
      :free="KEY" place="Add a key by its name, e.g. SHOP_TOKEN" empty="No key." @add="addTo(draft, 'keys', $event)" @remove="removeFrom(draft, 'keys', $event)" />

    <section class="as-card" aria-label="Hooks">
      <h3 class="as-h">Hooks <span class="n">{{ hooks.length }} · read only</span></h3>
      <div v-if="hooks.length" class="as-rows">
        <div v-for="(h, i) in hooks" :key="i" class="as-row">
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
.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:start}
.warn{display:flex;align-items:center;gap:8px;margin:0;padding:8px 10px;border-radius:var(--an-r-in);background:color-mix(in srgb,var(--an-bad) 12%,transparent);color:var(--an-ink);font:var(--an-font-sx-v)}
.warn :deep(svg){flex:none;color:var(--an-bad)}
.lk{cursor:default;color:var(--an-sx-soft)}
.lk:hover{background:none;color:var(--an-sx-soft)}
.ev{min-width:96px;justify-content:center}
/* in plain words: three lines, the word on the left, what the file says on the right */
.pw{display:flex;flex-direction:column;gap:6px;margin:0}
.pw-r{display:grid;grid-template-columns:120px minmax(0,1fr);gap:12px;align-items:baseline}
.pw dt{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.pw dd{margin:0;font:var(--an-font-sx-v);color:var(--an-ink);overflow-wrap:anywhere}
/* the examples to start from: small buttons that wrap; the card's inner corner (--an-r-in) */
.picks{display:flex;flex-wrap:wrap;gap:6px}
.pk{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:4px 10px 4px 8px;border:0;border-radius:var(--an-r-in);background:var(--an-sx-fill);box-shadow:inset 0 0 0 1px var(--an-sx-edge-2);color:var(--an-ink);font:var(--an-font-sx-sub);cursor:pointer;text-align:left}
.pk:hover{background:var(--an-sx-fill-2)}
.pk:focus-visible,.fold:focus-visible{outline:2px solid var(--an-sel);outline-offset:1px}
.pk-l{font-weight:600}
.pk-a{color:var(--an-sx-soft)}
/* the rules a lower level gives: one line with their count; open shows them */
.fold{display:flex;align-items:center;gap:6px;min-height:36px;margin:0;padding:0 6px;border:0;border-radius:var(--an-r-in);background:none;color:var(--an-ink);font:var(--an-font-sx-k);cursor:pointer;text-align:left}
.fold:hover{background:var(--an-sx-row-hover)}
.fold .cv{transition:transform var(--an-dur-hover,.15s)}
.fold[aria-expanded="true"] .cv{transform:rotate(90deg)}
.fold .grow{flex:1}
.pm-fd-enter-active,.pm-fd-leave-active{transition:opacity .15s ease}
.pm-fd-enter-from,.pm-fd-leave-to{opacity:0}
@media (prefers-reduced-motion:reduce){.fold .cv,.pm-fd-enter-active,.pm-fd-leave-active{transition:none}}
</style>
