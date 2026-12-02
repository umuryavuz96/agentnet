<script setup lang="ts">
// An agent's markdown in a page's detail pane: the chat's safe renderer and chips (md.ts), sized for the pane.
// Code blocks copy and unfold as in the chat.
import { computed } from "vue";
import { renderMd } from "../../md";
import "../../components/chat/chatText.css";
import "../chat/Logos/logoSheetInstall";

const p = defineProps<{ text: string }>();
const html = computed(() => renderMd(p.text));
async function click(e: MouseEvent) {
  const t = e.target as HTMLElement, box = t.closest(".md-code");
  if (!box) return;
  const more = t.closest(".md-more");
  if (more) {
    const label = more.querySelector("span");
    if (label) label.textContent = box.classList.toggle("open") ? "Show less" : `Show all ${box.querySelectorAll(".cx-ln").length} lines`;
    return;
  }
  const b = t.closest(".md-copy"), label = b?.querySelector("span");
  if (!label) return;
  try { await navigator.clipboard.writeText(box.querySelector("code")?.textContent ?? ""); label.textContent = "Copied"; } catch { label.textContent = "Copy failed"; }
  setTimeout(() => { label.textContent = "Copy"; }, 2000);
}
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -- sanitized in md.ts -->
  <div class="pmd" @click="click" v-html="html" />
</template>

<style scoped>
.pmd{min-width:0;font:var(--an-font-reading);line-height:1.6;color:var(--an-ink);overflow-wrap:anywhere}
.pmd :deep(:where(p,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,hr)){margin:0}
.pmd :deep(> * + *){margin-top:10px}
.pmd :deep(:where(h1,h2,h3,h4,h5,h6)){font:var(--an-font-sx-det)}
.pmd :deep(strong){font-weight:650}
.pmd :deep(a:not(.cx-chip)){color:var(--an-sel);text-decoration:underline;text-underline-offset:2px}
.pmd :deep(:where(ul,ol)){padding-left:1.35em}
.pmd :deep(blockquote){padding-left:10px;border-left:2px solid var(--an-ink-18);color:var(--an-muted)}
.pmd :deep(hr){border:0;border-top:1px solid var(--an-sx-rule)}
.pmd :deep(code){padding:1px 5px;border-radius:5px;background:var(--an-ink-8);font:var(--an-font-sx-mono)}
.pmd :deep(.md-code){overflow:hidden;border-radius:var(--an-radius-field);background:var(--an-sx-fill)}
.pmd :deep(.md-ch){display:flex;align-items:center;gap:8px;padding:4px 4px 4px 10px;font:var(--an-font-chip);color:var(--an-sx-soft)}
.pmd :deep(.md-ch svg){width:12px;height:12px}
.pmd :deep(.md-copy){margin-left:auto}
.pmd :deep(:where(.md-copy,.md-more)){display:inline-flex;align-items:center;gap:5px;min-height:24px;padding:0 8px;border:0;border-radius:var(--an-radius-small);background:none;font:var(--an-font-sx-lbl);color:var(--an-sx-soft);cursor:pointer}
.pmd :deep(:where(.md-copy,.md-more):hover){background:var(--an-sx-fill-2);color:var(--an-ink)}
.pmd :deep(pre){max-height:340px;padding:8px 10px;overflow:auto}
.pmd :deep(.md-code:not(.open).cut pre){max-height:220px;overflow:hidden}
.pmd :deep(pre code){display:block;padding:0;background:none;white-space:pre;overflow-wrap:normal}
.pmd :deep(.cx-ln){display:block;min-height:1.6em}
.pmd :deep(.md-table){max-width:100%;overflow-x:auto;border-radius:var(--an-radius-small);box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.pmd :deep(table){border-collapse:collapse;width:max-content;min-width:100%}
.pmd :deep(:where(th,td)){padding:4px 8px;text-align:left;vertical-align:top;border-bottom:1px solid var(--an-sx-rule)}
.pmd :deep(.md-cb){display:inline-block;width:12px;height:12px;margin-right:4px;border-radius:4px;box-shadow:inset 0 0 0 1.5px var(--an-muted);vertical-align:-1px}
.pmd :deep(.md-cb.on){background:var(--an-on);box-shadow:none}
</style>
