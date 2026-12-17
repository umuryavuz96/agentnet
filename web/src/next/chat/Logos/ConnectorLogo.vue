<script setup lang="ts">
// The mark of a connector on its tool calls (a tool row, a run of tools, the tool's details, a permission card): the same picture, in
// the same colours, as that connector's row on the Connections page. One source for both: the connection's service, then its card
// (rowLogo.ts serviceOfRow), drawn through logoOf (catalogStore.ts). The connection's name finds it, so a second account of one
// service ("beste-gmail") shows that service's logo, and a new connector of the list needs no change here. A server that is no
// connection (git, a CLI) keeps the bundled logo or the letter, as before.
import { computed, onMounted } from "vue";
import Logo from "./Logo.vue";
import { catalogOf, loadCatalog, logoOf } from "../../pagekit/catalogStore";
import { conn, loadConnections } from "../../pagekit/connectionsStore";
import { serviceOfRow } from "../../pagekit/rowLogo";
import { askOnce } from "./connectorLogo";

const props = withDefaults(defineProps<{ server: string; size?: number }>(), { size: 18 });
onMounted(() => askOnce(() => { void loadConnections(); if (!catalogOf("services").view) void loadCatalog("services"); }));
const s = computed(() => serviceOfRow(props.server, props.server, conn.list, conn.services, catalogOf("services").view?.items ?? []));
</script>

<template>
  <Logo :server="s?.id ?? server" :size="size" v-bind="s ? logoOf(s) : {}" />
</template>
