<script setup lang="ts">
import { computed } from "vue";
import { copySummary, moveGroups, undoNotice } from "./setupMoveGroups";
import Sheet from "../next/pagekit/Sheet.vue";
import AnButton from "../next/ui/AnButton.vue";
import { applyMove, moveBusy, moveError, moveKept, moveBackup, moveOpen, movePreview, moveSelected, undoMove } from "./setupMove";
const notice = computed(() => undoNotice(moveKept.value, moveBackup.value));
const grouped = computed(() => moveGroups(movePreview.value?.items ?? []));
</script>
<template>
  <Sheet :open="moveOpen" :width="620" :height="680" fit label="Bring your setup" @close="moveOpen = false">
    <h2>Bring your setup</h2>
    <p v-if="movePreview && !movePreview.undo">{{ movePreview.intro }}. Choose what to copy. You can undo the copy.</p>
    <p v-else-if="movePreview?.undo" role="status">{{ copySummary(movePreview.counts ?? {}) }}</p>
    <div v-if="moveKept.length" class="kept" role="status">
      <p>{{ notice.text }}</p><ul><li v-for="file in notice.files" :key="file">{{ file }}</li></ul>
      <p v-if="notice.backup">Saved backups: {{ notice.backup }} in the agentnet data folder.</p>
    </div>
    <p v-if="moveError" class="error" role="alert">{{ moveError }}</p>
    <div v-if="movePreview && !movePreview.undo" class="items">
      <p v-if="!movePreview.items.length">There is nothing to bring.</p>
      <section v-for="group in grouped.groups" :key="group.kind" class="group">
        <h3>{{ group.label }} <span>{{ group.items.length }}</span></h3>
        <label v-for="item in group.items" :key="item.id" class="item">
          <input v-model="moveSelected" type="checkbox" :value="item.id" :disabled="moveBusy">
          <span><b>{{ item.name }}</b><small v-if="item.keys?.length">Keys: {{ item.keys.join(', ') }}</small></span>
        </label>
      </section>
      <details v-if="grouped.unavailable.length" class="unavailable">
        <summary>Cannot copy {{ grouped.unavailable.length }}</summary>
        <div v-for="item in grouped.unavailable" :key="item.id" class="item"><span><b>{{ item.name }}</b><small>{{ item.kind === "server" ? "tool" : item.kind }} · {{ item.why }}</small></span></div>
      </details>
    </div>
    <p v-else-if="!movePreview && !moveError">Reading your setup…</p>
    <div v-else class="space" />
    <div class="actions">
      <span class="space" />
      <AnButton @click="moveOpen = false">Close</AnButton>
      <AnButton v-if="movePreview?.undo" :disabled="moveBusy" @click="undoMove">Undo copy</AnButton>
      <AnButton v-else kind="primary" :disabled="moveBusy || !moveSelected.length" @click="applyMove">Copy selected</AnButton>
    </div>
  </Sheet>
</template>
<style scoped>
h2,p{margin:0} p,small{color:var(--an-muted)} .items{flex:1 1 auto;min-height:0;max-height:440px;overflow:auto;display:flex;flex-direction:column;gap:6px}.group{display:flex;flex-direction:column;gap:6px}.group h3{margin:8px 0 2px;font:var(--an-font-small);font-weight:650}.group h3 span{color:var(--an-muted)}.unavailable summary{cursor:pointer;padding:12px 0;font-weight:650}.unavailable .item{margin-bottom:6px}.item{display:flex;gap:12px;padding:10px;border:1px solid var(--an-line);border-radius:10px}.item span{display:flex;flex-direction:column;min-width:0}.item small{overflow-wrap:anywhere}.actions{display:flex;gap:8px}.space{flex:1}.kept{flex:none;max-height:160px;overflow:auto;color:var(--an-ink);font:var(--an-font-small)}.kept ul{margin:4px 0;padding-left:20px;overflow-wrap:anywhere}.error{color:var(--an-pend)}
</style>
