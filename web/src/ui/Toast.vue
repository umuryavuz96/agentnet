<script setup lang="ts">
// The one toast of a window (ui/api.ts toast; its look is .toast in tokens.css). Only a window's root mounts it. It goes to
// <body>, so an overlay that went there too (a popover, a focused picture) never covers it.
import { runToastAction, toastMsg } from "./api";
</script>

<template>
  <Teleport to="body">
    <Transition name="toast"><div v-if="toastMsg.text" class="toast" role="status">{{ toastMsg.text }}<button v-if="toastMsg.action" type="button" class="toast-act" @click="runToastAction">{{ toastMsg.action.label }}</button></div></Transition>
  </Teleport>
</template>
