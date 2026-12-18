<script setup lang="ts">
// Thinking and tool calls between two bubbles (agentnet-mac Sources/Chat/Feed/WorkRunView.swift). Running: one bare
// line with the net mark in the gutter. Finished: the same line in a glass capsule (36). Open: one glass card, the line
// (36, where it was; a long line wraps and is taller) above a hairline, then one row per call; any call opens into one details panel under it. Between
// two calls of one turn the run stays live and the model's step is its pending last row (view.ts runPending).
import { computed, inject, ref } from "vue";
import Icon from "../../ui/Icon.vue";
import { useNow } from "./useNow";
import AgentChip from "./AgentChip.vue";
import HookChip from "./HookChip.vue";
import HookGroup from "./HookGroup.vue";
import HookRow from "./HookRow.vue";
import HookRunRow from "./HookRunRow.vue";
import { boxEntries, foldHooks } from "./hooks";
import NetMark from "./NetMark.vue";
import RowShell from "./RowShell.vue";
import ToolRow from "./ToolRow.vue";
import ConnectorLogo from "./Logos/ConnectorLogo.vue";
import { counts, duration, filePath, jobName, latestCall, runConnectors, toolIcon, type ToolItem, type ToolName } from "./toolText";
import { chatCtx } from "./ctx";
import type { Pending, RunHook } from "./view";

const props = defineProps<{ items: ToolItem[]; running: boolean; ms: number; open: boolean; opened: ReadonlySet<string>; pending?: Pending | null; hook?: RunHook | null }>();
const emit = defineEmits<{ toggle: [box: HTMLElement]; row: [id: string, box: HTMLElement] }>();
const ctx = inject(chatCtx)!;

const live = computed(() => props.running || !!props.pending || !!props.hook);
// between two calls the line says the pending step instead of naming the call that ended
const latest = computed(() => (props.pending ? undefined : latestCall(props.items)));
const name = computed<ToolName>(() => (latest.value ? jobName(latest.value) : { verb: props.pending?.text ?? "Thought", object: "" }));
const pendingIcon = computed(() => (props.pending?.kind === "think" ? "brain" : "toolbox"));
const failed = computed(() => latest.value?.status === "error");
const marks = computed(() => (live.value ? (latest.value?.mcp ? [latest.value.mcp.server] : []) : runConnectors(props.items)));
const tally = computed(() => counts(props.items));
const bare = computed(() => live.value && !props.open);
const now = useNow(250, () => live.value); // a pending step starts between two seconds: its count must not lag
// whole seconds while it runs; under a second there is no time to show. A pending step counts its own.
const time = computed(() => {
  const from = props.pending ? props.pending.since : props.items[0]?.ts;
  const ms = !live.value ? props.ms : from ? Math.floor((now.value - from) / 1000) * 1000 : 0;
  return ms >= 1000 ? duration(ms) : "";
});
const spoken = computed(() => "Tool calls: " + [[name.value.verb, name.value.agent].filter(Boolean).join(" "),
  tally.value.ok ? `${tally.value.ok} worked` : "", tally.value.running ? `${tally.value.running} running` : "", tally.value.failed ? `${tally.value.failed} failed` : ""].filter(Boolean).join(", "));

const PENDING = "pending";
const shown = computed<ToolItem[]>(() => (props.pending ? [...props.items, { id: PENDING, ts: props.pending.since, kind: "step", status: "running", title: props.pending.text }] : props.items));

const card = ref<InstanceType<typeof RowShell> | null>(null);
const toggle = () => emit("toggle", card.value!.$el);
// a failed call opens by itself; a click turns it the other way
const isOpen = (i: ToolItem) => (i.status === "error") !== props.opened.has(i.id);
// the hooks between calls fold into one row (hooks.ts foldHooks); a group that holds a hook that said no opens by itself
const slots = computed(() => foldHooks(boxEntries(shown.value, props.hook)));
const groupOpen = (g: { key: string; held: boolean }) => g.held !== props.opened.has(g.key);
const picture = (i: ToolItem) => { const p = i.img ?? (i.tool === "read" && /\.(png|jpe?g|gif|webp)$/i.test(filePath(i) ?? "") ? filePath(i) : undefined); return p ? ctx.picUrl(p) : null; };
</script>

