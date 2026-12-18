<script setup lang="ts">
// The one panel of an open call (ToolRow.swift ToolDetails): the command or file with one quiet action, the output or
// the diff, and the result with the time. Output scrolls inside 200, a diff inside 220. Copy takes the input or the
// output, each whole.
import { computed, onBeforeUnmount, ref } from "vue";
import Icon from "../../ui/Icon.vue";
import { copy } from "../../ui/copy";
import AgentChip from "./AgentChip.vue";
import ConnectorLogo from "./Logos/ConnectorLogo.vue";
import { connectorName, connectorOf, diffCount, diffLines, duration, exitCode, filePath, outputOf, peer, shortPath, toolIcon, type ToolItem } from "./toolText";

const props = defineProps<{ item: ToolItem }>();
const emit = defineEmits<{ file: [path: string, at: MouseEvent] }>();
const MAX_LINES = 1500, DIFF_MAX = 400;

const failed = computed(() => props.item.status === "error");
const thought = computed(() => props.item.kind === "thinking");
const path = computed(() => filePath(props.item));
const connector = computed(() => connectorOf(props.item));
const other = computed(() => peer(props.item));
const head = computed(() => {
  const i = props.item;
  if (thought.value) return "Thought";
  if (i.tool === "command" && i.inp) return i.inp;
  if (i.mcp) return `${i.mcp.server} · ${i.mcp.tool}`;
  return path.value ? shortPath(path.value) : i.title ?? "Step";
});
const diff = computed(() => (props.item.file?.edits ?? []).flatMap((e) => diffLines(e.old, e.new)));
const count = computed(() => diffCount(props.item.file));
const clipLines = (s: string) => { const l = s.split("\n"); return l.length > MAX_LINES ? { text: l.slice(0, MAX_LINES).join("\n"), more: l.length - MAX_LINES } : { text: s, more: 0 }; };
interface Box { label: string; text: string; more: number; bad: boolean }
const boxes = computed<Box[]>(() => {
  const i = props.item, out: Box[] = [];
  const add = (label: string, s: string | undefined, bad = false) => { if (s) out.push({ label, ...clipLines(s), bad }); };
  if (diff.value.length) { if (failed.value) add("output", i.out, true); }
  else if (thought.value) add("thought", i.text);
  else if (i.file?.content !== undefined && !failed.value) add("file", i.file.content);
  else {
    // a call that is neither a command nor a file keeps what it was given above what came back
    if (i.tool !== "command" && !path.value) add("input", i.inp);
    add("output", outputOf(i), failed.value);
  }
  return out;
});
const errorLine = (l: string) => /error|fail|refused/i.test(l);
const result = computed(() => (thought.value ? "" : failed.value ? exitCode(props.item) ?? "failed" : props.item.status === "running" ? "running" : ""));
const took = computed(() => (props.item.status !== "running" && props.item.ms != null ? duration(props.item.ms) : ""));
const through = computed(() => (props.item.mcp ? `through the ${connectorName(props.item.mcp.server)} connector` : ""));

const copied = ref("");
let t: ReturnType<typeof setTimeout> | undefined;
async function put(which: string, s: string) {
  copied.value = (await copy(s)) ? which : "";
  clearTimeout(t); t = setTimeout(() => (copied.value = ""), 2000);
}
onBeforeUnmount(() => clearTimeout(t));
const headCopy = computed(() => props.item.inp || head.value);
</script>

