<script setup lang="ts">
// Kind `review`: a pull request review that waits for the owner's verdict (owner Q2, 3 Dec: it lives in Sidekick, the chat keeps
// only its chip). It keeps what the chat's review card did: the pull request, what, why and who; the findings with their kind,
// file and line, each with a tick that says whether it is posted (an owner edit `post`, so the agent reads it with `get`); the
// count of what will be posted; keys 1 to 4 on the panel pick the verdict (the draft's own actions, drawn by the shell's action
// row, the suggested one first); and a line to tell the agent what to change in the owner's own words.
import { computed, ref } from "vue";
import Icon from "../../../ui/Icon.vue";
import { renderCell } from "../../../md";
import { str } from "./edit";
import { makeForRow } from "../../../works/refer";
import { vRefer } from "../../../works/referMenu";
import type { KindEmits, KindProps } from "./types";

const props = defineProps<KindProps>();
const emit = defineEmits<KindEmits>();
const meta = computed(() => props.content.meta);
const pr = computed(() => str(meta.value.pr));
/** "owner/repo #12" from a GitHub pull request address; else the address */
const prLabel = computed(() => { const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(pr.value); return m ? `${m[1]} #${m[2]}` : pr.value; });
const who = computed(() => (Array.isArray(meta.value.who) ? (meta.value.who as unknown[]).flatMap((p) => (p && typeof p === "object" && str((p as Record<string, unknown>).name) ? [{ name: str((p as Record<string, unknown>).name), note: str((p as Record<string, unknown>).note) }] : [])) : []));
const findings = computed(() => props.content.items);
const posted = (f: Record<string, unknown>) => f.post !== false;
const count = computed(() => {
  const f = findings.value;
  if (!f.length) return "No findings";
  const parts = (["bug", "question", "nit"] as const).map((k) => { const n = f.filter((x) => x.kind === k).length; return n ? `${n} ${k}${n > 1 ? "s" : ""}` : ""; }).filter(Boolean);
  return `${parts.join(", ")} · ${f.filter(posted).length} will be posted`;
});
const KIND: Record<string, [string, string]> = { bug: ["bad", "Bug"], question: ["info", "Question"], nit: ["skip", "Nit"] };
const VERDICT: Record<string, string> = { comment: "Comment", changes: "Request changes", approve: "Approve" };
const suggested = computed(() => VERDICT[str(meta.value.suggested)] ?? null);
const where = (f: Record<string, unknown>) => (f.file ? `${str(f.file)}${typeof f.line === "number" ? `:${f.line}` : ""}` : "");
const md = (s: unknown) => renderCell(str(s));
const tick = (key: string, was: boolean) => { if (!props.locked) emit("edit", key, { post: !was }); };

