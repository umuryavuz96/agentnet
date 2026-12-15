<script setup lang="ts">
// One commit, read only: "#/commit?repo=<abs path>&sha=<sha>". Data: GET v1/panel/commits/:sha (src/net/commits.ts), which
// answers only for a repository that the commit index names. The diff lines are typed and coloured as the other previews do.
import BasePage from "../next/pagekit/BasePage.vue";
import { computed, ref, watch } from "vue";
import { parseDiff } from "../adopt";
import { route } from "../router";
import { api } from "../ui/api";

interface Commit { sha: string; subject: string; body: string; author: string; date: string; repo: string; branch: string; mergedAs: string | null; files: { path: string; add: number | null; del: number | null }[]; filesChanged: number; insertions: number; deletions: number; diff: string; truncated: boolean }
const commit = ref<Commit | null>(null), err = ref("");
const lines = computed(() => parseDiff(commit.value?.diff));
const key = computed(() => (route.value.page === "commit" ? `${route.value.query.sha ?? ""}?repo=${encodeURIComponent(route.value.query.repo ?? "")}` : null));
let asked: string | null = null;
watch(key, async (k) => {
  if (k === null) return; // leaving the page: keep what is on screen while it fades
  asked = k; commit.value = null; err.value = "";
  const [sha, search] = k.split("?");
  if (!sha) { err.value = "Open a commit from its link: this page needs a commit id."; return; } // no id: ask the server nothing
  try {
    const got = await api<Commit>(`v1/panel/commits/${encodeURIComponent(sha!)}?${search}`);
    if (asked === k) commit.value = got;
  } catch (e) {
    const m = (e as Error).message;
    if (asked === k) err.value = /^no such/.test(m) ? "Not found. No indexed repository has this commit." : m;
  }
}, { immediate: true });
const repoName = (p: string) => p.split("/").filter(Boolean).pop() ?? p;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
</script>

<template>
  <BasePage class="cm" title="Commit">
    <p v-if="err" class="cm-msg" role="alert">{{ err }}</p>
    <p v-else-if="!commit" class="cm-msg" role="status">Reading the commit…</p>
    <div v-else class="cm-cols">
      <div class="cm-side">
        <section class="sx-card cm-pad" aria-label="Commit">
          <h2>{{ commit.subject }}</h2>
          <dl>
            <dt>Repository</dt><dd :title="commit.repo">{{ repoName(commit.repo) }}</dd>
            <dt>Branch</dt><dd class="mono">{{ commit.branch || "none" }}</dd>
            <dt>Commit</dt><dd class="mono">{{ commit.sha }}</dd>
            <template v-if="commit.mergedAs"><dt>Merged as</dt><dd class="mono">{{ commit.mergedAs }}</dd></template>
            <dt>Author</dt><dd>{{ commit.author }}</dd>
            <dt>Date</dt><dd>{{ when(commit.date) }}</dd>
          </dl>
          <pre v-if="commit.body" class="cm-body">{{ commit.body }}</pre>
        </section>
        <section class="sx-card cm-pad" aria-label="Changed files">
          <h3>{{ commit.filesChanged }} changed {{ commit.filesChanged === 1 ? "file" : "files" }} <span class="add">+{{ commit.insertions }}</span> <span class="del">−{{ commit.deletions }}</span></h3>
          <ul>
            <li v-for="f in commit.files" :key="f.path">
              <span class="p mono">{{ f.path }}</span>
              <span v-if="f.add === null" class="n">binary</span>
              <span v-else class="n mono"><span class="add">+{{ f.add }}</span> <span class="del">−{{ f.del }}</span></span>
            </li>
          </ul>
          <p v-if="commit.filesChanged > commit.files.length" class="cm-note">{{ commit.filesChanged - commit.files.length }} more files</p>
        </section>
      </div>
      <div class="sx-card cm-diffbox">
        <p v-if="commit.truncated" class="cm-note cm-cut">The diff is too long. This page shows its first part.</p>
        <p v-if="!lines.length" class="cm-note cm-cut">This commit changes no lines.</p>
        <pre v-else class="cm-diff" tabindex="0" aria-label="Diff"><span v-for="(l, i) in lines" :key="i" :class="l.s.startsWith('diff --git') ? 'file' : l.t">{{ l.s || " " }}
</span></pre>
      </div>
    </div>
  </BasePage>
</template>

<style scoped>
.cm{font-family:var(--an-sans);color:var(--an-ink)}
.cm-msg{margin:0;padding:40px 16px;text-align:center;font:var(--an-font-sx-v);color:var(--an-sx-soft);overflow-wrap:anywhere}
.cm-cols{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,480px) minmax(0,1fr);grid-template-rows:minmax(0,1fr);gap:16px}
.cm-side{display:flex;flex-direction:column;gap:16px;min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain}
.cm-side>section{flex:none}
.cm-pad{gap:10px;padding:16px}
h2,h3{margin:0;font:var(--an-font-sx-h);overflow-wrap:anywhere}
dl{display:grid;grid-template-columns:84px minmax(0,1fr);gap:6px 12px;margin:0;font:var(--an-font-sx-v)}
dt{color:var(--an-sx-soft)}dd{margin:0;overflow-wrap:anywhere}
.cm .mono{font:var(--an-font-sx-mono)}
.cm-body{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--an-font-sx-mono);line-height:1.6}
ul{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}
li{display:flex;align-items:baseline;gap:12px;min-width:0}
li .p{flex:1;min-width:0;overflow-wrap:anywhere}
li .n{flex:none;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.add{color:var(--on)}.del{color:var(--bad)}
.cm-diffbox{min-height:0;overflow:hidden}
.cm-note{margin:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.cm-cut{padding:10px 14px}
.cm-diff{flex:1;min-height:0;margin:0;padding:10px 0;overflow:auto;font:12px/1.5 var(--an-mono)}
.cm-diff span{display:block;width:max-content;min-width:100%;padding:0 14px;white-space:pre}
.cm-diff .add{background:var(--on-bg);color:color-mix(in srgb,var(--on) 60%,var(--ink))}
.cm-diff .del{background:var(--bad-bg);color:color-mix(in srgb,var(--bad) 60%,var(--ink))}
.cm-diff .hunk{color:var(--lock)}
.cm-diff .meta{color:var(--muted)}
.cm-diff .file{margin-top:12px;font-weight:700}
.cm-diff:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
/* narrow: one column that scrolls; a long diff line still scrolls inside its own box */
@media (max-width:1100px){
  .cm-cols{display:flex;flex-direction:column;overflow:auto;overscroll-behavior:contain}
  .cm-side{flex:none;overflow:visible}
  .cm-diffbox{flex:none}
  .cm-diff{flex:none}
}
</style>