<template>
  <div class="dt" :class="{ failed }">
    <div class="head">
      <ConnectorLogo v-if="connector" :server="connector" :size="16" />
      <Icon v-else :name="toolIcon(item)" :size="12" class="muted" />
      <span v-if="other" class="what"><span class="muted">{{ other.sent ? "to" : "from" }}</span><AgentChip :name="other.agent" /></span>
      <code v-else class="what">{{ head }}</code>
      <button v-if="path" type="button" class="quiet" aria-label="Open the file" title="Open the file" @click="emit('file', path, $event)"><Icon name="external-link" :size="12" /></button>
      <button v-if="!thought" type="button" class="quiet" :aria-label="item.tool === 'command' ? 'Copy the command' : 'Copy the input'" :title="item.tool === 'command' ? 'Copy the command' : 'Copy the input'" @click="put('head', headCopy)"><Icon :name="copied === 'head' ? 'check' : 'copy'" :size="12" /></button>
    </div>
    <div v-if="diff.length" class="io diff">
      <div v-for="(l, n) in diff.slice(0, DIFF_MAX)" :key="n" class="ln" :class="l.mark"><span aria-hidden="true">{{ l.mark === "add" ? "+" : l.mark === "del" ? "−" : " " }}</span><span>{{ l.text }}</span></div>
      <div v-if="diff.length > DIFF_MAX" class="muted">{{ diff.length - DIFF_MAX }} more lines</div>
    </div>
    <div v-for="b in boxes" :key="b.label" class="out">
      <pre class="io" tabindex="0" :aria-label="b.label"><template v-if="b.bad"><span v-for="(l, n) in b.text.split('\n')" :key="n" :class="{ 'bad-line': errorLine(l) }">{{ l + "\n" }}</span></template><template v-else>{{ b.text }}</template><span v-if="b.more" class="muted">{{ "\n" + b.more + " more lines" }}</span></pre>
      <button type="button" class="quiet over" :aria-label="`Copy the ${b.label}`" :title="`Copy the ${b.label}`" @click="put(b.label, b.label === 'input' ? item.inp ?? b.text : b.label === 'output' ? item.out ?? b.text : b.text)"><Icon :name="copied === b.label ? 'check' : 'copy'" :size="12" /></button>
    </div>
    <div v-if="result || took || through || count" class="foot">
      <span v-if="count" class="count"><b class="add">+{{ count.add }}</b><b class="del">−{{ count.del }}</b></span>
      <b v-else-if="result" :class="{ del: failed }">{{ result }}</b>
      <span class="muted">{{ [took, through].filter(Boolean).join(" · ") }}</span>
    </div>
  </div>
</template>

<style scoped>
.dt{display:flex;flex-direction:column;gap:4px;min-width:0;padding:0 12px var(--an-space-tool-pad);border-radius:var(--an-r-in,var(--an-radius-card));background:var(--an-ink-5);box-shadow:inset 0 0 0 1px var(--an-ink-8)}
/* the header: the same space above its first line as below it (the 20px line holds a 16px mark 2px down, a 12px icon 4px) */
.head{display:flex;align-items:flex-start;gap:8px;padding:var(--an-space-tool-pad) 0;border-bottom:1px solid var(--an-ink-8)}
.head > :first-child{margin-top:2px}
.head > svg:first-child{margin-top:4px}
.what{flex:1;min-width:0;margin:0;font:var(--an-font-code);color:var(--an-ink);white-space:pre-wrap;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
span.what{display:flex;align-items:center;gap:6px}
.quiet{display:inline-grid;place-items:center;flex:none;width:18px;height:18px;padding:0;border:0;border-radius:5px;background:none;color:var(--an-muted);cursor:pointer}
.quiet:hover{background:var(--an-ink-9);color:var(--an-ink)}
.out{position:relative;min-width:0}
.over{position:absolute;top:4px;right:0}
.io{max-height:200px;margin:0;padding:6px 22px 6px 0;overflow:auto;overscroll-behavior:contain;font:var(--an-font-code);color:var(--an-muted);white-space:pre-wrap;overflow-wrap:anywhere}
.bad-line{color:var(--an-bad)}
.diff{max-height:220px;padding-right:0}
.ln{display:grid;grid-template-columns:8px minmax(0,1fr);column-gap:8px;padding:1px 4px;border-radius:3px;color:var(--an-ink);white-space:pre-wrap}
.ln.same{color:var(--an-muted)}
.ln.add{background:color-mix(in srgb,var(--an-on) 14%,transparent)}
.ln.del{background:color-mix(in srgb,var(--an-bad) 14%,transparent)}
.foot{display:flex;flex-wrap:wrap;gap:10px;font:var(--an-font-meta);font-variant-numeric:tabular-nums}
.foot b{font-weight:600}
.count{display:flex;gap:4px}
b.add{color:var(--an-on)}
b.del{color:var(--an-bad)}
.muted{color:var(--an-muted)}
</style>
