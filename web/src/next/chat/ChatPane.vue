<script setup lang="ts">
// Where a chat sits (docs/desktop-next/D-split-windows.md): beside a page (`pane`), over it in the main window
// (`main`, with the tabs and Back) or alone in its own window (`window`). The chat itself is Chat.vue.
import Chat from "./Chat.vue";
import { openChatWindow } from "./windows";

// `full`: this chat can switch between full and beside the page, and says which it is; undefined where it cannot
const props = withDefaults(defineProps<{ agent: string; place: "main" | "pane" | "window"; full?: boolean }>(), { full: undefined });
const emit = defineEmits<{ close: [] }>();
// the chat moves to its own window and leaves the pane
function detach() { openChatWindow(props.agent); emit("close"); }
</script>

<template>
  <Chat :agent="agent" :place="place" :full="full" @close="emit('close')" @detach="detach" />
</template>
