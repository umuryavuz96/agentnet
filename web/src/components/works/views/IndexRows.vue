<script setup lang="ts">
// One index tab of a work G<n> (works/goalPanel.ts): its rows from the work index, newest first, 50 at a time. A row draws by its
// kind: a screen as a picture, a commit with its files, a test with its counts, a review with its findings and comments, a draft
// as a link to it. A kind with no part of its own draws its key. The tab's count is the server's.
import { computed, ref } from "vue";
import Tile from "../Tile.vue";
import ScreensView from "./ScreensView.vue";
import Chip from "../../chat/Chip.vue";
import FocusView from "../../chat/FocusView.vue";
import { usePicFocus } from "../../chat/picFocus";
import { moreRows, tabRows, type ArtifactRow } from "../../../works/goalPanel";
import { openWork } from "../../../works/panel";
import { lastWord } from "../../../works/view";

const props = defineProps<{ goal: number; tab: string; label: string }>();
const t = computed(() => tabRows(props.goal, props.tab));
const busy = ref(false);
const pf = usePicFocus(); // a picture opens large in place, as in the chat
async function more() { busy.value = true; try { await moreRows(props.goal, props.tab); } finally { busy.value = false; } }

const s = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" ? v : null);
const base = (p: string) => p.split("/").pop() ?? p;
/** "https://github.com/o/r/pull/13" → "PR #13"; any other link keeps its last part */
const prOf = (u: string) => { const m = /\/pull\/(\d+)\/?$/.exec(u); return m ? `PR #${m[1]}` : base(u); };
const by = (r: ArtifactRow) => [r.agent, r.job != null ? `job ${r.job}${r.step != null ? `.${r.step}` : ""}` : null].filter(Boolean).join(" · ");
const url = (r: ArtifactRow) => s(r.view?.url);
const sha = (r: ArtifactRow) => (s(r.data.sha) ?? r.key.split("@").pop() ?? r.key).slice(0, 8);
const cfiles = (r: ArtifactRow) => (Array.isArray(r.data.files) ? (r.data.files as { path?: string; status?: string }[]).filter((f) => f.path) : []);
const testTone = (r: ArtifactRow) => (n(r.data.fail) ? "red" : n(r.data.pass) != null ? undefined : "grey");
const testWord = (r: ArtifactRow) => { const p = n(r.data.pass), f = n(r.data.fail); return p == null && f == null ? "no counts" : `${p ?? 0} pass · ${f ?? 0} fail`; };
const failed = (r: ArtifactRow) => (Array.isArray(r.data.failed) ? (r.data.failed as string[]) : []);
type Finding = { id: string; kind: string; text: string; file: string | null; line: number | null; comment: string | null };
const items = (r: ArtifactRow) => (Array.isArray(r.view?.items) ? (r.view!.items as Finding[]) : []);
const VERDICT: Record<string, string> = { approve: "Approve", changes: "Changes asked", comment: "Comment" };
const verdictTone = (v: string | null) => (v === "approve" ? undefined : v === "changes" ? "red" : "amber");
const open = ref<Record<number, boolean>>({});
const workOf = (r: ArtifactRow) => n(r.view?.work);
const text = (r: ArtifactRow) => s(r.data.text) ?? s(r.data.task) ?? s(r.data.name) ?? r.key;
const pics = computed(() => t.value.rows.filter((r) => url(r)));
const isPics = computed(() => props.tab === "design");
</script>

