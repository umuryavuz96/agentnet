<script setup lang="ts">
// The mark at the start of a service or program row (the setup lists, the open idea, the add search): the service's logo on a tile of
// 28, from Logo.vue and logoOf, the same as the idea cards. `card`: the service when the host knows it; else the row's name finds it
// (rowLogo.ts). A row with no logo shows one neutral mark of the same size, so every name starts at one place and nothing moves when
// a logo comes in. The tile is a fixed box: a logo that loads, fails or comes later only changes what is inside it.
import { computed } from "vue";
import Icon from "../../ui/Icon.vue";
import Logo from "../chat/Logos/Logo.vue";
import { catalogOf, logoOf } from "./catalogStore";
import { conn } from "./connectionsStore";
import { serviceOfRow, type Pictured } from "./rowLogo";

const p = withDefaults(defineProps<{ name?: string; label?: string; card?: Pictured | null; small?: boolean }>(), { name: "", label: "", card: undefined, small: false });
const s = computed(() => p.card ?? serviceOfRow(p.name, p.label || p.name, conn.list, conn.services, catalogOf("services").view?.items ?? []));
</script>

<template>
  <span class="rl" :class="{ sm: small }" aria-hidden="true">
    <Logo :server="s?.id ?? name" :size="small ? 16 : 20" v-bind="logoOf(s)"><Icon name="plug" :size="small ? 12 : 14" class="none" /></Logo>
  </span>
</template>

<style scoped>
/* a tile of 28 (20 small) with the inner radius of the rows' card; the picture inside takes 70 % and the radius 4 (concentric: 28 / 4) */
.rl{flex:none;display:grid;place-items:center;width:28px;height:28px;border-radius:var(--an-r-in);background:var(--an-disc-tile);box-shadow:inset 0 0 0 1px var(--an-disc-tile-edge);color:var(--an-disc-tile-ink)}
.rl.sm{width:20px;height:20px;border-radius:5px}
.rl :deep(.logo.pic){--logo-r:4px;width:70% !important;height:70% !important;background:transparent}
.rl.sm :deep(.logo.pic){--logo-r:3px}
.rl :deep(.letter){background:transparent;color:var(--an-disc-tile-ink)}
.none{color:var(--an-disc-tile-ink);opacity:.6}
</style>
