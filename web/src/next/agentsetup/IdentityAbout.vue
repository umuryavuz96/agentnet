<script setup lang="ts">
// What the Overview of an identity shows about its file: where it is kept, its grade and starts, the roles that pick it,
// the files it reads first and its changes. An identity of one location can be removed from there.
import { ref } from "vue";
import AnButton from "../ui/AnButton.vue";
import { baseName, changeHead, changes, grade, gradeNote, sentence, shortDate, SOURCE_LABEL, version, type BrainRow } from "../pagekit/brains";
import { plural } from "../pagekit/standing";

defineProps<{ brain: BrainRow; where: string; location: string | null; isDefault: boolean; err?: string }>();
const emit = defineEmits<{ remove: [] }>();
const unfolded = ref<number | null>(null);
</script>

<template>
  <section class="as-card" aria-label="About the identity">
    <h3 class="as-h">{{ brain.name }} <span class="as-tag">{{ version(brain) }}</span><span class="as-tag" :class="{ own: brain.source === 'location' }">{{ SOURCE_LABEL[brain.source] }}</span><span v-if="isDefault" class="as-tag own">Default</span>
      <span class="grow" /><AnButton v-if="location" small icon="trash" @click="emit('remove')">Remove from this location</AnButton></h3>
    <p class="as-sub">{{ where }}<template v-if="location">. Only agents in that folder use it</template><template v-if="brain.shadows.length">. It hides the {{ brain.shadows.map((x) => SOURCE_LABEL[x]).join(" and ") }} identity of the same name</template>.</p>
    <p v-if="err || brain.error" class="as-bad" role="alert">{{ err || brain.error }}</p>
    <div class="pg-stats">
      <span :title="gradeNote(brain)"><b>{{ grade(brain) }}</b>{{ brain.grade_avg != null ? `of 5 · ${brain.graded} graded` : "not graded yet" }}</span>
      <span><b>{{ brain.uses }}</b>{{ plural(brain.uses, "start") }}</span>
      <span><b>{{ brain.lines }}</b>{{ plural(brain.lines, "line") }}</span>
    </div>
    <div class="as-grid">
      <div class="as-field">
        <span class="as-lbl">Roles that pick it</span>
        <div v-if="brain.roles.length" class="tags"><span v-for="r in brain.roles" :key="r" class="as-tag">{{ r }}</span></div>
        <p v-else class="as-none">No role<template v-if="isDefault">; picked when nothing else matches</template>.</p>
      </div>
      <div class="as-field">
        <span class="as-lbl">Reads before work</span>
        <div v-if="brain.reads.length" class="tags"><span v-for="r in brain.reads" :key="r" class="as-tag" :title="r">{{ baseName(r) }}</span></div>
        <p v-else class="as-none">No file to read first.</p>
      </div>
    </div>
    <span class="as-lbl">Changes</span>
    <div v-if="brain.changelog.length" class="pg-log">
      <div v-for="(c, i) in changes(brain).slice(0, 6)" :key="i">
        <span class="as-tag">{{ c.v != null ? "v" + c.v : "v?" }}</span>
        <button type="button" class="chg" :aria-expanded="unfolded === i" :title="[changeHead(c), c.change].filter(Boolean).join(': ')" @click="unfolded = unfolded === i ? null : i">
          <span class="what" :class="{ full: unfolded === i }">{{ sentence(c.change) }}</span>
        </button>
        <time class="as-sub" :datetime="c.date ?? undefined">{{ shortDate(c.date) }}</time>
      </div>
    </div>
    <p v-else class="as-none">No change written down.</p>
  </section>
</template>

<style scoped>
.as-h .grow{flex:1}
.tags{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
.pg-stats span{border-radius:var(--an-r-in)}
.chg{flex:1;min-width:0;min-height:24px;padding:0;border:0;background:none;text-align:left;color:var(--an-ink);font:var(--an-font-sx-v);cursor:pointer}
.what{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.what.full{white-space:normal;overflow-wrap:anywhere}
.chg:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
</style>
