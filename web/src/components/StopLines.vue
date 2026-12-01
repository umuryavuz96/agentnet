<script setup lang="ts">
// The owner's stop line per usage window: used %, the line, the reset time, and a stepper to move the line.
// Only the windows the plan has (week only when the plan has no 5-hour window). GET/PUT v1/panel/stop-lines, root only.
// A temporary override (usage-limit.json) wins while it lasts; it is shown, and the saved lines apply after it ends.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import Icon from "../ui/Icon.vue";
import { api } from "../ui/api";

type Key = "five_hour" | "seven_day";
interface Win { key: string; pct: number; resetsAt: number | null }
interface Res {
  saved: Record<Key, number>; lines: Record<Key, number> & { source: "config" | "override"; override: { limit: number; until: number; why: string } | null };
  windows: Win[]; stoppedBy: Key | null; plan: string | null; planWindows: Key[]; accountError: string | null; readAt?: number | null; min: number; max: number; error: string | null;
}
const d = ref<Res | null>(null), err = ref(""), draft = ref<Partial<Record<Key, number>>>({});
const state = ref<"idle" | "saving" | "saved" | "error">("idle");
const NAME: Record<Key, string> = { five_hour: "5 hours", seven_day: "Week" };

async function load() { try { d.value = await api<Res>("v1/panel/stop-lines"); err.value = ""; } catch (e) { err.value = (e as Error).message; } }
let t: ReturnType<typeof setInterval> | undefined;
onMounted(() => { void load(); t = setInterval(() => { if (state.value !== "saving") void load(); }, 60_000); });
onBeforeUnmount(() => clearInterval(t));

const cur = (k: Key) => draft.value[k] ?? d.value?.saved[k] ?? 95;
const dirty = computed(() => (Object.keys(draft.value) as Key[]).filter((k) => draft.value[k] !== d.value?.saved[k]));
function set(k: Key, v: number) {
  if (!d.value || !Number.isFinite(v)) return;
  draft.value = { ...draft.value, [k]: Math.min(d.value.max, Math.max(d.value.min, Math.round(v))) };
  if (state.value !== "saving") state.value = "idle";
}
async function save() {
  if (!dirty.value.length) return;
  state.value = "saving";
  try {
    d.value = await api<Res>("v1/panel/stop-lines", { method: "PUT", body: Object.fromEntries(dirty.value.map((k) => [k, draft.value[k]])) });
    draft.value = {}; state.value = "saved"; err.value = "";
  } catch (e) { state.value = "error"; err.value = (e as Error).message; }
}
const reset = () => { draft.value = {}; state.value = "idle"; };

/** Within a week: "Sun 00:40"; further out: "Sun 5 Dec 2027, 17:44". */
const at = (s: number | null) => {
  if (!s) return null;
  const x = new Date(s * 1000), far = s * 1000 - Date.now() > 6 * 86400_000;
  return x.toLocaleDateString("en-GB", far ? { weekday: "short", day: "numeric", month: "short", year: "numeric" } : { weekday: "short" }) + (far ? ", " : " ") + x.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
};
const rows = computed(() => (d.value?.planWindows ?? []).map((k) => {
  const w = d.value!.windows.find((x) => x.key === k) ?? null;
  return { k, name: NAME[k], used: w ? w.pct : null, resets: at(w?.resetsAt ?? null), live: d.value!.lines[k], stopped: d.value!.stoppedBy === k };
}));
const ov = computed(() => (d.value?.lines.source === "override" ? d.value.lines.override : null));
/** Why a window has no reading, else when the numbers were read. */
const reading = computed(() => d.value?.accountError ?? (d.value?.readAt ? `Read ${at(d.value.readAt)}.` : ""));
</script>