<template>
  <ScreensView v-if="tab === 'screens'" :goal="goal" :label="label" />
  <div v-else class="sk-grid ir" :data-tab="tab">
    <Tile :label="label" :count="t.count" :id="`goal-${tab}`">
      <div v-if="isPics" class="ir-shots">
        <figure v-for="r in t.rows" :key="r.id" :data-row="r.id">
          <a v-if="url(r)" :href="url(r)!" target="_blank" rel="noopener" role="button" aria-haspopup="dialog" @click="pf.open($event, url(r)!, s(r.view?.name) ?? r.key)"><img :src="url(r)!" :alt="s(r.view?.name) ?? base(r.key)" loading="lazy" /></a>
          <span v-else class="ir-gone">Picture not on disk</span>
          <figcaption class="sk-nm"><span class="mono" :title="r.key">{{ s(r.view?.name) ?? s(r.data.name) ?? base(r.key) }}</span><span>{{ by(r) || lastWord(r.at) }}</span></figcaption>
        </figure>
      </div>
      <ul v-else class="sk-ls">
        <li v-for="r in t.rows" :key="r.id" class="sk-nr" :data-row="r.id" :data-kind="r.kind">
          <template v-if="r.kind === 'commit'">
            <span class="ir-cm"><Chip tone="ref" icon="git-commit-horizontal" :text="sha(r)" /><b>{{ s(r.data.subject) ?? "Commit not found in git" }}</b></span>
            <span class="sk-nm"><span>{{ by(r) }}</span><span>{{ cfiles(r).length === 1 ? "1 file" : `${cfiles(r).length} files` }}</span><span>{{ lastWord(r.at) }}</span></span>
            <ul v-if="cfiles(r).length" class="ir-fl"><li v-for="f in cfiles(r)" :key="f.path"><i>{{ f.status }}</i> <span class="mono">{{ f.path }}</span></li></ul>
          </template>
          <template v-else-if="r.kind === 'test'">
            <span class="ir-cm"><span class="sk-st" :data-tone="testTone(r)"><i aria-hidden="true" />{{ testWord(r) }}</span><b class="mono">{{ s(r.data.command) ?? s(r.data.text) ?? r.key }}</b></span>
            <span class="sk-nm"><span v-if="s(r.data.runner)">{{ r.data.runner }}</span><span>{{ by(r) }}</span><span>{{ lastWord(r.at) }}</span></span>
            <ul v-if="failed(r).length" class="ir-fl bad"><li v-for="f in failed(r)" :key="f">{{ f }}</li></ul>
          </template>
          <template v-else-if="r.kind === 'file'">
            <span class="mono ir-path" :title="r.key">{{ r.key }}</span>
            <span class="sk-nm"><span v-if="r.data.created === true">new</span><span v-if="n(r.data.edits)">{{ r.data.edits }} edits</span><span>{{ by(r) }}</span><span>{{ lastWord(r.at) }}</span></span>
          </template>
          <template v-else-if="r.kind === 'review'">
            <button type="button" class="ir-rv" :aria-expanded="!!open[r.id]" @click="open = { ...open, [r.id]: !open[r.id] }">
              <b>{{ s(r.view?.title) ?? r.key }}</b>
              <span class="sk-nm"><span class="sk-st" :data-tone="verdictTone(s(r.view?.verdict))"><i aria-hidden="true" />{{ VERDICT[s(r.view?.verdict) ?? ""] ?? s(r.view?.status) ?? "open" }}</span>
                <span>{{ n(r.view?.findings) ?? 0 }} findings</span><span>{{ n(r.view?.comments) ?? 0 }} comments</span><span v-if="s(r.view?.pr)" class="mono" :title="s(r.view?.pr)!">{{ prOf(s(r.view?.pr)!) }}</span></span>
            </button>
            <ul v-if="open[r.id]" class="ir-fd">
              <li v-for="f in items(r)" :key="f.id"><span class="sk-nm"><span class="ir-k">{{ f.kind }}</span><span v-if="f.file" class="mono">{{ f.file }}<template v-if="f.line">:{{ f.line }}</template></span></span>
                <p>{{ f.text }}</p><p v-if="f.comment" class="ir-cmt">Comment: {{ f.comment }}</p></li>
              <li v-if="!items(r).length" class="sk-nil">No findings.</li>
              <li v-if="workOf(r) != null"><button type="button" class="sk-bn" @click="openWork(workOf(r)!, { deeper: true })">Open the review</button></li>
            </ul>
          </template>
          <template v-else-if="r.kind === 'draft' && workOf(r) != null">
            <button type="button" class="ir-rv" @click="openWork(workOf(r)!, { deeper: true })"><b>{{ s(r.view?.title) ?? r.key }}</b>
              <span class="sk-nm"><span>{{ s(r.view?.kind) }}</span><span>{{ s(r.view?.status) }}</span><span>{{ by(r) }}</span></span></button>
          </template>
          <template v-else-if="r.kind === 'object' && workOf(r) != null">
            <button type="button" class="ir-rv" @click="openWork(workOf(r)!, { deeper: true })"><b>Objects of work {{ workOf(r) }}, picture {{ n(r.view?.picture) }}</b><span class="sk-nm"><span>{{ by(r) }}</span></span></button>
          </template>
          <template v-else>
            <b class="ir-path">{{ text(r) }}</b>
            <span class="sk-nm"><span>{{ r.kind }}</span><span>{{ by(r) }}</span><span>{{ lastWord(r.at) }}</span></span>
          </template>
        </li>
      </ul>
      <p v-if="!t.rows.length" class="sk-nil">Nothing on this tab.</p>
      <div v-if="t.next" class="sk-acts"><button type="button" class="sk-bn" :aria-busy="busy" :disabled="busy" @click="more">Show older</button></div>
    </Tile>
    <p v-if="isPics && pics.length < t.rows.length" class="sk-nil">{{ t.rows.length - pics.length }} of these files are not on disk.</p>
    <FocusView v-if="pf.pic.value" :path="pf.pic.value.path" :image-src="pf.pic.value.src" :origin="pf.pic.value.origin" @close="pf.close" />
  </div>
