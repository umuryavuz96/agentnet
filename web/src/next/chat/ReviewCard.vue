<script setup lang="ts">
// A review draft in a reply (design: Review): what, why, who, the findings with their ticks, then the owner's verdict
// (1 to 4 with the keyboard on the card) or a change in the owner's words. Either goes back to the agent as an answer, like
// a tapped question. The draft updates in place: a later version of the same pull request shows in the first card, and its
// own place holds one line. Once the agent says it is posted, or the owner skips it, the card folds to one line.
import { computed, inject, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import { agentHue } from "../../components/chat/agentHue";
import { parsePathRef, type Finding, type ReviewBlock, type Verdict } from "../../chatBlocks";
import { renderCell, renderLink } from "../../md";
import { linkMetaOf, linkVersion, wantLink } from "../../linkStore";
import { chatCtx } from "./ctx";
import { reviewCount, reviewReply, reviewSent, VERDICT_WORD, type ReviewView } from "./view";

const props = defineProps<{ block: ReviewBlock; /** this block's id */ qid?: string; tapped?: string; canSend?: boolean; /** the agent that wrote it */ from?: string }>();
const emit = defineEmits<{ answer: [q: { qid: string; title: string }, send: string]; pick: [text: string] }>();
const ctx = inject(chatCtx, null);
const view = computed<ReviewView>(() => ctx?.reviews.value.get(props.qid ?? "") ?? { card: true, home: props.qid ?? "", block: props.block, qid: props.qid ?? "", v: props.block.version ?? 1, was: null, tapped: props.tapped });
const b = computed(() => view.value.block);
const agent = computed(() => props.from ?? "the agent");

// the ticks start as the draft says; a new version starts over
const off = ref(new Set<number>());
watch(() => view.value.qid, () => { off.value = new Set((b.value.findings ?? []).flatMap((f, i) => (f.post === false ? [i] : []))); }, { immediate: true });
const tick = (i: number) => { if (!open.value) return; const s = new Set(off.value); if (!s.delete(i)) s.add(i); off.value = s; };

const sentNow = ref<string | null>(null); // where there is no id to answer, the pick goes as a message
const sent = computed(() => { const a = view.value.tapped ?? sentNow.value; return a == null ? null : reviewSent(a); });
const posted = computed(() => b.value.state === "posted");
const open = computed(() => !posted.value && !sent.value && !!props.canSend);

const links = computed(() => ({ of: linkMetaOf, version: linkVersion.value }));
const pr = computed(() => renderLink(b.value.pr, links.value));
watch(() => b.value.pr, (href) => { if (href.startsWith("https://")) void wantLink(href, props.from ?? "root"); }, { immediate: true });
const md = (s: string) => renderCell(s, {}, links.value);

const ACTS: (Verdict | "skip")[] = ["comment", "changes", "approve", "skip"];
const suggested = computed(() => b.value.suggested ?? "comment");
function send(act: Verdict | "skip" | { change: string }) {
  if (!open.value) return;
  const text = reviewReply(b.value, off.value, act);
  if (view.value.qid) return emit("answer", { qid: view.value.qid, title: `Review draft v${view.value.v} of ${b.value.pr}` }, text);
  sentNow.value = text; emit("pick", text);
}
const change = ref("");
function tell() { if (change.value.trim()) { send({ change: change.value }); change.value = ""; } }
function key(e: KeyboardEvent) {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input,textarea")) return;
  const act = ACTS[Number(e.key) - 1];
  if (act) { e.preventDefault(); send(act); }
}

const KIND = { bug: ["cx-bad", "Bug"], question: ["cx-info", "Question"], nit: ["cx-skip", "Nit"] } as const;
const DONE = { comment: ["cx-warn", "Commented"], changes: ["cx-bad", "Changes requested"], approve: ["cx-ok", "Approved"] } as const;
const ref0 = (f: Finding) => (f.file ? parsePathRef(f.line ? `${f.file}:${f.line}` : f.file) : null);
const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** The path as the chat's focus view reads it (AgentnetChatBody opens a `data-path`). */
const pathOf = (f: Finding) => { const r = ref0(f); return r ? r.path + (r.lines ? `:${r.lines}` : "") : undefined; };
const root = ref<HTMLElement | null>(null);
function toCard() {
  const list = root.value?.closest('[role="log"]') ?? document;
  list.querySelector(`[data-review="${CSS.escape(view.value.home)}"]`)?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
const plural = (n: number) => `${n} ${n === 1 ? "comment" : "comments"}`;
</script>

<template>
  <!-- a later version: the card up the chat has it -->
  <button v-if="!view.card" ref="root" type="button" class="mini" @click="toCard">
    <span class="k">{{ posted ? "Review posted" : "Review draft" }}</span><span v-if="!posted" class="v">v{{ view.v }}</span><span class="grow" />
    <span v-if="!posted">{{ plural(b.findings?.length ?? 0) }}<template v-if="view.was !== null">, was {{ view.was }}</template></span>
    <span v-else>Show</span>
  </button>

  <div v-else-if="posted" ref="root" class="done" :data-review="view.home">
    <p class="line">
      <Icon name="check" :size="15" class="ok" /><span>Review posted on</span>
      <!-- eslint-disable-next-line vue/no-v-html -- sanitized in md.ts -->
      <span v-if="pr" class="pr" v-html="pr" /><b v-else>{{ b.pr }}</b>
      <span :class="['cx-chip', DONE[b.verdict ?? 'comment'][0]]">{{ DONE[b.verdict ?? "comment"][1] }}</span>
      <span class="grow" /><time v-if="b.time">{{ b.time }}</time>
    </p>
    <p v-if="b.note || b.url" class="dl">{{ b.note }} <a v-if="b.url" :href="b.url" target="_blank" rel="noopener noreferrer">View on GitHub</a></p>
  </div>

  <div v-else-if="sent?.kind === 'skip'" ref="root" class="done" :data-review="view.home">
    <p class="line">
      <Icon name="check" :size="15" class="ok" /><span>Review skipped on</span>
      <!-- eslint-disable-next-line vue/no-v-html -- sanitized in md.ts -->
      <span v-if="pr" class="pr" v-html="pr" /><b v-else>{{ b.pr }}</b>
    </p>
  </div>

  <section v-else ref="root" class="rv" tabindex="-1" :data-review="view.home" :aria-label="`Review draft by ${agent}`" @keydown="key" @click.self="root?.focus()">
    <div class="hd">
      <span class="k">Review draft by</span><span class="agc" :style="{ '--h': agentHue(agent) }"><b>{{ agent }}</b></span>
      <span v-if="view.v > 1" class="v">v{{ view.v }}</span><span class="grow" /><span class="ns">Not posted</span>
    </div>
    <div class="top">
      <!-- eslint-disable-next-line vue/no-v-html -- sanitized in md.ts -->
      <div v-if="pr" class="pr" v-html="pr" /><div v-else class="k">{{ b.pr }}</div>
      <!-- eslint-disable-next-line vue/no-v-html -- sanitized in md.ts -->
      <h3 v-html="md(b.title ?? '')" />
    </div>
    <dl v-if="b.what || b.why || b.who?.length" class="f">
      <!-- eslint-disable vue/no-v-html -- sanitized in md.ts -->
      <template v-if="b.what"><dt>What</dt><dd v-html="md(b.what)" /></template>
      <template v-if="b.why"><dt>Why</dt><dd v-html="md(b.why)" /></template>
      <!-- eslint-enable vue/no-v-html -->
      <template v-if="b.who?.length"><dt>Who</dt><dd class="who"><span v-for="p in b.who" :key="p.name" class="p"><i :style="{ '--h': agentHue(p.name) }" aria-hidden="true">{{ p.name.slice(0, 1).toUpperCase() }}</i>{{ p.name }} {{ p.note }}</span></dd></template>
    </dl>
    <div class="sec"><span class="k">Findings</span><span class="n">{{ reviewCount(b, off) }}</span></div>
    <ul v-if="b.findings?.length" class="cs">
      <li v-for="(f, i) in b.findings" :key="i" :class="{ off: off.has(i) }">
        <button type="button" class="ck" role="checkbox" :aria-checked="!off.has(i)" :aria-label="`Post comment ${i + 1}`" :disabled="!open" @click="tick(i)"><Icon v-if="!off.has(i)" name="check" :size="11" /></button>
        <div class="cb">
          <div class="ch">
            <button v-if="pathOf(f)" type="button" class="cx-chip cx-ref" :data-path="pathOf(f)" :aria-label="`Open ${f.file}${f.line ? ' at line ' + f.line : ''}`"><Icon name="file-text" :size="13" /><b>{{ base(f.file!) }}<i v-if="f.line">:{{ f.line }}</i></b></button>
            <span v-else-if="f.file" class="path">{{ f.file }}<template v-if="f.line">:{{ f.line }}</template></span>
            <span :class="['cx-chip', KIND[f.kind][0]]">{{ KIND[f.kind][1] }}</span>
          </div>
          <!-- eslint-disable-next-line vue/no-v-html -- sanitized in md.ts -->
          <p v-html="md(f.text)" />
        </div>
      </li>
    </ul>
    <div v-if="open" class="ft">
      <span class="k">Verdict</span>
      <div class="acts" role="group" aria-label="Verdict">
        <button v-for="(a, n) in ACTS" :key="a" type="button" :class="['o', { sug: a === suggested, ghost: a === 'skip' }]" :aria-keyshortcuts="String(n + 1)" @click="send(a)">
          <span class="num" aria-hidden="true">{{ n + 1 }}</span><b>{{ a === "skip" ? "Skip" : VERDICT_WORD[a] }}</b>
        </button>
      </div>
      <form class="in" @submit.prevent="tell">
        <input v-model="change" type="text" maxlength="1500" :placeholder="`Or tell ${agent} what to change`" :aria-label="`Tell ${agent} what to change`" />
        <button type="submit" aria-label="Send the change" :disabled="!change.trim()"><Icon name="arrow-up" :size="15" /></button>
      </form>
    </div>
    <div v-else-if="sent?.kind === 'change'" class="ft">
      <p class="you">{{ sent.text }}</p>
      <p class="wait"><i aria-hidden="true" />Updating the draft</p>
    </div>
    <p v-else-if="sent?.kind === 'verdict'" class="line sent"><Icon name="check" :size="15" class="ok" /><span>Your verdict</span><b>{{ sent.word }}</b></p>
  </section>
</template>

<style scoped>
.rv{display:flex;flex-direction:column;gap:16px;min-width:0;padding:16px;border-radius:var(--an-radius-stack);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge);font:var(--an-font-sx-v);overflow-wrap:anywhere}
.rv:focus-visible{outline:2px solid var(--an-sel);outline-offset:1px}
p,h3,dl,dd,ul{margin:0;padding:0}
.hd,.sec{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.sec{align-items:baseline;margin-bottom:-8px}
.agc{padding:0 8px}
.grow{flex:1}
.k,dt{font:var(--an-font-sx-lbl);color:var(--an-sx-soft)}
.v{padding:2px 6px;border-radius:999px;background:var(--an-sx-fill);font:var(--an-font-meta);color:var(--an-ink)}
.ns{font:var(--an-font-sx-lbl);color:var(--an-pend)}
.top{display:flex;flex-direction:column;align-items:flex-start;gap:8px;min-width:0}
.pr{min-width:0;max-width:100%}
.pr :deep(.cx-chip){top:0;margin:0}
.pr :deep(.cx-lt){display:none}
h3{font:var(--an-font-reading-title);color:var(--an-ink)}
.f{display:grid;grid-template-columns:56px minmax(0,1fr);gap:10px 12px;align-items:baseline;font:var(--an-font-reading)}
.who{display:flex;flex-wrap:wrap;gap:6px 14px}
.p{display:inline-flex;align-items:center;gap:6px;min-width:0}
.p i{display:grid;flex:none;place-items:center;width:20px;height:20px;border-radius:50%;background:hsl(var(--h) var(--an-hue-s) var(--an-hue-l));color:var(--an-bg);font:var(--an-font-badge);font-style:normal}
.n{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.cs{list-style:none;border-radius:var(--an-radius-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.cs li{display:flex;gap:12px;padding:12px 14px}
.cs li + li{border-top:1px solid var(--an-sx-rule)}
.ck{position:relative;display:grid;flex:none;place-items:center;width:16px;height:16px;margin-top:2px;padding:0;border:1.5px solid color-mix(in srgb,var(--an-ink) 35%,transparent);border-radius:5px;background:none;cursor:pointer}
.ck::after{content:"";position:absolute;inset:-12px -8px} /* a finger's room around the small box */
.ck[aria-checked="true"]{border-color:var(--an-on);background:var(--an-on);color:var(--an-bg)}
.ck:disabled{cursor:default}
.cb{display:flex;flex:1;flex-direction:column;gap:6px;min-width:0}
.ch{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.ch .cx-chip{top:0;margin:0}
.path{font:var(--an-font-sx-mono);color:var(--an-sx-soft)}
.cb p{font:var(--an-font-reading)}
.off .cb{opacity:.45}
.off .cb p{text-decoration:line-through}
.rv :deep(code){padding:1px 5px;border-radius:5px;background:var(--an-sx-fill);font:var(--an-font-sx-mono)}
.ft{display:flex;flex-direction:column;gap:8px}
.acts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,128px),1fr));gap:8px}
.o{display:flex;align-items:center;gap:10px;min-height:38px;padding:6px 12px;border:0;border-radius:var(--an-radius-tool);background:var(--an-sx-fill);color:var(--an-ink);text-align:left;cursor:pointer;transition:transform var(--an-dur-hover) var(--an-ease-hover)}
.o b{min-width:0;font:var(--an-font-sx-kb)}
.o:active{transform:scale(.985)}
.o.ghost{background:none;box-shadow:inset 0 0 0 1px var(--an-sx-edge-2)}
.o.sug{background:var(--an-sx-fill-hover);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-ink) 45%,transparent)}
@media (hover:hover) and (pointer:fine){.o:hover{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-ink) 55%,transparent);transform:translateY(-1px)}.o:active{transform:scale(.985)}}
.num{flex:none;font:var(--an-font-meta);color:var(--an-sx-soft)}
.in{display:flex;align-items:center;gap:8px;min-height:44px;margin-top:4px;padding:0 6px 0 16px;border-radius:999px;background:var(--an-bg);box-shadow:inset 0 0 0 1px var(--an-sx-edge-2)}
.in:focus-within{box-shadow:inset 0 0 0 1px var(--an-sel)}
.in input{flex:1;min-width:0;padding:0;border:0;background:none;color:var(--an-ink);font:var(--an-font-reading)}
.in input:focus{outline:none}
.in input::placeholder{color:var(--an-muted)}
.in button{display:grid;flex:none;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:var(--an-ink);color:var(--an-bg);cursor:pointer}
.in button:disabled{background:var(--an-sx-fill);color:var(--an-muted);cursor:default}
@media (pointer:coarse){.o{min-height:44px}}
.you{align-self:flex-end;max-width:85%;padding:10px 14px;border-radius:var(--an-radius-map-card);background:color-mix(in srgb,var(--an-sel) 22%,var(--an-sx-card));font:var(--an-font-reading);white-space:pre-wrap}
.wait{display:flex;align-items:center;gap:8px;color:var(--an-sx-soft)}
.wait i{flex:none;width:6px;height:6px;border-radius:50%;background:var(--an-pend)}
.line{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}
.line .cx-chip{top:0;margin:0}
.ok{flex:none;color:var(--an-on)}
.done{display:flex;flex-direction:column;gap:6px;min-width:0;font:var(--an-font-reading);overflow-wrap:anywhere}
.done time{font:var(--an-font-meta);color:var(--an-muted)}
.dl{padding-left:23px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.dl a{color:var(--an-sel)}
.mini{display:flex;flex-wrap:wrap;align-items:center;gap:8px;width:100%;min-height:40px;padding:6px 14px;border:0;border-radius:var(--an-radius-tool);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge);color:var(--an-sx-soft);font:var(--an-font-sx-sub);text-align:left;cursor:pointer}
</style>
