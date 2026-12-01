<script setup lang="ts">
// A hook said no (design ".hk-blk"): its name, when it ran, its own reason, and where to look.
import { computed } from "vue";
import type { HookBlock } from "../../chatFeed";
import Icon from "../../ui/Icon.vue";
import { pageHash } from "../router";
import HookBolt from "./HookBolt.vue";
import { blockTitle, hookWhen } from "./hooks";

const props = defineProps<{ block: HookBlock }>();
const usage = computed(() => /usage/i.test(props.block.name));
</script>

<template>
  <section class="blk" :aria-label="blockTitle(block)">
    <header>
      <span class="bt"><HookBolt :size="14" /></span>
      <div><b>{{ blockTitle(block) }}</b><span>A hook, {{ hookWhen(block.event, block.tool) }}</span></div>
    </header>
    <blockquote v-if="block.reason">{{ block.reason }}</blockquote>
    <nav>
      <a v-if="usage" :href="pageHash('usage')"><Icon name="zap" :size="12" />Usage</a>
      <a :href="pageHash('hooks')"><Icon name="zap" :size="12" />{{ block.name }}</a>
    </nav>
  </section>
</template>

<style scoped>
.blk{display:flex;flex-direction:column;gap:10px;min-width:0;max-width:640px;margin:10px 0;padding:12px 14px;border-radius:var(--an-radius-card);background:color-mix(in srgb,var(--an-bad) 9%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-bad) 35%,transparent)}
header{display:flex;align-items:center;gap:10px;min-width:0}
header div{display:flex;flex-direction:column;gap:2px;min-width:0}
header b{font:var(--an-font-chat-title);overflow-wrap:anywhere}
header span:not(.bt){font:var(--an-font-small);color:var(--an-muted)}
.bt{display:grid;flex:none;place-items:center;width:28px;height:28px;border-radius:50%;color:var(--an-bad);background:color-mix(in srgb,var(--an-bad) 18%,transparent)}
blockquote{max-height:200px;overflow:auto;margin:0;padding:2px 0 2px 12px;border-left:2px solid color-mix(in srgb,var(--an-bad) 55%,transparent);font:var(--an-font-reading);white-space:pre-wrap;overflow-wrap:anywhere}
nav{display:flex;flex-wrap:wrap;gap:6px}
nav a{display:inline-flex;align-items:center;gap:6px;max-width:100%;height:28px;padding:0 10px;overflow:hidden;border-radius:999px;box-shadow:inset 0 0 0 1px var(--an-ink-14);font:var(--an-font-button);color:var(--an-ink);text-decoration:none;white-space:nowrap}
nav a:hover{background:var(--an-ink-6)}
</style>
