<script setup lang="ts">
// ⌘K (agentnet-mac Sources/Screens/Inspectors/CommandPalette.swift:7-74): a 520 x 380 sheet; type to filter agents,
// teams and pages, up/down to move, Return to open, Esc to close. An agent or a team opens in the inspector.
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import { net, teams, useTeams } from "../../net";
import { doingLine } from "../agentRow";
import { go } from "../router";
import { shell } from "../shell/state";
import { ICON } from "../shell/nav";
import { move, paletteItems, rank, type PaletteItem } from "./palette";

const query = ref(""), at = ref(0);
const field = ref<HTMLInputElement | null>(null), list = ref<HTMLElement | null>(null);
const rows = computed(() => (shell.palette
  ? rank(paletteItems(Object.values(net.agents).map((a) => ({ id: a.id, name: a.name, life: a.life, job: a.job, sub: doingLine(a) })), teams.list), query.value)
  : []));
const icon = (i: PaletteItem) => (i.kind === "page" ? ICON[i.id] : i.kind === "team" ? "users" : "user");

let stopTeams: (() => void) | undefined, back: HTMLElement | null = null;
watch(() => shell.palette, async (open) => {
  if (!open) { stopTeams?.(); stopTeams = undefined; if (back && document.contains(back)) back.focus(); return; }
  back = document.activeElement as HTMLElement | null;
  query.value = ""; at.value = 0; stopTeams = useTeams();
  await nextTick(); field.value?.focus();
});
onBeforeUnmount(() => stopTeams?.());
watch(query, () => (at.value = 0));

const close = () => { shell.palette = false; };
function choose(i: PaletteItem | undefined) {
  if (!i) return;
  close();
  if (i.kind === "page") go(i.id); else shell.inspector = { kind: i.kind, id: i.id };
}
function key(e: KeyboardEvent) {
  if (e.isComposing) return;
  if (e.key === "Escape") close();
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    at.value = move(at.value, e.key === "ArrowDown" ? 1 : -1, rows.value.length);
    void nextTick(() => list.value?.querySelector("[aria-selected='true']")?.scrollIntoView({ block: "nearest" }));
  } else if (e.key === "Enter") choose(rows.value[at.value]);
  else if (e.key !== "Tab") return; // typing; Tab stays in the field
  e.preventDefault(); e.stopPropagation(); // Esc here must not also close the inspector
}
</script>

<template>
  <Transition name="an-pal">
    <div v-if="shell.palette" class="scrim" @mousedown.self.prevent="close" @keydown="key">
      <div class="sheet an-glass" role="dialog" aria-modal="true" aria-label="Find or run">
        <label class="field">
          <Icon name="search" :size="16" />
          <input ref="field" v-model="query" type="text" role="combobox" aria-expanded="true" aria-controls="an-pal-list" :aria-activedescendant="rows.length ? 'an-pal-' + at : undefined" placeholder="Go to agent, team or page" aria-label="Go to agent, team or page" autocomplete="off" spellcheck="false" />
        </label>
        <div id="an-pal-list" ref="list" class="list" role="listbox" aria-label="Results">
          <button v-for="(r, k) in rows" :id="'an-pal-' + k" :key="r.kind + r.id" type="button" tabindex="-1" role="option" class="row" :aria-selected="k === at" :data-kind="r.kind" @mousedown.prevent @click="choose(r)">
            <span class="ic"><Icon :name="icon(r)" :size="15" /></span>
            <span class="text"><b>{{ r.title }}</b><small v-if="r.sub">{{ r.sub }}</small></span>
          </button>
          <div v-if="!rows.length" class="none" role="status"><Icon name="search" :size="34" /><b>No Results for “{{ query }}”</b><span>Check the spelling or try a new search.</span></div>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.scrim{position:fixed;inset:0;z-index:900;display:flex;justify-content:center;align-items:flex-start;padding-top:var(--an-space-toolbar);background:color-mix(in srgb,var(--an-bg) 45%,transparent)}
.sheet{width:520px;height:380px;display:flex;flex-direction:column;overflow:hidden;border-radius:var(--an-radius-sheet);background:var(--an-glass-sheen),color-mix(in srgb,var(--an-panel) 90%,transparent);box-shadow:inset 0 0 0 .75px var(--an-ink-12),0 24px 60px color-mix(in srgb,var(--an-shade) 35%,transparent)} /* CommandPalette.swift:61 */
.field{display:flex;align-items:center;gap:8px;flex:none;padding:14px;border-bottom:1px solid var(--an-ink-12);color:var(--an-muted)}
.field input{flex:1;min-width:0;padding:0;border:0;outline:0;background:none;color:var(--an-ink);font:400 15px/22px var(--an-sans)} /* .title3, CommandPalette.swift:39 */
.field input:focus-visible{outline:0}
.list{flex:1;min-height:0;overflow-y:auto;padding:6px 8px;display:flex;flex-direction:column;gap:1px}
.row{display:flex;align-items:center;gap:8px;flex:none;min-height:44px;padding:4px 8px;border:0;border-radius:var(--an-radius-small);background:none;text-align:left;cursor:pointer}
.row:hover{background:var(--an-ink-5)}
.row[aria-selected="true"]{background:var(--an-ink-11)}
.ic{display:grid;place-items:center;width:18px;flex:none;color:var(--an-muted)}
.text{display:flex;flex-direction:column;gap:1px;min-width:0}
.text b,.text small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.text b{font:var(--an-font-small)}
.text small{font:var(--an-font-note);color:var(--an-muted)}
.none{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:16px;text-align:center;color:var(--an-muted);font:var(--an-font-small)}
.none b{font:var(--an-font-card-title-lg);color:var(--an-ink);overflow-wrap:anywhere}
.an-pal-enter-active,.an-pal-leave-active{transition:opacity var(--an-dur-pop) var(--an-ease-pop)}
.an-pal-enter-active .sheet,.an-pal-leave-active .sheet{transition:transform var(--an-dur-pop) var(--an-ease-pop)}
.an-pal-enter-from,.an-pal-leave-to{opacity:0}
.an-pal-enter-from .sheet,.an-pal-leave-to .sheet{transform:translateY(-8px) scale(.98)}
</style>