<template>
  <section class="uc sl" aria-label="Stop lines">
    <h2><Icon name="gauge" :size="16" />Stop lines<span class="sp" /><small v-if="d?.plan">{{ d.plan }} plan</small></h2>
    <p v-if="err && !d" class="rule">{{ err.includes("root") ? "Only the owner can see and set the stop lines." : `Stop lines not available (${err}).` }}</p>
    <template v-else-if="d">
      <div v-for="r in rows" :key="r.k" class="wr" :class="{ stop: r.stopped }">
        <div class="wh"><b>{{ r.name }}</b><span class="num">{{ r.used == null ? "no reading" : Math.round(r.used) + "% used" }}</span><span class="sp" /><small v-if="r.resets">resets {{ r.resets }}</small></div>
        <div class="mt" role="meter" :aria-label="`${r.name} window used`" :aria-valuenow="r.used == null ? undefined : Math.round(r.used)" aria-valuemin="0" aria-valuemax="100" :aria-valuetext="`${r.used == null ? 'no reading' : Math.round(r.used) + ' percent used'}, heavy work stops at ${r.live} percent`">
          <i :class="{ hot: r.stopped }" :style="{ width: Math.min(100, r.used ?? 0) + '%' }" />
          <span class="tk" :style="{ left: cur(r.k) + '%' }" />
        </div>
        <div class="ctl">
          <label :for="'sl-' + r.k">Stop heavy work at</label>
          <div class="step">
            <button type="button" :aria-label="`${r.name}: one point lower`" :disabled="cur(r.k) <= d.min" @click="set(r.k, cur(r.k) - 1)">−</button>
            <input :id="'sl-' + r.k" class="num" type="number" inputmode="numeric" :min="d.min" :max="d.max" step="1" :value="cur(r.k)" @change="set(r.k, Number(($event.target as HTMLInputElement).value))" />
            <button type="button" :aria-label="`${r.name}: one point higher`" :disabled="cur(r.k) >= d.max" @click="set(r.k, cur(r.k) + 1)">+</button>
          </div>
          <span class="pc">%</span>
          <span v-if="r.stopped" class="tag bad">stopped now</span>
          <span v-else-if="r.used != null" class="mu num">{{ Math.max(0, Math.round(cur(r.k) - r.used)) }} points left</span>
        </div>
      </div>
      <p v-if="reading" class="rule">{{ reading }}<template v-if="d.accountError && d.readAt"> Last reading {{ at(d.readAt) }}.</template></p>
      <p v-if="d.planWindows.length === 1" class="rule">This plan has no 5-hour window, so only the week has a line.</p>
      <p v-if="ov" class="rule warn"><b>Temporary line {{ ov.limit }}%</b> for both windows until {{ at(ov.until) }}<template v-if="ov.why">: {{ ov.why }}</template>. Your saved lines apply after that.</p>
      <div class="ft">
        <button type="button" class="pri" :disabled="!dirty.length || state === 'saving'" @click="save">{{ state === "saving" ? "Saving…" : "Save" }}</button>
        <button v-if="dirty.length" type="button" class="sec" :disabled="state === 'saving'" @click="reset">Undo</button>
        <span class="st" role="status" aria-live="polite">
          <template v-if="state === 'error'"><span class="bad">Not saved: {{ err }}</span></template>
          <template v-else-if="dirty.length">Unsaved change</template>
          <template v-else-if="state === 'saved'"><Icon name="check" :size="13" /> Saved</template>
          <template v-else>Range {{ d.min }}–{{ d.max }}%</template>
        </span>
      </div>
    </template>
    <p v-else class="rule">–</p>
  </section>
</template>

<style scoped>
.uc{display:grid;align-content:start;gap:12px;padding:18px 20px;border-radius:14px;background:var(--panel);box-shadow:inset 0 0 0 1px var(--line);min-width:0}
.uc h2{display:flex;gap:8px;align-items:center;margin:0;font:600 14px/1.3 var(--body)}
.uc h2 small{font-weight:400;color:var(--muted);font-size:13px}
.sp{flex:1}
.wr{display:grid;gap:8px}
.wh{display:flex;gap:10px;align-items:baseline;font-size:14px;min-width:0}.wh span{color:var(--muted)}.wh small{color:var(--muted);font-size:12px;white-space:nowrap}
.mt{position:relative;height:8px;border-radius:4px;background:var(--track)}
.mt i{position:absolute;inset:0 auto 0 0;border-radius:4px;background:var(--on);transition:width .45s cubic-bezier(.2,.8,.2,1)}.mt i.hot{background:var(--bad)}
.tk{position:absolute;top:-4px;bottom:-4px;width:2px;margin-left:-1px;background:var(--ink);transition:left .2s cubic-bezier(.2,.8,.2,1)}
.ctl{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:13px;color:var(--muted)}
.step{display:inline-grid;grid-template-columns:32px 52px 32px;border:1px solid var(--line);border-radius:9px;overflow:hidden;background:var(--track)}
.step button{border:0;background:transparent;color:var(--ink);font:600 16px/1 var(--body);min-height:32px;cursor:pointer}.step button:disabled{opacity:.35;cursor:default}
.step button:focus-visible,.step input:focus-visible{outline:2px solid var(--on);outline-offset:-2px}
.step input{width:100%;border:0;border-inline:1px solid var(--line);background:var(--panel);color:var(--ink);text-align:center;font:600 14px/1 var(--mono);-moz-appearance:textfield}
.step input::-webkit-inner-spin-button,.step input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.pc{color:var(--ink)}
.tag{padding:2px 8px;border-radius:6px;font:600 12px/1.4 var(--body)}.tag.bad{background:color-mix(in srgb,var(--bad) 16%,transparent);color:var(--bad)}
.mu{color:var(--muted);font-size:12px}
.rule{margin:0;color:var(--muted);font-size:13px;line-height:1.45}.rule b{color:var(--ink)}.rule.warn{color:var(--warn)}.rule.warn b{color:var(--warn)}
.ft{display:flex;gap:8px;align-items:center;padding-top:4px;border-top:1px solid var(--hair)}
.ft button{min-height:32px;padding:0 14px;border-radius:9px;font:600 13px/1 var(--body);cursor:pointer}
.pri{border:0;background:var(--ink);color:var(--panel)}.pri:disabled{opacity:.35;cursor:default}
.sec{border:1px solid var(--line);background:transparent;color:var(--ink)}
.ft button:focus-visible{outline:2px solid var(--on);outline-offset:2px}
.st{display:flex;gap:4px;align-items:center;color:var(--muted);font-size:12px;min-width:0}.bad{color:var(--bad)}
</style>
