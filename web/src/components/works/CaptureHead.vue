<script setup lang="ts">
// The list head of a frame with no app screen (the owner's Flow board, skd-sum): the element count, why nothing is compared
// and the ask for the app screen. With no attached agent the button is off and a line says why.
import Icon from "../../ui/Icon.vue";
import { CAPTURE_WORDS } from "../../works/pictures";

defineProps<{ count: number; agent: string | null; busy: boolean }>();
const emit = defineEmits<{ capture: [] }>();
</script>

<template>
  <div class="cap">
    <p class="cap-n"><b>{{ count }}</b><span>{{ count === 1 ? "element" : "elements" }}</span></p>
    <span class="cap-nc">{{ CAPTURE_WORDS.none }}</span>
    <button type="button" class="sk-bn cap-go" :disabled="!agent || busy" @click="emit('capture')"><Icon name="scan-line" :size="13" />{{ CAPTURE_WORDS.button }}</button>
    <span v-if="!agent" class="cap-nc">{{ CAPTURE_WORDS.nobody }}</span>
  </div>
</template>

<style scoped>
/* values of the board's skd-sum, skd-pct, skf-nc and sx-b */
.cap{display:flex;flex-direction:column;gap:8px;min-width:0}
.cap-n{display:flex;flex-wrap:wrap;align-items:baseline;column-gap:10px;min-height:30px;margin:0}
.cap-n b{font:700 26px/30px var(--body);letter-spacing:-.4px;font-variant-numeric:tabular-nums;color:var(--ink)}
.cap-n span,.cap-nc{font:400 12.5px/18px var(--body);color:var(--muted)}
.cap .cap-go{align-self:flex-start;gap:6px;height:28px;padding:0 12px;font-size:12.5px}
</style>
