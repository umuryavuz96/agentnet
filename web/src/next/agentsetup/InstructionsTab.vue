<script setup lang="ts">
// The Instructions tab: every text the agent reads, in the order it reads them at every start (src/net/standingHas.ts texts):
// the rules for every agent, its identity's text (or its own version of it), its identity's rules, its own rules, then the texts
// of its work folder and its MEMORY.md. Each says where it comes from; a long one is folded. This level's own texts keep their
// edit; an inherited one has a way to the window where it changes (the identity, the base). A work folder's text is read only.
import { computed, reactive } from "vue";
import AnButton from "../ui/AnButton.vue";
import Md from "../pagekit/Md.vue";
import { fromWord, textsOf, type Draft, type Level, type SetupView, type TextRow } from "../pagekit/standing";

const p = defineProps<{ level: Level; view: SetupView; draft: Draft; errs: Record<string, string>; /** its identity, for the way there */ identity: string }>();
const emit = defineEmits<{ open: [level: Level, id: string] }>();
const rows = computed(() => textsOf(p.level, p.view.has.texts, p.draft));
const textErr = computed(() => p.errs.text || p.errs.own || p.errs.identity_text || "");

/** A text longer than this folds; "Show all" opens it. */
const LONG = 1200;
const keyOf = (t: TextRow) => `${t.part}:${t.path}`;
const opened = reactive<Record<string, boolean>>({});
const long = (t: TextRow) => t.text.length > LONG || t.text.split("\n").length > 16;

const TITLE: Record<string, string> = { "base-rules": "Rules for every agent", identity: "Its identity's text", own: "Its own version of its identity's text", "identity-rules": "Its identity's rules", rules: "Its own rules", browser: "Its browsers", memory: "Its memory" };
function title(t: TextRow): string {
  if (t.part === "work") return p.view.has.work && t.path.startsWith(`${p.view.has.work}/`) ? t.path.slice(p.view.has.work.length + 1) : t.path;
  if (p.level === "identity" && t.part === "identity") return "The identity's text";
  if (p.level === "identity" && t.part === "identity-rules") return "Its rules";
  if (p.level === "base" && t.part === "base-rules") return "Rules for every agent";
  return TITLE[t.part] ?? t.part;
}
/** Where an inherited text changes: the window of its level. */
const way = (t: TextRow): { label: string; level: Level; id: string } | null => {
  if (t.edit) return null;
  if (t.from === "base" && p.level !== "base") return { label: "Open the base", level: "base", id: "base" };
  if (t.from === "identity" && p.level === "agent" && p.identity) return { label: "Open the identity", level: "identity", id: p.identity };
  return null;
};
const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);
const note = (t: TextRow): string => {
  if (t.part === "work") return "Read only here: it changes in its work folder.";
  if (t.part === "memory") return "Its memory: it reads this file at every start.";
  if (t.part === "browser") return "agentnet writes this from its browser accounts.";
  if (t.edit === "own") return "It keeps this text when the identity changes.";
  if (t.part === "identity" && p.level === "agent") return "It follows its identity: a change there counts here at the next start.";
  if (t.edit === "rules") return p.level === "base" ? "For every agent, before its identity's text." : p.level === "identity" ? "On top of the text, for every agent of this identity." : "On top of its identity, for this agent only.";
  return "";
};
function useOwn() { p.draft.text.own = p.draft.text.own ?? p.view.text.identity; }
function back() { p.draft.text.own = null; }
</script>

<template>
  <div class="ins">
    <p class="as-sub top">{{ rows.length === 1 ? "It reads this text at every start." : `It reads these ${rows.length} texts in this order at every start.` }}</p>
    <section v-for="t in rows" :key="keyOf(t)" class="as-card" :aria-label="title(t)">
      <h3 class="as-h">
        <span class="tt">{{ title(t) }}</span>
        <span class="as-tag" :class="{ own: t.from === level }">{{ fromWord(t.from, level) }}</span>
        <span v-if="t.when" class="as-tag warn">{{ t.when }}</span>
        <span class="grow" />
        <span v-if="!t.edit && t.size" class="n">{{ kb(t.size) }}</span>
        <AnButton v-if="level === 'agent' && t.part === 'identity'" small icon="pen" @click="useOwn">Use its own version</AnButton>
        <AnButton v-else-if="level === 'agent' && t.edit === 'own'" small icon="rotate-ccw" @click="back">Follow the identity again</AnButton>
        <AnButton v-if="way(t)" small icon="arrow-up-right" @click="emit('open', way(t)!.level, way(t)!.id)">{{ way(t)!.label }}</AnButton>
      </h3>
      <p v-if="note(t)" class="as-sub">{{ note(t) }}</p>
      <p v-if="t.path && !t.edit" class="pth" :title="t.path">{{ t.path }}</p>
      <template v-if="t.edit">
        <textarea v-model="draft.text[t.edit]" class="as-in mono" :class="{ bad: t.edit === 'rules' ? errs.rules : textErr }" :rows="rows.length === 1 ? 26 : t.edit === 'rules' ? 6 : 12"
          :aria-label="title(t)" :placeholder="t.edit === 'rules' ? 'Answer in two lines.' : 'What this identity knows and how it works.'" />
        <p v-if="t.edit === 'rules' && errs.rules" class="as-bad" role="alert">{{ errs.rules }}</p>
        <p v-else-if="t.edit !== 'rules' && textErr" class="as-bad" role="alert">{{ textErr }}</p>
      </template>
      <template v-else-if="t.text.trim()">
        <div :id="`ins-${keyOf(t)}`" class="ro" :class="{ fold: long(t) && !opened[keyOf(t)] }"><Md :text="t.text" /></div>
        <button v-if="long(t)" type="button" class="more" :aria-expanded="!!opened[keyOf(t)]" :aria-controls="`ins-${keyOf(t)}`" @click="opened[keyOf(t)] = !opened[keyOf(t)]">
          {{ opened[keyOf(t)] ? "Show less" : `Show all (${kb(t.size)})` }}
        </button>
      </template>
      <p v-else class="as-none">{{ t.part === "identity" ? "The identity has no text." : "This text is empty." }}</p>
    </section>
  </div>
</template>

<style scoped>
.ins{display:flex;flex-direction:column;gap:12px}
.top{padding:0 2px}
.tt{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.as-h{flex-wrap:nowrap}
.pth{margin:0;font:var(--an-font-sx-mono);color:var(--an-sx-soft);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ro{position:relative;overflow:hidden;padding:8px 10px;border-radius:var(--an-r-in);background:var(--an-sx-fill);font:var(--an-font-sx-v);color:var(--an-ink);overflow-wrap:anywhere}
/* folded: the first lines, then a fade into the card */
.ro.fold{max-height:220px}
.ro.fold::after{content:"";position:absolute;left:0;right:0;bottom:0;height:56px;background:linear-gradient(to bottom,transparent,var(--an-sx-fill));pointer-events:none}
.more{align-self:flex-start;min-height:32px;padding:0 10px;border:0;border-radius:var(--an-r-in);background:var(--an-sx-fill);box-shadow:inset 0 0 0 1px var(--an-sx-edge-2);color:var(--an-ink);font:var(--an-font-sx-sub);cursor:pointer}
.more:hover{background:var(--an-sx-fill-2)}
.more:focus-visible{outline:2px solid var(--an-sel);outline-offset:1px}
</style>