function key(e: KeyboardEvent) {
  if (props.locked || e.repeat || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input,textarea")) return;
  const a = props.content.actions[Number(e.key) - 1];
  if (a) { e.preventDefault(); emit("action", a.id); }
}
const change = ref("");
function tell() { const t = change.value.trim(); if (t && !props.locked) { emit("tell", t); change.value = ""; } }
</script>

<template>
  <section class="kr" data-kind="review" tabindex="-1" :aria-label="`Review of ${prLabel}`" @keydown="key">
    <a v-if="pr" class="kv-pr" :href="pr" target="_blank" rel="noopener noreferrer"><Icon name="git-pull-request" :size="14" /><b>{{ prLabel }}</b><Icon name="arrow-up-right" :size="12" /></a>
    <dl v-if="meta.what || meta.why || who.length" class="kv-f">
      <!-- eslint-disable vue/no-v-html -- sanitized in md.ts -->
      <template v-if="meta.what"><dt>What</dt><dd v-html="md(meta.what)" /></template>
      <template v-if="meta.why"><dt>Why</dt><dd v-html="md(meta.why)" /></template>
      <!-- eslint-enable vue/no-v-html -->
      <template v-if="who.length"><dt>Who</dt><dd class="kv-who"><span v-for="p in who" :key="p.name" class="kv-p"><i aria-hidden="true">{{ p.name.slice(0, 1).toUpperCase() }}</i>{{ p.name }} {{ p.note }}</span></dd></template>
    </dl>
    <p class="kr-meta"><b>Findings</b> {{ count }}</p>
    <TransitionGroup v-if="findings.length" tag="ul" name="kr" class="kr-list" aria-label="Findings">
      <li v-for="(f, i) in findings" :key="f.id" :class="['kr-row', { 'kr-off': !posted(f) }]" data-row v-refer="(q: string | null) => makeForRow(head.id, f.id, where(f) || `Finding ${i + 1}`, q)">
        <button type="button" class="kr-ck" role="checkbox" :aria-checked="posted(f)" :aria-label="`Post finding ${i + 1}`" :disabled="locked" @click="tick(f.id, posted(f))"><Icon v-if="posted(f)" name="check" :size="12" /></button>
        <div class="kr-main kv-main">
          <div class="kr-line">
            <span v-if="where(f)" class="kv-path">{{ where(f) }}</span>
            <span :class="['kr-tag', 'kv-k', KIND[str(f.kind)]?.[0]]">{{ KIND[str(f.kind)]?.[1] ?? str(f.kind) }}</span>
          </div>
          <!-- eslint-disable-next-line vue/no-v-html -- sanitized in md.ts -->
          <p class="kv-t" v-html="md(f.text)" />
        </div>
      </li>
    </TransitionGroup>
    <p v-if="!locked && content.actions.length" class="kr-hint">
      <template v-if="suggested">Suggested: <b>{{ suggested }}</b>. </template>Keys 1 to {{ Math.min(content.actions.length, 9) }} pick a verdict below.
    </p>
    <form v-if="!locked" class="kv-in" @submit.prevent="tell">
      <input v-model="change" type="text" maxlength="1500" :placeholder="`Or tell ${head.agent ?? 'the agent'} what to change`" :aria-label="`Tell ${head.agent ?? 'the agent'} what to change`" />
      <button type="submit" aria-label="Send the change" :disabled="!change.trim()"><Icon name="arrow-up" :size="15" /></button>
    </form>
  </section>
</template>

<style src="./kinds.css"></style>
<style scoped>
.kr:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px;border-radius:var(--an-radius-small)}
p,dl,dd{margin:0}
.kv-pr{display:inline-flex;align-self:flex-start;align-items:center;gap:6px;min-height:32px;padding:0 10px;border-radius:var(--an-radius-button);background:var(--an-sx-fill);color:var(--an-ink);font:var(--an-font-sx-h);text-decoration:none}
.kv-pr:hover{background:var(--an-sx-fill-hover,var(--an-sx-fill))}
.kv-pr:focus-visible{outline:2px solid var(--an-sel);outline-offset:1px}
.kv-f{display:grid;grid-template-columns:56px minmax(0,1fr);gap:8px 12px;align-items:baseline}
.kv-f dt{font:var(--an-font-sx-lbl);color:var(--an-sx-soft)}
.kv-who{display:flex;flex-wrap:wrap;gap:6px 14px}
.kv-p{display:inline-flex;align-items:center;gap:6px;min-width:0}
.kv-p i{display:grid;flex:none;place-items:center;width:20px;height:20px;border-radius:50%;background:var(--an-sx-fill);font:var(--an-font-sx-tag);font-style:normal;color:var(--an-ink)}
.kv-main{gap:6px;padding-top:4px}
.kv-path{min-width:0;overflow:hidden;font:var(--an-font-sx-mono);color:var(--an-sx-soft);text-overflow:ellipsis;white-space:nowrap}
.kv-k.bad{background:color-mix(in srgb,var(--an-bad) 16%,transparent);color:var(--an-bad)}
.kv-k.info{background:color-mix(in srgb,var(--an-sel) 16%,transparent);color:var(--an-sel)}
.kv-t{overflow-wrap:anywhere}
.kv-t :deep(code){padding:1px 5px;border-radius:5px;background:var(--an-sx-fill);font:var(--an-font-sx-mono)}
.kr-off .kv-t{text-decoration:line-through}
.kv-in{display:flex;align-items:center;gap:8px;min-height:44px;padding:0 6px 0 16px;border-radius:22px;background:var(--an-bg);box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.kv-in:focus-within{box-shadow:inset 0 0 0 1px var(--an-sel)}
.kv-in input{flex:1;min-width:0;padding:0;border:0;background:none;color:var(--an-ink);font:var(--an-font-reading)}
.kv-in input:focus{outline:none}
.kv-in input::placeholder{color:var(--an-muted)}
.kv-in button{display:grid;flex:none;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:var(--an-ink);color:var(--an-bg);cursor:pointer}
.kv-in button:disabled{background:var(--an-sx-fill);color:var(--an-muted);cursor:default}
</style>
