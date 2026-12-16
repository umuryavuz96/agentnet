<script setup lang="ts">
// A menu in a popover: up/down move over enabled items, Return or a click runs one and closes the menu. Rows 28 high,
// 13 text; a tick column when any item is checkable; danger items in red.
import { computed, nextTick, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import Logo from "../chat/Logos/Logo.vue";
import VendorMark from "../../components/VendorMark.vue";
import Popover from "./Popover.vue";
import { stepItem, type MenuItem } from "./menu";
const p = defineProps<{ open: boolean; items: MenuItem[]; anchor?: HTMLElement | null; at?: { x: number; y: number } | null; place?: "below" | "right"; label?: string; /** a fixed width in px */ width?: number; /** a least width in px; the menu grows to its widest row */ minWidth?: number; /** the page-10 look: 36 px rows, a quiet fill for the row under the cursor, groups and a hint column */ soft?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const cur = ref(-1);
const ticks = computed(() => p.items.some((i) => i.checked !== undefined));
const list = ref<HTMLElement | null>(null);
// a menu opened by the keyboard starts on its first row; one opened by the mouse starts on none (the first row must not grey out
// under a click) and keeps focus on the list, so the arrows still work
watch(() => p.open, (o) => { if (o) { const kb = !!(document.activeElement as HTMLElement | null)?.matches?.(":focus-visible"); cur.value = kb ? stepItem(p.items, -1, 1) : -1; void nextTick(focusCur); } });
function focusCur() { if (cur.value < 0) { list.value?.focus(); return; } list.value?.querySelectorAll<HTMLElement>("[role^=menuitem]")[cur.value]?.focus(); }
function key(e: KeyboardEvent) {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); cur.value = stepItem(p.items, cur.value, e.key === "ArrowDown" ? 1 : -1); focusCur(); }
}
function run(i: MenuItem) { if (i.disabled) return; emit("close"); i.run(); }
</script>

<template>
  <Popover :open="open" :anchor="anchor" :at="at" :place="place" :width="width" :min-width="minWidth" :label="label" :look="soft ? 'soft' : undefined" @close="emit('close')">
    <div ref="list" class="an-menu" :class="{ soft }" role="menu" :aria-label="label" tabindex="-1" @keydown="key">
      <template v-for="(i, k) in items" :key="i.label">
        <hr v-if="i.sep" />
        <span v-if="i.group" class="grp" role="presentation">{{ i.group }}</span>
        <button type="button" :role="i.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'" :aria-checked="i.checked" :disabled="i.disabled" :class="{ danger: i.danger, on: k === cur, now: i.current }" tabindex="-1" @click="run(i)" @mouseenter="cur = k">
          <span v-if="ticks" class="tick"><Icon v-if="i.checked" name="check" :size="13" /></span>
          <VendorMark v-if="i.mark" :mark="i.mark" :size="14" />
          <Logo v-else-if="i.tool" :server="i.tool" :size="14" />
          <Icon v-else-if="i.icon" :name="i.icon" :size="14" />
          <span class="l">{{ i.label }}</span>
          <span v-if="i.hint" class="hint">{{ i.hint }}</span>
          <kbd v-if="i.keys">{{ i.keys }}</kbd>
        </button>
      </template>
    </div>
  </Popover>
</template>

<style scoped>
.an-menu{display:flex;flex-direction:column;gap:1px;outline:none}
button{display:flex;align-items:center;gap:8px;min-height:28px;padding:0 10px;border:0;border-radius:var(--an-r-in,7px);background:none;color:var(--an-ink);font:var(--an-font-small);text-align:left;cursor:pointer;outline:none}
button.on:not(:disabled){background:var(--an-sel);color:var(--an-on-accent)}
button.danger{color:var(--an-bad)}
button.danger.on{background:var(--an-bad);color:var(--an-on-accent)}
button:disabled{opacity:.45;cursor:default}
.tick{flex:none;width:14px;display:inline-flex}
/* the page-10 switcher (SidekickStates "Title tapped"): 36 px rows at radius 10, 13.5 px, the cursor row and the current one a
   quiet 11 % ink, a group label 12/600, a hint column */
.soft button{gap:10px;min-height:36px;padding:0 10px;border-radius:10px;font:var(--an-font-menu)}
.soft button.on:not(:disabled){background:color-mix(in srgb,var(--an-ink) 11%,transparent);color:var(--an-ink)}
.soft button.now{background:color-mix(in srgb,var(--an-ink) 11%,transparent)}
.soft .grp{padding:10px 10px 4px;font:var(--an-font-nav-head)}
.soft .hint{font:var(--an-font-note)}
.grp{padding:8px 10px 2px;font:var(--an-font-card-title);color:var(--an-muted)}
.hint{flex:none;margin-left:auto;padding-left:12px;font:var(--an-font-note);color:var(--an-muted);white-space:nowrap}
.l{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
button.on:not(:disabled) .hint{color:inherit}
kbd{font:var(--an-font-meta);opacity:.7}
hr{width:calc(100% - 20px);margin:4px 10px;border:0;border-top:1px solid var(--an-ink-12)}
</style>
<style>
/* the box of the page-10 switcher: radius 16, the lifted tile fill, a deep shadow */
.an-pop.soft{border-radius:16px;background:var(--tile-hi);box-shadow:var(--an-shadow-sheet)}
</style>
