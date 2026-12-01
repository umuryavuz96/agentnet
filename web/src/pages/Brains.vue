<script setup lang="ts">
// Brains (design file "Brains"): the fixed agent inventory every spawn starts from (brains dir, index.json maps roles to
// brains), one row each with its average grade and spawn count; the picked brain's detail in the pane at the right (a half
// sheet on a phone). Read only apart from "Add from Catalog". Data: GET v1/panel/brains; figures: next/pagekit/brains.ts.
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { api } from "../ui/api";
import Icon from "../ui/Icon.vue";
import { route, toHash } from "../router";
import BrainImport from "../components/BrainImport.vue";
import { baseName, changeHead, changes, grade, gradeNote, homePath, sentence, shortDate, totalSpawns, version, type BrainsData } from "../next/pagekit/brains";
import { listKeys } from "../next/pagekit/listKeys";
import { vMore } from "../next/pagekit/more";

const data = ref<BrainsData | null>(null), err = ref(""), loading = ref(true);
const brains = computed(() => data.value?.brains ?? []);
const selName = computed(() => route.value.query.brain ?? "");
const sel = computed(() => brains.value.find((b) => b.name === selName.value) ?? null);
/** Desktop always shows a brain in the pane: the chosen one, else the first. Phone shows the sheet only after a tap. */
const shown = computed(() => sel.value ?? brains.value[0] ?? null);
const total = computed(() => totalSpawns(brains.value));

async function load() {
  loading.value = !data.value;
  try { data.value = await api<BrainsData>("v1/panel/brains"); err.value = ""; } catch (e) { err.value = (e as Error).message; } finally { loading.value = false; }
}
onMounted(load);

function pick(name: string | null) {
  route.value = { page: "brains", query: name ? { brain: name } : {} };
  history.replaceState(null, "", toHash(route.value));
}
const det = ref<HTMLElement | null>(null), unfolded = ref<number | null>(null);
watch(() => shown.value?.name, () => { unfolded.value = null; void nextTick(() => det.value?.scrollTo({ top: 0 })); });

