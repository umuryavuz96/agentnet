<script setup lang="ts">
// A menu in a popover: up/down move over enabled items, Return or a click runs one and closes the menu. Rows 28 high,
// 13 text; a tick column when any item is checkable; danger items in red.
import { computed, nextTick, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import Popover from "./Popover.vue";
import { stepItem, type MenuItem } from "./menu";
const p = defineProps<{ open: boolean; items: MenuItem[]; anchor?: HTMLElement | null; at?: { x: number; y: number } | null; place?: "below" | "right"; label?: string }>();
const emit = defineEmits<{ close: [] }>();
const cur = ref(-1);
const ticks = computed(() => p.items.some((i) => i.checked !== undefined));
const list = ref<HTMLElement | null>(null);
watch(() => p.open, (o) => { if (o) { cur.value = stepItem(p.items, -1, 1); void nextTick(focusCur); } });
function focusCur() { list.value?.querySelectorAll<HTMLElement>("[role^=menuitem]")[cur.value]?.focus(); }
function key(e: KeyboardEvent) {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); cur.value = stepItem(p.items, cur.value, e.key === "ArrowDown" ? 1 : -1); focusCur(); }
}
function run(i: MenuItem) { if (i.disabled) return; emit("close"); i.run(); }
</script>

<template>
  <Popover :open="open" :anchor="anchor" :at="at" :place="place" :label="label" @close="emit('close')">
    <div ref="list" class="an-menu" role="menu" :aria-label="label" @keydown="key">
      <template v-for="(i, k) in items" :key="i.label">
        <hr v-if="i.sep" />
        <button type="button" :role="i.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'" :aria-checked="i.checked" :disabled="i.disabled" :class="{ danger: i.danger, on: k === cur }" tabindex="-1" @click="run(i)" @mouseenter="cur = k">
          <span v-if="ticks" class="tick"><Icon v-if="i.checked" name="check" :size="13" /></span>
          <Icon v-if="i.icon" :name="i.icon" :size="14" />
          <span class="l">{{ i.label }}</span>
          <kbd v-if="i.keys">{{ i.keys }}</kbd>
        </button>
      </template>
    </div>
  </Popover>
</template>

<style scoped>
.an-menu{display:flex;flex-direction:column;gap:1px}
button{display:flex;align-items:center;gap:8px;min-height:28px;padding:0 10px;border:0;border-radius:var(--an-r-in,7px);background:none;color:var(--an-ink);font:var(--an-font-small);text-align:left;cursor:pointer;outline:none}
button.on:not(:disabled){background:var(--an-sel);color:var(--an-on-accent)}
button.danger{color:var(--an-bad)}
button.danger.on{background:var(--an-bad);color:var(--an-on-accent)}
button:disabled{opacity:.45;cursor:default}
.tick{width:14px;display:inline-flex}
.l{flex:1;white-space:nowrap}
kbd{font:var(--an-font-meta);opacity:.7}
hr{width:calc(100% - 20px);margin:4px 10px;border:0;border-top:1px solid var(--an-ink-12)}
</style>
