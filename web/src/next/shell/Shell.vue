<script setup lang="ts">
// The main window's frame (Views.swift ShellLayout + AccountScreen.swift): the sidebar or the icon rail, and the content
// row: page | chat pane (split, part D) | inspector (340, glass, under the page head, parts E). The page runs to the
// window's left edge under the folded icons; its content keeps the inset. Only inner lists scroll, never the window.
// A chat is beside the page (`split` "both", `chatWidth` wide) or covers it (`split` "pane"); a covered page stays
// built (opacity 0, inert), so Back is instant (AccountScreen.swift:43-58).
// Slots: page, chat (shown unless `split` is "page"), divider (beside only), inspector (shown when `inspector` is true).
import { SIZE } from "./layout";
import type { SplitMode } from "../split/split";
import "../split/split.css";
const p = defineProps<{ folded: boolean; compact: boolean; split: SplitMode; chatWidth: number; held: boolean; inspector: boolean }>();
</script>

<template>
  <div class="an-shell" :class="{ folded, compact }" :style="{ '--lead': (folded ? (compact ? SIZE.iconRail : SIZE.iconZone) + SIZE.pageLead : SIZE.pageLead) + 'px', '--left': (folded ? 0 : SIZE.side + SIZE.windowInset) + 'px' }">
    <slot name="side" />
    <div class="content" :data-split="p.split" :data-held="p.held || undefined">
      <main class="page" :inert="p.split === 'pane'" :style="p.held ? { right: `calc(var(--an-space-page-sides) + ${p.chatWidth + 1}px)` } : undefined"><slot name="page" /></main>
      <section v-if="p.split !== 'page'" class="pane" :style="p.split === 'both' ? { width: p.chatWidth + 'px' } : undefined" aria-label="Chat">
        <slot v-if="p.split === 'both'" name="divider" />
        <slot name="chat" />
      </section>
      <aside v-if="p.inspector" class="insp an-glass" aria-label="Inspector"><slot name="inspector" /></aside>
    </div>
  </div>
</template>

<style scoped>
.an-shell{position:fixed;inset:0;overflow:hidden;background:var(--an-bg)}
.content{position:absolute;top:0;bottom:0;right:0;left:var(--left);display:flex;gap:var(--an-space-gap);padding:0 var(--an-space-page-sides) var(--an-space-page-bottom) 0}
.page{position:relative;flex:1;min-width:360px;min-height:0;display:flex;flex-direction:column;padding-left:var(--lead)}
.pane{position:relative;min-width:0;min-height:0;display:flex;flex-direction:column}
/* beside: page, the 1 px divider, then the pane; the pane takes the same air at the divider as at the window's edge
   (ChatSplit.swift paneLead) */
.content[data-split="both"]{gap:0}
[data-split="both"] > .page{min-width:0;padding-right:var(--an-space-gap)}
[data-split="both"] > .insp{margin-left:var(--an-space-gap)}
/* 10 at the foot puts the composer 28 up, as the Mac app's docked chat does (16 of the shell, 12 of the chat) */
[data-split="both"] > .pane{flex:none;margin-left:1px;padding-left:var(--an-space-page-sides);padding-bottom:10px;background:var(--an-bg)}
/* covering: the page keeps its place and size under the chat, out of sight */
[data-split="pane"] > .page{position:absolute;inset:0 var(--an-space-page-sides) var(--an-space-page-bottom) 0;opacity:0;pointer-events:none}
[data-split="pane"] > .pane{flex:1;padding-left:var(--lead)}
/* a full chat covers a page that keeps its split size; its own transition moves it (split.css) */
[data-held] > .page{padding-right:var(--an-space-gap)}
[data-split="pane"]:not([data-held]) > .pane{animation:an-cover .2s ease-in-out}
@keyframes an-cover{from{opacity:0}}
@media (prefers-reduced-motion:reduce){[data-split="pane"]:not([data-held]) > .pane{animation:none}}
.insp{flex:none;width:var(--an-size-inspector);margin-top:var(--an-space-toolbar);min-height:0;display:flex;flex-direction:column;border-radius:calc(var(--an-radius-map-card) + 4px);overflow:hidden}
</style>
<style>
/* the split (part D): while its transition runs, the pane slides in from past the window's right edge and out to it,
   and the page box follows the divider on the same curve. Only then are the two named, so a fold stays as it is. */
.an-vt-split .content > .page{view-transition-name:an-split-page}
.an-vt-split .content > .pane{view-transition-name:an-split-pane}
.an-vt-full .content:not([data-held]) > .pane{view-transition-name:an-chat-side}
.an-vt-full .content[data-held] > .pane{view-transition-name:an-chat-full}
</style>
