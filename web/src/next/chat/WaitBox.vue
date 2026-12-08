<script setup lang="ts">
// A call that waits for CI (design: Waiting on something): what it waits on, a bar of its checks, one row per check, the
// raw output and the command. Passed or given up, it folds to one line.
import { computed, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import { refChip, esc } from "../../chatMarkers";
import HookRow from "./HookRow.vue";
import RowShell from "./RowShell.vue";
import { useNow } from "./useNow";
import { duration, type ToolItem } from "./toolText";
import { rowsFirstBad, segments, subject, subline, tallies, type WaitView } from "./waits";

const props = defineProps<{ view: WaitView; item: ToolItem; /** how many lines the background job has had */ seen?: number; open: boolean; opened: ReadonlySet<string> }>();
const emit = defineEmits<{ toggle: [id: string, box: HTMLElement] }>();
const now = useNow(1000, () => props.view.phase === "waiting");
/** When new output last came in; unknown until the page sees some come. */
const looked = ref<number | null>(null);
watch(() => props.seen, (n, was) => { if (n !== undefined && was !== undefined && n !== was) looked.value = Date.now(); });

const chip = computed(() => {
  const c = props.view.call;
  return c.pr ? refChip("pr", `#${c.pr}`, c.repo ? ` data-repo="${esc(c.repo)}"` : "") : "";
});
const folds = computed(() => props.view.phase === "passed" || props.view.phase === "gaveup");
const failed = computed(() => props.view.phase === "failed");
// whole seconds while it waits
const time = computed(() => {
  const ms = props.view.phase === "waiting" ? Math.floor((now.value - props.view.from) / 1000) * 1000 : props.view.ms ?? 0;
  return ms < 1000 ? "" : duration(ms);
});
const lead = computed(() => {
  const s = subject(props.view.call), on = chip.value ? " on" : "";
  if (props.view.phase === "passed") return `${s} passed${on}`;
  if (props.view.phase === "gaveup") return `Gave up${time.value ? ` after ${time.value}` : ""} on${chip.value ? "" : ` ${s.toLowerCase()}`}`;
  return s + on;
});
const parts = computed(() => segments(props.view.checks));
const rows = computed(() => rowsFirstBad(props.view.checks));
const github = (url: string) => url.startsWith("https://github.com/");
const raw = ref(false);
const box = ref<InstanceType<typeof RowShell> | null>(null);
const toggle = () => emit("toggle", props.item.id, box.value!.$el);
/** The chip opens its pull request; it does not fold the line. */
const line = (e: Event) => { if (!(e.target as Element).closest(".cx-ref")) toggle(); };
</script>

<template>
  <div class="waitbox">
    <RowShell ref="box" class="grow-box" grow>
      <div v-if="folds && !open" :class="['wtc', 'an-glass', view.phase]" role="button" tabindex="0" aria-expanded="false" @click="line" @keydown.enter.self.prevent="toggle" @keydown.space.self.prevent="toggle">
        <span class="wtc-i" aria-hidden="true"><Icon name="hourglass" :size="12" /></span>
        <b>{{ lead }}</b>
        <span v-if="chip" class="refc" v-html="chip" />
        <span class="wtc-n"><i v-for="t in tallies(view.checks)" :key="t.tone" :class="t.tone">{{ t.text }}</i></span>
        <span v-if="time && view.phase === 'passed'" class="t">{{ time }}</span>
        <Icon name="chevron-down" :size="13" />
      </div>
      <section v-else :class="['wt', view.phase]" :aria-label="`${subject(view.call)}${view.call.pr ? ` on pull request ${view.call.pr}` : ''}`">
        <div class="wt-hd">
          <span class="wt-ic" aria-hidden="true"><Icon name="hourglass" :size="17" /></span>
          <div class="what">
            <div class="title"><b>{{ lead }}</b><span v-if="chip" class="refc" v-html="chip" /></div>
            <span class="sub">{{ subline(view, now, looked) }}</span>
          </div>
          <span v-if="view.phase === 'waiting'" class="state go"><i aria-hidden="true" />Waiting</span>
          <span v-else-if="failed" class="state red">Failed</span>
          <span v-if="time" class="t">{{ time }}</span>
          <button v-if="folds" type="button" class="fold" aria-expanded="true" aria-label="Fold to one line" @click="toggle"><Icon name="chevron-down" :size="14" /></button>
        </div>
        <div v-if="parts.length" class="seg" role="img" :aria-label="parts.map((p) => `${p.n} ${p.state}`).join(', ')"><i v-for="p in parts" :key="p.state" :class="p.state" :style="{ flex: p.n }" /></div>
        <ul v-if="rows.length" class="rs">
          <li v-for="c in rows" :key="c.name" :class="['r', c.state]">
            <svg :class="['si', c.state]" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="8" cy="8" :r="c.state === 'ok' || c.state === 'bad' ? 7 : 6.3" />
              <path v-if="c.state === 'ok'" d="M5 8.2l2 2 4-4.4" />
              <path v-else-if="c.state === 'bad'" d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8" />
              <path v-else-if="c.state === 'skip'" d="M5.5 8h5" />
              <path v-else-if="c.state === 'run'" class="arc" d="M8 1.7a6.3 6.3 0 0 1 6.3 6.3" />
            </svg>
            <span class="nm" :title="c.name">{{ c.name }}</span>
            <a v-if="c.state === 'bad' && c.url" class="open-run" :href="c.url" target="_blank" rel="noopener noreferrer" :aria-label="github(c.url) ? 'Open the run on GitHub' : 'Open the run'"><Icon name="arrow-up-right" :size="13" />Open run</a>
            <span class="spacer" />
            <span class="lb">{{ c.label }}</span>
            <span class="tm">{{ c.state === 'skip' ? '' : c.ms === null ? '–' : duration(c.ms) }}</span>
          </li>
        </ul>
        <div class="ft">
          <button type="button" class="raw" :aria-expanded="raw" @click="raw = !raw"><Icon name="chevron-down" :size="13" />Raw output</button>
          <span class="spacer" />
          <code class="cmd" :title="item.inp">{{ view.call.command }}</code>
        </div>
        <template v-if="raw">
          <pre class="out" tabindex="0">{{ view.raw || "No output yet" }}</pre>
          <HookRow v-for="h in item.hooks ?? []" :key="h.id" :hook="h" :open="opened.has(h.id)" @toggle="(el) => emit('toggle', h.id, el)" />
        </template>
      </section>
    </RowShell>
  </div>
</template>

<style scoped>
.waitbox{min-width:0;padding:10px 0}
.grow-box{min-width:0}
.t{flex:none;font:var(--an-font-meta);color:var(--an-sx-soft2);font-variant-numeric:tabular-nums}
.refc{flex:none;display:inline-flex}
.wt{--run:var(--an-sel);display:flex;flex-direction:column;gap:14px;max-width:680px;padding:16px;border-radius:var(--an-radius-side);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.wt.failed{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-bad) 45%,var(--an-sx-edge))}
.wt-hd{display:flex;align-items:center;gap:12px;min-width:0}
.wt-ic{flex:none;display:grid;place-items:center;width:34px;height:34px;border-radius:var(--an-radius-tool);color:var(--run);background:color-mix(in srgb,var(--run) 18%,transparent)}
.failed .wt-ic{color:var(--an-bad);background:color-mix(in srgb,var(--an-bad) 16%,transparent)}
.waiting .wt-ic :deep(svg){animation:flip 4s ease-in-out infinite}
@keyframes flip{0%,40%{transform:rotate(0)}50%,90%{transform:rotate(180deg)}100%{transform:rotate(360deg)}}
.what{display:flex;flex:1;flex-direction:column;gap:2px;min-width:0}
.title{display:flex;align-items:center;gap:8px;min-width:0}
.title b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-card-title-lg)}
.sub{font:var(--an-font-small);color:var(--an-muted);overflow-wrap:anywhere}
.state{flex:none;display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:999px;font:var(--an-font-button-sm)}
.state.go{color:var(--run);background:color-mix(in srgb,var(--run) 18%,transparent)}
.state.go i{width:6px;height:6px;border-radius:50%;background:currentColor;animation:pulse 1.4s ease-in-out infinite}
@keyframes pulse{50%{opacity:.35}}
.state.red{color:var(--an-bad);background:color-mix(in srgb,var(--an-bad) 16%,transparent)}
.fold{flex:none;display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:50%;background:none;color:var(--an-muted);cursor:pointer}
.fold:hover{background:var(--an-sx-fill-hover)}
.fold :deep(svg){transform:rotate(180deg)}
.seg{display:flex;gap:3px;height:6px}
.seg i{position:relative;overflow:hidden;border-radius:999px;background:var(--an-sx-fill-2)}
.seg i.ok{background:var(--an-on)}
.seg i.bad{background:var(--an-bad)}
.seg i.skip{background:var(--an-sx-edge-2)}
.seg i.run{background:var(--run)}
/* a soft light passes over what runs */
.seg i.run::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--an-ink) 55%,transparent),transparent);transform:translateX(-100%);animation:shim 1.6s linear infinite}
@keyframes shim{to{transform:translateX(100%)}}
.rs{display:flex;flex-direction:column;max-height:320px;margin:0;padding:0;overflow:auto;list-style:none;border-radius:var(--an-radius-field);box-shadow:inset 0 0 0 1px var(--an-sx-rule)}
.r{flex:none;display:flex;align-items:center;gap:10px;min-height:40px;padding:0 14px;border-top:1px solid var(--an-sx-rule);font:var(--an-font-tool)}
.r:first-child{border-top:0}
.nm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.spacer{flex:1}
.lb{flex:none;font:var(--an-font-small);color:var(--an-sx-soft2)}
.tm{flex:none;width:64px;text-align:right;font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
.r.skip .nm,.r.wait .nm{color:var(--an-muted)}
.r.run .lb{color:var(--run)}
.r.bad{background:color-mix(in srgb,var(--an-bad) 9%,transparent)}
.r.bad .lb,.r.bad .nm{color:var(--an-bad)}
.open-run{flex:none;display:inline-flex;align-items:center;gap:4px;min-height:24px;padding:0 8px;border-radius:999px;background:var(--an-sx-fill);color:var(--an-ink);font:var(--an-font-button-sm);text-decoration:none}
.open-run:hover{background:var(--an-sx-fill-hover)}
.si{flex:none;width:16px;height:16px;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.si.ok circle{fill:var(--an-on);stroke:none}
.si.bad circle{fill:var(--an-bad);stroke:none}
.si.ok path,.si.bad path{stroke:var(--an-bg);stroke-width:2}
.si.skip{stroke:var(--an-sx-dim)}
.si.wait{stroke:var(--an-sx-dim);stroke-dasharray:2.4 2.2}
.si.run circle{stroke:color-mix(in srgb,var(--run) 35%,transparent)}
.si.run .arc{stroke:var(--run);transform-origin:8px 8px;animation:spin 1s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.ft{display:flex;align-items:center;gap:10px;min-width:0}
.raw{flex:none;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px 0 6px;border:0;border-radius:999px;background:none;color:var(--an-sx-soft2);font:var(--an-font-button-sm);cursor:pointer}
.raw:hover{background:var(--an-sx-fill-hover);color:var(--an-ink)}
.raw :deep(svg){transform:rotate(-90deg);transition:transform var(--an-dur-fold) var(--an-ease-fold)}
.raw[aria-expanded="true"] :deep(svg){transform:none}
.cmd{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-code);color:var(--an-muted)}
.out{max-height:200px;margin:0;padding:10px 12px;overflow:auto;border-radius:var(--an-radius-field);background:var(--an-sx-det);font:var(--an-font-code);white-space:pre-wrap;overflow-wrap:anywhere}
.wtc{--an-r:18px;--an-inset:8px;display:flex;width:fit-content;align-items:center;gap:8px;max-width:100%;min-height:36px;padding:0 12px 0 8px;border-radius:999px;color:var(--an-sx-soft2);font:var(--an-font-tool);white-space:nowrap;cursor:pointer}
.wtc:hover{--an-panel-glass:color-mix(in srgb,var(--an-ink) 14%,var(--an-bg))}
.wtc b{min-width:0;overflow:hidden;text-overflow:ellipsis;font-weight:600;color:var(--an-ink)}
.wtc > :deep(svg){flex:none}
.wtc-i{flex:none;display:grid;place-items:center;width:22px;height:22px;border-radius:var(--an-r-in);background:var(--an-on);color:var(--an-bg)}
.wtc.gaveup .wtc-i{background:var(--an-pend);color:var(--an-need-ink)}
.wtc-n{display:inline-flex;gap:4px}
.wtc-n i{padding:2px 7px;border-radius:999px;font:var(--an-font-badge);font-style:normal}
.wtc-n .g{color:var(--an-on);background:color-mix(in srgb,var(--an-on) 14%,transparent)}
.wtc-n .s{color:var(--an-sx-soft2);background:var(--an-sx-fill)}
.wtc-n .r{color:var(--an-sel);background:color-mix(in srgb,var(--an-sel) 18%,transparent)}
/* a narrow chat wraps the folded line and drops the row's time column */
@media (max-width:600px){.wtc{flex-wrap:wrap;padding-block:6px;border-radius:var(--an-radius-side);--an-r:var(--an-radius-side)}.tm{width:auto}}
@media (pointer:coarse){.raw,.fold,.open-run{min-height:40px}}
@media (prefers-reduced-motion:reduce){.waiting .wt-ic :deep(svg),.state.go i,.seg i.run::after,.si.run .arc{animation:none}.seg i.run::after{display:none}}
</style>
