<script setup lang="ts">
// The one toast of a window (ui/api.ts toast; its look is .toast in tokens.css). Only a window's root mounts it. It goes to
// <body>, or into the top modal: a modal is in the top layer and covers all that is outside it.
import { runToastAction, toastMsg } from "./api";
import { modals } from "./modal";
</script>

<template>
  <Teleport :to="modals.at(-1) ?? 'body'">
    <Transition name="toast"><div v-if="toastMsg.text" class="toast" role="status">{{ toastMsg.text }}<button v-if="toastMsg.action" type="button" class="toast-act" @click="runToastAction">{{ toastMsg.action.label }}</button></div></Transition>
  </Teleport>
</template>
