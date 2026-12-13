<script setup lang="ts">
// One line of chips. The chips that do not fit become one "+N" chip; the tooltip names them all. A hidden copy of every
// chip gives the widths and makes the line as wide as all chips, so the line shrinks only to the room its row gives it.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import { chipsThatFit } from "./chipLine";

export interface LineChip { key: string; text: string; title?: string; tools?: boolean; browser?: boolean }
const props = defineProps<{ items: LineChip[] }>();

const box = ref<HTMLElement | null>(null), line = ref<HTMLElement | null>(null), probe = ref<HTMLElement | null>(null), plus = ref<HTMLElement | null>(null);
const fit = ref(props.items.length);
function measure() {
  if (!box.value || !line.value || !probe.value || !plus.value) return;
  const widths = [...probe.value.children].map((c) => c.getBoundingClientRect().width);
  const gap = parseFloat(getComputedStyle(line.value).columnGap) || 0;
  fit.value = chipsThatFit(widths, box.value.clientWidth, gap, plus.value.getBoundingClientRect().width);
}
let ro: ResizeObserver | null = null;
onMounted(() => { measure(); ro = new ResizeObserver(measure); if (box.value) ro.observe(box.value); });
onBeforeUnmount(() => ro?.disconnect());
watch(() => props.items.map((c) => c.text).join("\n"), () => { fit.value = props.items.length; void nextTick(measure); });

const shown = computed(() => props.items.slice(0, fit.value));
const rest = computed(() => props.items.slice(fit.value));
const names = computed(() => props.items.map((c) => c.text).join(", "));
</script>

<template>
  <span ref="box" class="cl" :title="rest.length ? names : undefined">
    <span ref="line" class="ln">
      <span v-for="c in shown" :key="c.key" class="chip" :title="c.title">{{ c.text }}<Icon v-if="c.tools" name="wrench" :size="11" /><Icon v-if="c.browser" name="globe" :size="11" /></span>
      <span v-if="rest.length" class="chip more" :aria-label="`and ${rest.length} more: ${rest.map((c) => c.text).join(', ')}`">+{{ rest.length }}</span>
    </span>
    <span ref="probe" class="probe" aria-hidden="true">
      <span v-for="c in items" :key="c.key" class="chip">{{ c.text }}<Icon v-if="c.tools" name="wrench" :size="11" /><Icon v-if="c.browser" name="globe" :size="11" /></span>
    </span>
    <span ref="plus" class="chip more pm" aria-hidden="true">+{{ items.length }}</span>
  </span>
</template>

<style scoped>
.cl{position:relative;display:flex;flex-direction:column;flex:0 1 auto;min-width:0;overflow:hidden}
.ln,.probe{display:flex;flex-wrap:nowrap;align-items:center;gap:6px}
.probe{height:0;overflow:hidden;visibility:hidden}
.chip{display:inline-flex;align-items:center;gap:5px;flex:none}
.pm{position:absolute;top:0;left:0;visibility:hidden}
.more{font-variant-numeric:tabular-nums}
</style>