</template>

<style scoped>
.mono{font-family:var(--mono)}
.ir-shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px}
.ir-shots figure{margin:0;display:flex;flex-direction:column;gap:4px;min-width:0}
.ir-shots img{display:block;width:100%;aspect-ratio:16/10;object-fit:cover;object-position:top;border-radius:8px;background:color-mix(in srgb,var(--ink) 8%,transparent)}
.ir-gone{display:grid;place-items:center;aspect-ratio:16/10;border-radius:8px;font-size:12px;color:var(--muted);background:color-mix(in srgb,var(--ink) 6%,transparent)}
.ir-shots figcaption{flex-direction:column;align-items:flex-start;gap:0;min-width:0}
.ir-shots figcaption > *{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ir-cm{display:flex;align-items:flex-start;gap:8px;min-width:0}
.ir-cm > :first-child{flex:none;white-space:nowrap}
.ir-cm b{min-width:0;overflow-wrap:anywhere}
.ir-path{font-size:13px;line-height:19px;color:var(--ink);overflow-wrap:anywhere}
.ir-fl{margin:0;padding-left:18px;font-size:12.5px;line-height:19px;color:color-mix(in srgb,var(--ink) 82%,transparent);overflow-wrap:anywhere}
.ir-fl i{font:600 11px var(--mono);font-style:normal;color:var(--muted)}
.ir-fl.bad{color:var(--bad)}
.ir-rv{all:unset;display:flex;flex-direction:column;gap:7px;min-width:0;cursor:pointer;border-radius:6px}
.ir-rv:hover b{text-decoration:underline}
.ir-rv:focus-visible{outline:2px solid var(--sel);outline-offset:3px}
.ir-fd{display:flex;flex-direction:column;gap:10px;margin:0;padding:0 0 0 12px;list-style:none;border-left:2px solid color-mix(in srgb,var(--ink) 14%,transparent)}
.ir-fd p{margin:2px 0 0;font-size:13.5px;line-height:20px;color:var(--ink);overflow-wrap:anywhere}
.ir-fd .ir-cmt{color:var(--pend)}
.ir-k{font-weight:600;text-transform:capitalize}
.sk-nm{flex-wrap:wrap;row-gap:2px}
</style>
