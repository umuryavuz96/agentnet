<script setup lang="ts">
// What the panel's footer holds while a form is open or a delete is asked: the same place and look as "Stop agent".
import { computed, nextTick, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import type { Schedules } from "./useSchedules";
const p = defineProps<{ s: Schedules }>();
const no = ref<HTMLElement>();
const asked = computed(() => p.s.jobs.find((j) => j.id === p.s.ask));
// the question takes the focus, on the answer that changes nothing
watch(asked, (j, was) => { if (j && j.id !== was?.id) nextTick(() => no.value?.focus()); }, { immediate: true });
</script>

<template>
  <div v-if="asked" class="sb" role="alertdialog" :aria-label="`Delete ${asked.name}?`" @keydown.esc.stop="s.ask = 0">
    <p><b>Delete “{{ asked.name }}”?</b> Its run history goes too. You cannot undo this.</p>
    <p v-if="s.askFail" class="fl" role="alert"><Icon name="circle-alert" :size="16" /><span>{{ s.askFail }}</span></p>
    <div class="row"><button type="button" class="btn sm solid-danger" :disabled="s.busy === 'delete'" @click="s.remove()"><Icon name="trash" :size="15" /> Delete schedule</button><button ref="no" type="button" class="btn sm ghost" @click="s.ask = 0">Cancel</button></div>
  </div>
  <div v-else-if="s.form" class="sb">
    <p v-if="s.form.fail" class="fl" role="alert"><Icon name="circle-alert" :size="16" /><span>{{ s.form.fail }}</span></p>
    <div class="row">
      <button type="submit" :form="`sf-${s.name}`" class="btn sm pri" :disabled="s.form.saving"><Icon v-if="s.form.saving" name="loader" :size="15" class="spin" />{{ s.form.saving ? "Saving…" : s.form.fail ? "Try again" : s.form.id ? "Save changes" : "Add schedule" }}</button>
      <button type="button" class="btn sm ghost" :disabled="s.form.saving" @click="s.cancel()">Cancel</button>
    </div>
  </div>
</template>

<style scoped>
.sb{display:grid;gap:10px}p{margin:0;font-size:14px;line-height:1.45}
.fl{display:flex;gap:8px;font-size:13px}.fl .icon{flex:none;margin-top:1px;color:var(--bad)}
.row{display:flex;align-items:center;gap:8px}
.btn:focus-visible{outline:2px solid var(--on);outline-offset:1px}
.spin{animation:r 1.1s linear infinite}@keyframes r{to{transform:rotate(1turn)}}
@media (prefers-reduced-motion:reduce){.spin{animation:none}}
</style>
