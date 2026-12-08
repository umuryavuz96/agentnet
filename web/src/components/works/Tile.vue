<script setup lang="ts">
// One Sidekick tile (tile.css; design page 10 "how it works"): the label small and quiet inside it, a count, one colour wash.
// A tile that folds: its label is a button; shut it shows a short summary at the right and the chevron turned. The owner's
// open or shut is kept per tile key for the session, so a re-render never folds what he opened.
import { computed, reactive } from "vue";
import Icon from "../../ui/Icon.vue";
import { shortenAt } from "../../cardParts";

const props = defineProps<{ label: string; count?: number | null; tone?: "green" | "amber" | "red" | null; half?: boolean; dim?: boolean;
  /** the tile folds, and how it starts (absent: it does not fold) */ fold?: "shut" | "open"; /** the line beside a shut label */ sum?: string; /** keeps the owner's open/shut */ id?: string }>();
const key = computed(() => props.id ?? props.label);
const shut = computed(() => !!props.fold && (open[key.value] === undefined ? props.fold === "shut" : !open[key.value]));
const toggle = () => { open[key.value] = shut.value; };
</script>
<script lang="ts">
const open = reactive<Record<string, boolean>>({});
/** about two lines of a shut label at the panel's narrow width */
const SUM_MAX = 110;
</script>

<template>
  <section :class="['sk-t', { half, dim, tint: !!tone, shut }]" :data-tone="tone || undefined" :aria-label="label">
    <button v-if="fold" type="button" class="sk-l" :aria-expanded="!shut" @click="toggle">
      {{ label }}<span v-if="count != null" class="n">{{ count }}</span><span v-if="shut && sum" class="sum" :title="sum">{{ shortenAt(sum, SUM_MAX) }}</span><Icon name="chevron-down" :size="14" class="cv" />
    </button>
    <h3 v-else class="sk-l">{{ label }}<span v-if="count != null" class="n">{{ count }}</span><slot name="label" /></h3>
    <slot v-if="!shut" />
  </section>
</template>
