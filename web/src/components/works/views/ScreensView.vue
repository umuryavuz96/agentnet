<script setup lang="ts">
// The Screens tab of a work G<n>: one card per page, its newest version shown, a picker of every version (v1, v2 ... with time and
// agent). A pick shows that version in the same frame (a fixed 16:10 box: the card does not resize). A page the owner has not
// picked follows its newest version, so a new shot shows at once. The whole tab is read: a page needs all its versions.
import { computed, ref, watch } from "vue";
import Tile from "../Tile.vue";
import FocusView from "../../chat/FocusView.vue";
import { usePicFocus } from "../../chat/picFocus";
import { moreRows, tabRows } from "../../../works/goalPanel";
import { groupByPage, type ScreenPage } from "../../../works/screens";
import { lastWord } from "../../../works/view";

const props = defineProps<{ goal: number; label: string }>();
const t = computed(() => tabRows(props.goal, "screens"));
const pf = usePicFocus(); // a shot opens large in place, as in the chat
const pages = computed(() => groupByPage(t.value.rows));
/** the version the owner picked per page; none = follow the newest */
const picked = ref<Record<string, number>>({});
const shown = (p: ScreenPage) => p.versions.find((v) => v.version === picked.value[p.page]) ?? p.versions[0]!;
const pick = (page: string, version: number) => { picked.value = { ...picked.value, [page]: version }; };
const by = (r: { agent: string | null }) => r.agent ?? "agent";
// a live read drops the older pages the tab had read: the key moves with the rows, so the rest is read again
watch(() => `${t.value.rows.length}:${t.value.next}`, () => { if (t.value.next) void moreRows(props.goal, "screens"); }, { immediate: true });
</script>

<template>
  <div class="sk-grid ir" data-tab="screens">
    <Tile :label="label" :count="t.count" id="goal-screens">
      <div class="sv-pages">
        <section v-for="p in pages" :key="p.page" class="sv-card" :data-page="p.page">
          <header class="sv-hd"><b class="mono" :title="p.page">{{ p.page }}</b><span class="sv-n">{{ p.versions.length === 1 ? "1 version" : `${p.versions.length} versions` }}</span></header>
          <a v-if="shown(p).url" class="sv-pic" :href="shown(p).url!" target="_blank" rel="noopener" role="button" aria-haspopup="dialog" @click="pf.open($event, shown(p).url!, shown(p).row.key)"><img :src="shown(p).url!" :alt="`${p.page} v${shown(p).version}`" /></a>
          <div v-else class="sv-pic sv-gone"><b>File not on disk</b><span class="mono" :title="shown(p).row.key">{{ shown(p).row.key.split("/").pop() }}</span></div>
          <p class="sv-cap">v{{ shown(p).version }} · {{ lastWord(shown(p).row.at) }} · {{ by(shown(p).row) }}</p>
          <div class="sv-pick" role="group" :aria-label="`Versions of ${p.page}`">
            <button v-for="v in p.versions" :key="v.row.id" type="button" class="sv-v" :aria-pressed="shown(p).row.id === v.row.id"
              :title="`${new Date(v.row.at).toLocaleString('en-GB')} · ${by(v.row)}`" @click="pick(p.page, v.version)">
              <b>v{{ v.version }}</b><span>{{ lastWord(v.row.at) }} · {{ by(v.row) }}</span>
            </button>
          </div>
        </section>
      </div>
      <p v-if="!pages.length" class="sk-nil">Nothing on this tab.</p>
    </Tile>
    <FocusView v-if="pf.pic.value" :path="pf.pic.value.path" :image-src="pf.pic.value.src" :origin="pf.pic.value.origin" @close="pf.close" />
  </div>
</template>

<style scoped>
.mono{font-family:var(--mono)}
.sv-pages{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.sv-card{display:flex;flex-direction:column;gap:8px;min-width:0;padding:10px;border-radius:10px;background:color-mix(in srgb,var(--ink) 4%,transparent)}
.sv-hd{display:flex;align-items:baseline;justify-content:space-between;gap:8px;min-width:0}
.sv-hd b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
.sv-n{flex:none;font-size:12px;color:var(--muted)}
.sv-pic{display:block;aspect-ratio:16/10;border-radius:8px;overflow:hidden;background:color-mix(in srgb,var(--ink) 8%,transparent)}
.sv-pic img{display:block;width:100%;height:100%;object-fit:contain}
.sv-gone{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:0 12px;font-size:12.5px;color:var(--muted)}
.sv-gone span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px}
.sv-cap{margin:0;font-size:12px;line-height:16px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sv-pick{display:flex;gap:6px;overflow-x:auto;padding-bottom:2px;height:48px;flex:none}
.sv-v{all:unset;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;gap:1px;flex:none;max-width:150px;height:44px;padding:0 9px;border-radius:7px;cursor:pointer;font-size:11.5px;line-height:15px;color:var(--ink);background:color-mix(in srgb,var(--ink) 7%,transparent)}
.sv-v b{font-size:12.5px}
.sv-v span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}
.sv-v:hover{background:color-mix(in srgb,var(--ink) 12%,transparent)}
.sv-v[aria-pressed="true"]{outline:2px solid var(--sel);outline-offset:-2px}
.sv-v:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
</style>