const plural = (n: number, w: string) => `${w}${n === 1 ? "" : "s"}`;
const adding = ref(false);
async function added(name: string) {
  adding.value = false; await load(); pick(name);
  await nextTick(); document.querySelector(".bp .sx-r.cur")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
</script>

<template>
  <div class="sx bp">
    <div class="sx-top">
      <h1>Brains</h1>
      <span v-if="brains.length" class="sum"><b>{{ brains.length }}</b> {{ plural(brains.length, "brain") }} · <b>{{ total }}</b> {{ plural(total, "spawn") }}</span>
      <div v-if="brains.length" class="acts"><button type="button" class="sx-b pri" aria-haspopup="dialog" @click="adding = true"><Icon name="plus" :size="14" />Add from Catalog…</button></div>
    </div>

    <div v-if="err" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">Could not load the brains: {{ err }}</span><button type="button" class="sx-b" @click="load">Retry</button></div>
    <div v-if="data?.error" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">{{ data.error }}</span></div>

    <p v-if="loading" class="sx-card msg" role="status">Loading brains…</p>
    <p v-else-if="!brains.length && !err" class="sx-card msg">
      <b>Brains are off.</b>
      <span>No brain files in <code>{{ data ? homePath(data.dir) : "the brains folder" }}</code>.</span>
      <span>Add <code>&lt;name&gt;.md</code> files and an <code>index.json</code> with a <code>roles</code> map; spawns then start from them.</span>
    </p>

    <div v-else-if="brains.length" class="sx-split">
      <div v-more class="sx-card sx-fill" role="listbox" aria-label="Brains" @keydown="listKeys">
        <button v-for="b in brains" :key="b.name" type="button" role="option" class="sx-r pg-r tab" :class="{ cur: shown?.name === b.name, sel: sel?.name === b.name }" :aria-selected="shown?.name === b.name" :tabindex="shown?.name === b.name ? 0 : -1" @click="pick(b.name)">
          <span class="tx">
            <span class="k"><span class="nm">{{ b.name }}</span><span class="chip">{{ version(b) }}</span><span v-if="data?.default === b.name" class="stc info">Default</span></span>
            <span v-if="b.error" class="s bad" :title="b.error"><Icon name="triangle-alert" :size="12" /> {{ b.error }}</span>
            <span v-else class="s" :title="b.description">{{ b.description || "No description." }}</span>
          </span>
          <span class="sx-v" :title="b.graded ? `average of ${b.graded} graded ${plural(b.graded, 'job')}, 1 to 5` : 'no graded job yet'">
            <template v-if="b.grade_avg != null">
              <span class="barw"><span class="pg-bar" :class="b.grade_avg < 4 ? 'warn' : 'ok'"><b :style="{ transform: `scaleX(${Math.min(1, b.grade_avg / 5)})` }" /></span></span>
              <span class="pg-m gr">{{ grade(b) }}</span>
            </template>
            <span v-else class="pg-m d ng">Not graded yet</span>
            <span class="pg-m d sp">{{ b.uses }} {{ plural(b.uses, "spawn") }}</span>
          </span>
        </button>
      </div>

      <section v-if="shown" ref="det" class="sx-det" :class="{ open: !!sel }" :aria-label="'Brain ' + shown.name" @keydown.esc="pick(null)">
        <button type="button" class="sx-b ico close" aria-label="Close" @click="pick(null)"><Icon name="x" :size="14" /></button>
        <div class="hd">
          <span class="tile" aria-hidden="true"><Icon name="cpu" :size="16" /></span>
          <span class="who"><h3>{{ shown.name }}</h3><span class="path">{{ homePath(data!.dir) }}/{{ shown.name }}.md</span></span>
          <span class="chip">{{ version(shown) }}</span>
        </div>
        <p v-if="shown.error" class="tx bad">{{ shown.error }}</p>
        <p v-else class="tx">{{ shown.description || "No description." }}</p>
        <div class="pg-stats">
          <span :title="gradeNote(shown)"><b>{{ grade(shown) }}</b>{{ shown.grade_avg != null ? `of 5 · ${shown.graded} graded` : "not graded yet" }}</span>
          <span><b>{{ shown.uses }}</b>{{ plural(shown.uses, "spawn") }}</span>
          <span><b>{{ shown.lines }}</b>{{ plural(shown.lines, "line") }}</span>
        </div>
        <span class="lbl">Roles</span>
        <div v-if="shown.roles.length" class="chips"><span v-for="r in shown.roles" :key="r" class="chip">{{ r }}</span></div>
        <p v-else class="none">No role maps here<template v-if="data?.default === shown.name">; picked when nothing else matches</template>.</p>
        <span class="lbl">Reads before work <span v-if="shown.reads.length" class="n">{{ shown.reads.length }}</span></span>
        <div v-if="shown.reads.length" class="chips"><span v-for="r in shown.reads" :key="r" class="chip" :title="r">{{ baseName(r) }}</span></div>
        <p v-else class="none">No files to read first.</p>
        <span class="lbl">Skills <span v-if="shown.skills.length" class="n">{{ shown.skills.length }}</span></span>
        <div v-if="shown.skills.length" class="chips"><span v-for="s in shown.skills" :key="s" class="chip">{{ s }}</span></div>
        <p v-else class="none">No skills listed.</p>
        <span class="lbl">Changes <span v-if="shown.changelog.length" class="n">{{ shown.changelog.length }}</span></span>
        <div v-if="shown.changelog.length" class="pg-log">
          <div v-for="(c, i) in changes(shown)" :key="i" :class="{ full: unfolded === i }">
            <span class="chip">{{ c.v != null ? "v" + c.v : "v?" }}</span>
            <button type="button" class="chg" :aria-expanded="unfolded === i" :title="[changeHead(c), c.change].filter(Boolean).join(': ')" @click="unfolded = unfolded === i ? null : i">
              <span class="what">{{ sentence(c.change) }}</span>
              <small v-if="unfolded === i">{{ [c.date, c.source].filter(Boolean).join(" · ") || "undated" }}</small>
            </button>
            <time class="pg-m d" :datetime="c.date ?? undefined">{{ shortDate(c.date) }}</time>
          </div>
        </div>
        <p v-else class="none">No changelog entries.</p>
      </section>
    </div>

    <p v-if="brains.length" class="sx-foot">
      <span>Every spawn starts from one brain: the one named with <code>--brain</code>, else the role's brain from <code>index.json</code>, else the role's last word, else <b>{{ data?.default ?? "the default" }}</b>. Files live in <code>{{ homePath(data!.dir) }}</code>.</span>
    </p>
    <BrainImport :open="adding" :taken="brains.map((b) => b.name)" @close="adding = false" @added="added" />
  </div>
</template>

<style scoped>
/* the lower fade shows only while the list has more below */
.bp{position:relative}
.sum{min-width:0;font:var(--an-font-sx-k);font-weight:400;color:var(--an-muted)}
.sum b{font-family:var(--an-mono);font-weight:600;color:var(--an-ink);font-variant-numeric:tabular-nums}
code{font:var(--an-font-sx-mono);color:var(--an-ink)}
.msg{display:grid;justify-items:center;gap:6px;margin:0;padding:40px 16px;text-align:center;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.msg b{font:var(--an-font-sx-kb);color:var(--an-ink)}
.sx-split{grid-template-columns:minmax(0,1fr) 400px}
.sx-r.pg-r{width:100%;font-family:var(--an-sans)}
.sx-r.pg-r:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
.nm{min-width:0;overflow:hidden;text-overflow:ellipsis}
.bad{color:var(--an-bad)}.sx-r .s.bad{color:var(--an-bad)}.s :deep(svg){vertical-align:-1px}
.barw{display:flex;width:110px}
.gr{width:28px;font-weight:700}
.ng{width:150px}
.sp{width:72px}
.hd{display:flex;align-items:center;gap:12px;min-width:0}
.tile{display:grid;place-items:center;flex:none;width:36px;height:36px;border-radius:50%;color:hsl(212 90% var(--an-sx-icon-l));background:hsl(212 var(--an-hue-s) 55% / .15)}
.who{display:flex;flex-direction:column;flex:1;min-width:0}
.path{font:var(--an-font-sx-mono);color:var(--an-sx-soft);overflow-wrap:anywhere}
.tx{margin:0;font:var(--an-font-reading);line-height:1.5;overflow-wrap:anywhere}
.n{margin-left:4px;font-weight:400}
.chips{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
.sx .chips .chip{display:block;white-space:normal;overflow-wrap:anywhere}
.none{margin:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.sx .pg-log>div{align-items:flex-start}
.chg{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0;min-height:24px;justify-content:center;padding:0;border:0;border-radius:var(--an-radius-small);background:none;text-align:left;color:var(--an-ink);font:var(--an-font-sx-v);cursor:pointer}
.what{max-width:100%;overflow-wrap:anywhere}
.chg small{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.close{display:none}
.sx-foot{margin:0}.sx-foot b{color:var(--an-ink)}.sx-foot code{overflow-wrap:anywhere}
button:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
@media (max-width:1279px){.sx-split{grid-template-columns:minmax(0,1fr) 340px}.barw,.ng{display:none}}
@media (max-width:760px){
  .sx .sx-top{display:flex;flex-wrap:wrap}
  .sx-top .acts{width:100%;margin:0}.sx-top .acts .sx-b{flex:1}
  .sx-split{grid-template-columns:minmax(0,1fr)}
  .sx-r.pg-r{flex-wrap:wrap;gap:4px 12px;padding:10px 14px}
  .pg-r>.tx{flex:1 0 100%}.pg-r .k{flex-wrap:wrap}.pg-r .s{white-space:normal}
  .pg-r .sx-v{margin:0;width:100%;justify-content:flex-start}.sp,.gr{width:auto}
  /* phone: no pane beside the list, so only a tapped row is marked */
  .sx-r.cur:not(.sel){background:none}
  /* a non-modal half sheet, only after a tap; the list stays usable behind it */
  .sx-split>.sx-det{position:fixed;left:0;right:0;bottom:calc(56px + env(safe-area-inset-bottom));z-index:40;height:62dvh;max-height:none;overflow:auto;border-radius:20px 20px 0 0;box-shadow:inset 0 0 0 1px var(--an-sx-edge-2),var(--an-shadow-pop);transform:translateY(calc(100% + 80px));visibility:hidden;transition:transform var(--an-dur-fold) var(--an-ease-fold),visibility 0s var(--an-dur-fold)}
  .sx-split>.sx-det.open{transform:none;visibility:visible;transition:transform var(--an-dur-fold) var(--an-ease-fold)}
  .close{display:inline-flex;align-self:flex-end;margin-bottom:-4px}
  .sx-b.close{width:44px}
  .chg{min-height:44px}
  .sx:has(.sx-det.open) .sx-fill{padding-bottom:62dvh}
}
@media (prefers-reduced-motion:reduce){.sx-split>.sx-det,.sx-split>.sx-det.open{transition:none}}
</style>