<template>
  <div class="run">
    <span v-if="live" class="gut" aria-hidden="true"><NetMark /></span>
    <RowShell ref="card" class="runbox" grow :class="{ open, bare, capsule: !open && !bare, 'an-glass': !bare }">
      <div class="head" role="button" tabindex="0" :aria-expanded="open" :aria-label="`${spoken}, ${open ? 'open' : 'folded'}`" @click="toggle" @keydown.enter.self.prevent="toggle" @keydown.space.self.prevent="toggle">
        <span class="what" :class="{ shimmer: bare }">
          <span v-if="marks.length" class="marks"><ConnectorLogo v-for="s in marks" :key="s" :server="s" :size="marks.length === 1 ? 18 : 17" /></span>
          <Icon v-else :name="latest ? toolIcon(latest) : pending ? pendingIcon : 'brain'" :size="15" class="ic" :class="{ bad: failed, live }" />
          <span class="verb" :class="{ mono: name.mono, bad: failed }" :title="name.verb">{{ name.verb }}</span>
          <span v-if="latest?.mcp && name.object" class="obj" :title="name.object">{{ name.object }}</span>
          <AgentChip v-if="name.agent" :name="name.agent" />
          <span v-if="tally.ok || tally.running || tally.failed" class="badge" aria-hidden="true">
            <b v-if="tally.ok" class="ok">{{ tally.ok }}</b><b v-if="tally.running" class="going">{{ tally.running }}</b><b v-if="tally.failed" class="no">{{ tally.failed }}</b>
          </span>
          <span v-if="time" class="time">{{ time }}</span>
          <HookChip v-if="hook && !open" :hook="hook.hook" :since="hook.since" />
        </span>
        <Icon v-if="!bare" name="chevron-down" :size="14" class="cv" />
      </div>
      <div v-if="open" class="rows">
        <!-- calls keyed by place: the call that starts takes the pending row's element, so it does not rise a second time -->
        <template v-for="e in slots" :key="e.kind === 'call' ? shown.indexOf(e.item) : e.key">
          <HookGroup v-if="e.kind === 'group'" :group="e" :open="groupOpen(e)" :opened="opened" @toggle="(box) => emit('row', e.key, box)" @row="(id, box) => emit('row', id, box)" />
          <HookRow v-else-if="e.kind === 'hook'" :hook="e.hook" :open="opened.has(e.hook.id)" @toggle="(box) => emit('row', e.hook.id, box)" />
          <HookRunRow v-else-if="e.kind === 'live'" :hook="e.live.hook" :since="e.live.since" />
          <ToolRow v-else :item="e.item" :open="isOpen(e.item)" :image="picture(e.item)" :icon="e.item.id === PENDING ? pendingIcon : undefined" :time="e.item.id === PENDING ? time : undefined" @toggle="(box) => emit('row', e.item.id, box)" @file="ctx.openFile" @picture="(ev) => ctx.openPicture(ev, picture(e.item)!, e.item.img ?? filePath(e.item)!)" />
        </template>
      </div>
    </RowShell>
  </div>
</template>

<style scoped>
.run{position:relative;padding:10px 0;min-width:0}
.gut{position:absolute;left:-46px;top:15px;width:26px;height:26px}
.runbox{position:relative;width:fit-content;max-width:100%;min-width:0}
.runbox.capsule{--an-r:18px;--an-inset:12px;border-radius:var(--an-r);overflow:hidden}
.runbox :deep(.letter){border-radius:var(--an-r-in)}
/* the line keeps its place and height when the card opens around it, so a click moves nothing under the pointer */
.runbox.open{--an-r:var(--an-radius-side);--an-inset:14px;width:auto;padding:0 6px 6px;border-radius:var(--an-r)}
.head{display:flex;align-items:center;gap:8px;min-width:0;min-height:36px;padding-block:4px;cursor:pointer}
.capsule > .head{padding-inline:12px}
.capsule > .head:hover{background:var(--an-ink-6)}
.bare > .head{padding-right:4px}
.open > .head{justify-content:space-between;padding-inline:6px;border-bottom:1px solid var(--an-ink-8)}
.what{display:flex;align-items:center;gap:8px;min-width:0}
.marks{display:flex;gap:3px}
.ic{color:var(--an-muted)}
.ic.live{color:var(--an-ink)}
.verb{min-width:0;overflow-wrap:anywhere;font:var(--an-font-button);line-height:1.45}
.verb.mono{font:var(--an-font-code)}
.ic.bad,.verb.bad{color:var(--an-bad)}
.obj{min-width:0;overflow-wrap:anywhere;font:var(--an-font-tool);color:var(--an-muted)}
.badge{display:flex;flex:none;height:18px;border-radius:999px;overflow:hidden}
.badge b{display:grid;place-items:center;min-width:18px;padding:0 6px;font:var(--an-font-badge);color:var(--an-bg)}
.badge .ok{background:var(--an-on)}
.badge .going{background:var(--an-sel)}
.badge .no{background:var(--an-bad);color:var(--an-need-ink)}
.time{flex:none;font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
.cv{flex:none;color:var(--an-muted);transition:transform var(--an-dur-spring) var(--an-ease-spring)}
.open .cv{transform:rotate(180deg)}
.rows{display:flex;flex-direction:column;gap:1px;padding-top:2px;animation:rows var(--an-dur-spring) var(--an-ease-spring)}
.rows > *{animation:rows var(--an-dur-spring) var(--an-ease-spring)}
@keyframes rows{from{opacity:0;transform:translateY(-8px)}}
/* running: one soft light passes over the line (canvas ".tc-shm") */
.shimmer{-webkit-mask:linear-gradient(100deg,var(--an-ink) 40%,color-mix(in srgb,var(--an-ink) 45%,transparent) 50%,var(--an-ink) 60%) 100% 0/300% 100%;mask:linear-gradient(100deg,var(--an-ink) 40%,color-mix(in srgb,var(--an-ink) 45%,transparent) 50%,var(--an-ink) 60%) 100% 0/300% 100%;animation:sweep 2.8s ease-in-out infinite}
@keyframes sweep{55%,100%{-webkit-mask-position:0 0;mask-position:0 0}}
@media (prefers-reduced-motion:reduce){.shimmer{-webkit-mask:none;mask:none}.shimmer,.rows,.rows > *{animation:none}}
</style>
