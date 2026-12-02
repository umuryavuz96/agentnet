<script setup lang="ts">
// The composer's settings (agentnet-mac Sources/Chat/Composer/ComposerSettings): the key that
// sends, what happens while the agent works, and how the feed reads. Kept in chatPrefs.
import { computed } from "vue";
import Seg from "../ui/Seg.vue";
import Switch from "../ui/Switch.vue";
import { prefs } from "../../chatPrefs";

const props = defineProps<{ agent: string; isRoot: boolean }>();
const KEYS = [["enter", "Enter"], ["mod", "⌘ Enter"]] as const;
const BUSY = [["queue", "Queue"], ["interrupt", "Interrupt"]] as const;
const SIZES = [["s", "Small"], ["m", "Medium"], ["l", "Large"]] as const;
const whileLabel = computed(() => `While ${props.agent} works`);
</script>

<template>
  <div class="set">
    <div class="r"><span>Send with</span><Seg v-model="prefs.sendKey" :items="KEYS" label="Send with" /></div>
    <div v-if="!isRoot" class="r"><span>{{ whileLabel }}</span><Seg v-model="prefs.busy" :items="BUSY" :label="whileLabel" /></div>
    <div class="r"><span>Tool calls start expanded</span><Switch v-model="prefs.toolsOpen" label="Tool calls start expanded" /></div>
    <div class="r"><span>Text size</span><Seg v-model="prefs.size" :items="SIZES" label="Text size" /></div>
  </div>
</template>

<style scoped>
.set{display:flex;flex-direction:column;gap:10px;padding:6px;font:var(--an-font-unit)}
.r{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:30px}
.r > span{min-width:0;color:var(--an-ink)}
</style>
