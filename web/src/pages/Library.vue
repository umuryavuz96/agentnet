<script setup lang="ts">
// Library (design boards Library, LibraryStates): the skills and prompts of the account in two panes. At the left the
// index: one search, kind tabs, source chips, one row each. At the right the card of the picked item: a prompt is a form
// with {blanks}, a skill shows where it comes from. Data: GET v1/panel/library; figures and search: next/pagekit/library.ts.
import BasePage from "../next/pagekit/BasePage.vue";
import { setScope } from "../works/panel";
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { api, toast } from "../ui/api";
import Icon from "../ui/Icon.vue";
import { directorName } from "../director";
import { draftOf } from "../next/chat/drafts";
import { route, toHash } from "../router";
import { shortDate } from "../next/pagekit/brains";
import { KINDS, chatText, cleanValue, counts, fill, kindLabel, sourceChips, sourceKey, useValues, filterItems, hue, itemsOf, marks, mention, openFields, parts, preview, tokens, type FieldKind, type Item, type Kind, type Source, type Use } from "../next/pagekit/library";
import { lib, loadLibrary } from "../next/pagekit/libraryStore";
import { vMore } from "../next/pagekit/more";

const q = ref(""), kind = ref<Kind>("all"), source = ref<Source>("all");
const items = computed(() => (lib.data ? itemsOf(lib.data) : []));
const rows = computed(() => filterItems(items.value, { q: q.value, kind: kind.value, source: source.value }));
const tally = computed(() => counts(items.value, { q: q.value, kind: kind.value, source: source.value }));
const groups = computed(() => {
  const p = rows.value.filter((i) => i.kind === "prompt"), s = rows.value.filter((i) => i.kind === "skill");
  return [{ title: "Prompts", rows: p }, { title: "Skills", rows: s }].filter((g) => g.rows.length);
});
const chips = computed(() => sourceChips(items.value));
const host = location.hostname || "agentnet";

// the picked item: the address keeps it (#/library?item=p3), else the first row
const want = computed(() => route.value.query.item ?? "");
const sel = computed(() => rows.value.find((i) => i.key === want.value) ?? rows.value[0] ?? null);
function pick(i: Item | null) {
  route.value = { page: "library", query: i ? { item: i.key } : {} };
  history.replaceState(null, "", toHash(route.value));
}
const vals = reactive<Record<string, string>>({});
type Meta = Record<string, { kind: FieldKind; options: string; help: string }>;
const editing = ref<null | { id: number | null; name: string; handle: string; category: string; text: string; meta: Meta }>(null), saving = ref(false), formErr = ref("");
watch(() => sel.value?.key, () => { for (const k of Object.keys(vals)) delete vals[k]; editing.value = null; importing.value = null; active.value = ""; void nextTick(() => document.querySelector(".lb .list .cur")?.scrollIntoView({ block: "nearest" })); });

onMounted(loadLibrary);

// ---- the search box: Up and Down move, Return uses, Esc clears ----
function key(e: KeyboardEvent) {
  const at = rows.value.findIndex((i) => i.key === sel.value?.key);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const to = rows.value[Math.max(0, Math.min(rows.value.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
    if (to) pick(to);
  } else if (e.key === "Enter" && sel.value) { e.preventDefault(); useInChat(sel.value); }
  else if (e.key === "Escape" && q.value) { e.preventDefault(); q.value = ""; }
}
const search = ref<HTMLInputElement | null>(null);
const focusFind = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === "f") { e.preventDefault(); search.value?.focus(); } };
onMounted(() => addEventListener("keydown", focusFind));
onBeforeUnmount(() => removeEventListener("keydown", focusFind));

// ---- the card ----
const prompt = computed(() => sel.value?.prompt ?? null);
const skill = computed(() => sel.value?.skill ?? null);
const text = computed(() => (sel.value ? chatText(sel.value, vals) : ""));
const sentence = computed(() => (prompt.value ? parts(prompt.value.text) : []));
const shown = computed(() => (prompt.value ? preview(prompt.value.text, vals) : []));
const filled = computed(() => (prompt.value?.fields ?? []).filter((f) => vals[f.name]?.trim() || f.def).length);
const open = computed(() => (prompt.value ? openFields(prompt.value.text, vals) : []));
const dateOf = (ms: number) => shortDate(new Date(ms).toISOString().slice(0, 10));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const where = (i: Item) => (i.source === "mine" ? "Mine" : i.plugin ?? "Plugin");
const srcIcon = (i: Item) => (i.source === "mine" ? "user" : i.source === "project" ? "folder" : "plug");
const active = ref("");
const fieldOf = (name: string) => prompt.value?.fields.find((f) => f.name === name);
const kindOf = (name: string): FieldKind => fieldOf(name)?.kind ?? "text";
const setVal = (name: string, v: string) => { vals[name] = cleanValue(kindOf(name), v); };
const clock = (ms: number) => `${dateOf(ms)} ${new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
const useText = (u: Use) => Object.entries(u.values);
function apply(u: Use) { for (const k of Object.keys(vals)) delete vals[k]; Object.assign(vals, useValues(u, prompt.value?.fields ?? [])); }
const last = computed(() => prompt.value?.last_uses[0] ?? null);
const width = (f: string, def: string | null) => Math.max(4, (vals[f] || def || f).length + 1) + "ch";

async function copy() {
  const t = text.value;
  try { await navigator.clipboard.writeText(t); } catch {
    const a = document.createElement("textarea"); a.value = t; a.style.position = "fixed"; a.style.opacity = "0"; document.body.append(a); a.select(); document.execCommand("copy"); a.remove();
  }
  toast(skill.value ? `Copied ${mention(sel.value!)}` : "Copied the prompt");
}
/** Put the text in the director's message box and open that chat. An open blank goes in as {name}. */
function useInChat(i: Item) {
  const t = chatText(i, i === sel.value ? vals : {});
  const d = draftOf(directorName() ?? "root");
  d.value = d.value.trim() ? d.value.replace(/\s+$/, "") + "\n" + t : t;
  if (i.prompt) void api(`v1/panel/library/prompts/${i.prompt.id}/use`, { method: "POST", body: { who: directorName() ?? "root", values: i === sel.value ? { ...vals } : {} } }).then(loadLibrary).catch(() => {});
  const chat = directorName();
  if (chat) setScope(chat);
  location.hash = chat ? `#/home?chat=${encodeURIComponent(chat)}&work=home` : "#/home";
}

// ---- add, change, delete a prompt ----
const blank = () => ({ id: null as number | null, name: q.value.trim() && !rows.value.length ? q.value.trim() : "", handle: "", category: "", text: "", meta: {} as Meta });
function edit(i: Item | null) {
  formErr.value = ""; importing.value = null;
  editing.value = i?.prompt ? { id: i.prompt.id, name: i.prompt.name, handle: i.prompt.handle, category: i.prompt.category, text: i.prompt.text,
    meta: Object.fromEntries(i.prompt.fields.map((f) => [f.name, { kind: f.kind, options: f.options.join(", "), help: f.help }])) } : blank();
}
const metaOf = (name: string) => (editing.value!.meta[name] ??= { kind: "text", options: "", help: "" });
const KIND_OPTS: readonly (readonly [FieldKind, string])[] = [["text", "Text"], ["choice", "Choice"], ["number", "Number"]];
const found = computed(() => (editing.value ? parts(editing.value.text).filter((p) => "field" in p) as { field: string; def: string | null }[] : []));
async function save() {
  const e = editing.value; if (!e || saving.value) return;
  saving.value = true; formErr.value = "";
  try {
    const fieldMeta = Object.fromEntries(found.value.map((f) => [f.field, metaOf(f.field)]).map(([n, m]) => [n, { kind: (m as Meta[string]).kind, options: (m as Meta[string]).options.split(",").map((o) => o.trim()).filter(Boolean), help: (m as Meta[string]).help }]));
    const body = { name: e.name, handle: e.handle || undefined, category: e.category, text: e.text, fieldMeta };
    const r = await api<{ id: number }>(e.id == null ? "v1/panel/library/prompts" : `v1/panel/library/prompts/${e.id}`, { method: e.id == null ? "POST" : "PUT", body });
    await loadLibrary(); editing.value = null; q.value = ""; kind.value = "all"; source.value = "all";
    await nextTick(); pick(itemsOf(lib.data!).find((i) => i.key === "p" + r.id) ?? null);
    toast(e.id == null ? "Prompt saved" : "Prompt changed");
  } catch (x) { formErr.value = (x as Error).message; } finally { saving.value = false; }
}
async function remove() {
  const e = editing.value; if (!e || e.id == null || !confirm(`Delete the prompt "${e.name}"?`)) return;
  try { await api(`v1/panel/library/prompts/${e.id}`, { method: "DELETE" }); await loadLibrary(); editing.value = null; pick(null); toast("Prompt deleted"); } catch (x) { formErr.value = (x as Error).message; }
}
// ---- Import skills: a project folder whose .claude/skills the library also lists ----
const importing = ref<null | { path: string }>(null), importErr = ref(""), importBusy = ref(false);
function openImport() { editing.value = null; importErr.value = ""; importing.value = { path: "" }; }
async function runImport() {
  const m = importing.value; if (!m || importBusy.value) return;
  importBusy.value = true; importErr.value = "";
  try {
    const r = await api<{ name: string; count: number }>("v1/panel/library/sources", { method: "POST", body: { path: m.path.trim() } });
    await loadLibrary(); importing.value = null; q.value = ""; kind.value = "all"; source.value = "project:" + r.name;
    toast(`Imported ${plural(r.count, "skill")} from ${r.name}`);
  } catch (x) { importErr.value = (x as Error).message; } finally { importBusy.value = false; }
}
const filtered = computed(() => !!q.value.trim() || kind.value !== "all" || source.value !== "all");
function reset() { q.value = ""; kind.value = "all"; source.value = "all"; }
const tint = (w: string) => ({ "--th": hue(w) });
</script>

<template>
  <BasePage class="lb" title="Library">
    <template #head>
<span class="acct"><i class="dot" />Your account<span class="d">· on {{ host }}</span></span>
    </template>
    <template #actions>
<button type="button" class="sx-b" @click="openImport"><Icon name="download" :size="14" />Import skills</button><button type="button" class="sx-b pri" @click="edit(null)"><Icon name="plus" :size="14" />New prompt</button>
    </template>

    <div v-if="lib.err" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">Could not load the library: {{ lib.err }}</span><button type="button" class="sx-b" @click="loadLibrary">Retry</button></div>

    <p v-if="lib.loading" class="sx-card msg" role="status">Loading the library…</p>
    <div v-else-if="lib.data && !items.length" class="sx-card msg empty">
      <span class="big"><Icon name="library" :size="26" /></span>
      <b>Your library is empty</b>
      <span>Prompts you keep here follow you into every chat. Skills show up when they exist in your Claude folder.</span>
      <button type="button" class="sx-b pri" @click="edit(null)"><Icon name="plus" :size="14" />New prompt</button>
    </div>

    <div v-else-if="lib.data" class="card">
      <!-- the index -->
      <section class="idx" aria-label="Index">
        <label class="find" :class="{ on: !!q }">
          <Icon name="search" :size="16" />
          <input ref="search" v-model="q" type="text" placeholder="Search skills and prompts" aria-label="Search the library" spellcheck="false" autocomplete="off" @keydown="key" />
          <span v-if="q" class="of mono">{{ rows.length }} of {{ items.length }}</span>
          <button v-if="q" type="button" class="x" aria-label="Clear the search" @click="q = ''; search?.focus()"><Icon name="x" :size="12" /></button>
        </label>
        <div class="seg" role="tablist" aria-label="Kind">
          <button v-for="[k, n] in KINDS" :key="k" type="button" role="tab" :aria-selected="kind === k" :class="{ cur: kind === k }" @click="kind = k">{{ n }}<b>{{ tally.kind[k] }}</b></button>
        </div>
        <div class="chips" aria-label="Source">
          <button v-for="c in chips" :key="c.key" type="button" :class="{ cur: source === c.key }" :aria-pressed="source === c.key" @click="source = c.key"><Icon v-if="c.icon" :name="c.icon" :size="12" />{{ c.label }}<b v-if="c.key !== 'all'">{{ tally.source[c.key] ?? 0 }}</b></button>
        </div>
        <div v-more class="list" role="listbox" aria-label="Skills and prompts">
          <template v-for="g in groups" :key="g.title">
            <h2 v-if="kind === 'all'" class="gh">{{ g.title }} <b>{{ g.rows.length }}</b></h2>
            <button v-for="i in g.rows" :key="i.key" type="button" role="option" class="row" :class="[i.kind, { cur: sel?.key === i.key }]" :aria-selected="sel?.key === i.key" @click="pick(i)" @dblclick="useInChat(i)">
              <span class="tile"><Icon :name="i.kind === 'prompt' ? 'message-square-text' : 'book-open'" :size="15" /></span>
              <span class="tx">
                <span class="nm"><template v-for="(m, n) in marks(i.name, q)" :key="n"><mark v-if="m.hit">{{ m.t }}</mark><template v-else>{{ m.t }}</template></template></span>
                <span class="ds" data-clamp :title="i.desc"><template v-for="(m, n) in marks(i.desc || 'No description.', q)" :key="n"><mark v-if="m.hit">{{ m.t }}</mark><template v-else>{{ m.t }}</template></template></span>
              </span>
              <span class="rt">
                <span v-if="i.category" class="cat" :style="tint(i.category)">{{ i.category }}</span>
                <span class="src"><Icon :name="srcIcon(i)" :size="11" />{{ where(i) }}</span>
              </span>
            </button>
          </template>
          <div v-if="!rows.length" class="none">
            <span class="big"><Icon name="search" :size="20" /></span>
            <b>Nothing matches{{ q.trim() ? ` “${q.trim()}”` : "" }}</b>
            <span v-if="filtered">A filter may hide a hit.</span>
            <button v-if="filtered" type="button" class="sx-b" @click="reset">Show everything</button>
            <button v-if="q.trim()" type="button" class="sx-b" @click="edit(null)"><Icon name="plus" :size="13" />New prompt “{{ q.trim() }}”</button>
          </div>
        </div>
        <p class="hints"><Icon name="search" :size="13" />Search reads names, descriptions and prompt text<span class="sp" /><kbd>↑</kbd><kbd>↓</kbd>move <kbd>↵</kbd>use</p>
      </section>

      <!-- import skills -->
      <section v-if="importing" class="form imp" aria-label="Import skills">
        <div class="fgrid one">
          <h2 class="ih">Import skills</h2>
          <p class="d ip">Add a project folder. The skills in its <span class="mono">.claude/skills</span> show in the Library, with a chip for the folder. Skills stay read-only here.</p>
          <label class="f"><span>Folder, the full path</span><input v-model="importing.path" type="text" placeholder="/Users/you/projects/agentnet-web" spellcheck="false" autocomplete="off" @keydown.enter.prevent="runImport" /></label>
        </div>
        <p v-if="importErr" class="oops" role="alert"><Icon name="triangle-alert" :size="14" />{{ importErr }}</p>
        <footer class="foot"><span class="sp" /><button type="button" class="sx-b" @click="importing = null">Cancel</button><button type="button" class="sx-b pri" :disabled="importBusy || !importing.path.trim()" @click="runImport">Import</button></footer>
      </section>

      <!-- edit or add a prompt -->
      <section v-else-if="editing" class="form" aria-label="Prompt">
        <div class="fgrid">
          <label class="f"><span>Name</span><input v-model="editing.name" type="text" maxlength="80" placeholder="Review a pull request" /></label>
          <label class="f"><span>Handle in a chat</span><span class="hd"><i>$</i><input v-model="editing.handle" type="text" maxlength="40" :placeholder="'review-pr'" /></span></label>
          <label class="f tall"><span>Prompt text · {name} makes a field, {name=value} gives it a default</span><textarea v-model="editing.text" class="mono" placeholder="Review {pr} with a focus on {focus}." spellcheck="false" /></label>
          <label class="f"><span>Category</span><input v-model="editing.category" type="text" maxlength="24" placeholder="Review" /></label>
        </div>
        <div class="fnd"><span class="lab">Fields found</span><span v-if="!found.length" class="d">none yet</span><span v-for="(f, n) in found" :key="n" class="fchip mono">{{ f.field }}<small>{{ f.def ? "= " + f.def : "text" }}</small></span></div>
        <div v-if="found.length" class="fkinds">
          <div v-for="f in [...new Map(found.map((x) => [x.field, x])).values()]" :key="f.field" class="fk">
            <b class="mono">{{ f.field }}</b>
            <div class="kseg" role="group" :aria-label="'Kind of ' + f.field"><button v-for="[k, n] in KIND_OPTS" :key="k" type="button" :class="{ cur: metaOf(f.field).kind === k }" @click="metaOf(f.field).kind = k">{{ n }}</button></div>
            <input v-if="metaOf(f.field).kind === 'choice'" v-model="metaOf(f.field).options" type="text" class="fi" placeholder="security, speed, readability" :aria-label="'Choices of ' + f.field" />
            <input v-model="metaOf(f.field).help" type="text" class="fi" maxlength="200" placeholder="Help text, shown beside the field" :aria-label="'Help text of ' + f.field" />
          </div>
        </div>
        <p v-if="formErr" class="oops" role="alert"><Icon name="triangle-alert" :size="14" />{{ formErr }}</p>
        <footer class="foot">
          <button v-if="editing.id != null" type="button" class="sx-b dng" @click="remove"><Icon name="trash" :size="13" />Delete</button>
          <span class="mono d">~{{ tokens(editing.text) }} tokens</span><span class="sp" />
          <button type="button" class="sx-b" @click="editing = null">Cancel</button>
          <button type="button" class="sx-b pri" :disabled="saving || !editing.name.trim() || !editing.text.trim()" @click="save">Save</button>
        </footer>
      </section>

      <!-- the card of a prompt -->
      <template v-else-if="sel && prompt">
        <section class="det" :aria-label="'Prompt ' + sel.name">
          <div class="body">
            <header class="hd2">
              <span class="tile big"><Icon name="message-square-text" :size="20" /></span>
              <h2>{{ sel.name }}</h2>
              <span v-if="sel.category" class="cat" :style="tint(sel.category)">{{ sel.category }}</span>
              <span class="sp" />
              <span v-if="prompt.fields.length" class="prog"><i v-for="f in prompt.fields" :key="f.name" :class="{ on: vals[f.name]?.trim() || f.def }" />{{ filled }} of {{ prompt.fields.length }} filled</span>
              <button type="button" class="ic" aria-label="Edit the prompt" title="Edit" @click="edit(sel)"><Icon name="pen" :size="15" /></button>
            </header>
            <p class="meta"><span><Icon name="user" :size="12" />Mine, on your account</span><i>•</i><span class="mono">{{ mention(sel) }}</span><i>•</i><span>Edited {{ dateOf(prompt.edited) }}</span><i>•</i><span>Used {{ plural(prompt.uses, "time") }}</span></p>
            <h3 class="lab">Prompt · {{ prompt.fields.length ? "click a field to fill it, Tab goes to the next" : "no fields: it goes in as written" }}</h3>
            <p class="sentence"><template v-for="(p, n) in sentence" :key="n"><template v-if="'text' in p">{{ p.text }}</template><span v-else class="blank" :class="{ val: vals[p.field]?.trim() || p.def }"><input :value="vals[p.field] ?? ''" type="text" :inputmode="kindOf(p.field) === 'number' ? 'decimal' : undefined" :style="{ width: width(p.field, p.def) }" :placeholder="p.def ?? p.field" :aria-label="'Field ' + p.field" spellcheck="false" @input="setVal(p.field, ($event.target as HTMLInputElement).value)" @focus="active = p.field" /><small v-if="vals[p.field]?.trim() || p.def" class="mono">{{ p.field }}</small></span></template></p>
            <h3 class="lab">Preview · what the agent receives</h3>
            <p class="prev"><template v-for="(p, n) in shown" :key="n"><b v-if="p.kind === 'val'">{{ p.t }}</b><code v-else-if="p.kind === 'open'">{{ p.t }}</code><template v-else>{{ p.t }}</template></template></p>
            <p v-if="open.length" class="warn"><Icon name="circle-alert" :size="13" />An open field stays a blank in the message box. You can fill it there before you send.</p>
            <template v-if="prompt.last_uses.length">
              <h3 class="lab">Last uses · click one to fill the fields with its values</h3>
              <ul class="uses">
                <li v-for="(u, n) in prompt.last_uses" :key="n">
                  <i class="av" :style="tint(u.who)" aria-hidden="true" />
                  <b>{{ u.who }}</b><span class="d mono">{{ clock(u.at) }}</span>
                  <span class="uv"><template v-for="([k, v], m) in useText(u)" :key="k"><template v-if="m"> · </template><span class="d">{{ k }} </span><b>{{ v }}</b></template><span v-if="!useText(u).length" class="d">no values</span></span>
                  <button type="button" class="sx-b" @click="apply(u)">Use these values</button>
                </li>
              </ul>
            </template>
          </div>
          <footer class="foot"><span class="mono d">~{{ tokens(text) }} tokens</span><span class="sp" /><button type="button" class="sx-b" @click="copy"><Icon name="copy" :size="13" />Copy</button><button type="button" class="sx-b pri" @click="useInChat(sel)">Use in chat<Icon name="arrow-right" :size="13" /></button></footer>
        </section>
        <aside class="side" aria-label="Fields">
          <h3 class="lab">Fields</h3>
          <p v-if="!prompt.fields.length" class="d">This prompt has no fields.</p>
          <div v-for="f in prompt.fields" :key="f.name" class="fld" :class="{ on: !!vals[f.name]?.trim(), cur: active === f.name }">
            <div class="fh"><b class="mono">{{ f.name }}</b><span>{{ kindLabel(f) }}</span></div>
            <p v-if="f.help" class="fhelp">{{ f.help }}</p>
            <div v-if="f.kind === 'choice' && f.options.length" class="opts"><button v-for="o in f.options" :key="o" type="button" :class="{ cur: vals[f.name] === o }" @click="vals[f.name] = o; active = f.name">{{ o }}</button></div>
          </div>
          <h3 class="lab">Where it comes from</h3>
          <dl><dt>Owner</dt><dd>You, on your account</dd><dt>Servers</dt><dd>This server, {{ host }}</dd><dt>In a chat</dt><dd class="mono">{{ mention(sel) }}</dd><dt>Last used</dt><dd>{{ last ? `${last.who}, ${dateOf(last.at)}` : "never" }}</dd></dl>
        </aside>
      </template>

      <!-- the card of a skill -->
      <section v-else-if="sel && skill" class="det wide" :aria-label="'Skill ' + sel.name">
        <div class="body">
          <header class="hd2">
            <span class="tile big sk"><Icon name="book-open" :size="20" /></span>
            <h2>{{ sel.name }}</h2>
          </header>
          <p class="meta"><span><Icon :name="srcIcon(sel)" :size="12" />{{ sel.source === "mine" ? "Mine, on your account" : (sel.source === "project" ? "Project " : "Plugin ") + where(sel) }}</span><i>•</i><span class="mono">{{ mention(sel) }}</span><i>•</i><span>Also starts a message as /{{ sel.name }}</span></p>
          <div class="two">
            <div>
              <h3 class="lab">Description, from SKILL.md</h3>
              <p class="quote">{{ skill.description || "No description." }}</p>
              <h3 class="lab">When you use it</h3>
              <ol class="steps"><li>You put <code class="mono">{{ mention(sel) }}</code> in a message.</li><li>The agent gets your text and the line “Use the skill {{ sel.name }}”.</li><li>Claude Code loads SKILL.md and follows its steps before it changes code.</li><li>An agent can also load it alone, when a task matches the description.</li></ol>
            </div>
            <div>
              <h3 class="lab">Files in the folder</h3>
              <ul class="files"><li v-for="f in skill.files.slice(0, 8)" :key="f" class="mono"><Icon name="file-text" :size="13" />{{ f }}</li><li v-if="skill.files.length > 8" class="d">and {{ skill.files.length - 8 }} more</li></ul>
              <dl class="kv-stack"><dt>Path</dt><dd class="mono kv-wrap" :title="skill.path">{{ skill.path }}</dd></dl>
            </div>
          </div>
        </div>
        <footer class="foot"><span class="d">Skills are read-only here. Edit SKILL.md in its folder.</span><span class="sp" /><button type="button" class="sx-b cp" @click="copy"><Icon name="copy" :size="13" /><span class="cpt" data-clamp :title="`Copy ${mention(sel)}`">Copy {{ mention(sel) }}</span></button><button type="button" class="sx-b pri" @click="useInChat(sel)">Use in chat<Icon name="arrow-right" :size="13" /></button></footer>
      </section>
      <section v-else class="det wide"><p class="none"><b>Pick an item</b><span>Its card shows here.</span></p></section>
    </div>
  </BasePage>
</template>

<style scoped>
.lb{position:relative}
.acct{display:inline-flex;align-items:center;gap:8px;height:30px;padding:0 12px;border-radius:999px;background:var(--an-sx-fill);font:var(--an-font-sx-small);color:var(--an-ink)}
.acct .d{font-weight:400;color:var(--an-sx-soft)}
.dot{width:7px;height:7px;border-radius:50%;background:var(--an-on)}
.mono{font-family:var(--an-mono);font-variant-numeric:tabular-nums}
.d{color:var(--an-sx-soft)}
.sp{flex:1}
.msg{display:grid;justify-items:center;gap:8px;margin:0;padding:48px 16px;text-align:center;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.msg b{font:var(--an-font-sx-det);color:var(--an-ink)}
.big{display:grid;place-items:center;width:52px;height:52px;border-radius:16px;background:var(--an-sx-fill);color:var(--an-sx-soft)}
.card{flex:1;min-height:0;display:grid;grid-template-columns:minmax(420px,520px) minmax(0,1fr) 320px;border-radius:16px;background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge);overflow:hidden}
.card>.form{grid-column:2/4}
.card>.det.wide{grid-column:2/4}

/* the index */
.idx{display:flex;flex-direction:column;gap:12px;min-width:0;min-height:0;padding:16px 16px 0;border-right:1px solid var(--an-sx-rule)}
.find{display:flex;align-items:center;gap:10px;flex:none;height:44px;padding:0 10px 0 12px;border-radius:8px;background:var(--an-sx-fill);box-shadow:inset 0 0 0 1px var(--an-sx-edge);color:var(--an-sx-soft);transition:box-shadow var(--an-dur-hover)}
.find:focus-within{box-shadow:inset 0 0 0 1.5px var(--an-sel),0 0 0 4px color-mix(in srgb,var(--an-sel) 16%,transparent)}
.find input{flex:1;min-width:0;border:0;outline:0;background:none;color:var(--an-ink);font:var(--an-font-sx-k)}
.find input::placeholder{color:var(--an-sx-dim)}
.of{font-size:12px;color:var(--an-sx-soft)}
.x{display:grid;place-items:center;width:22px;height:22px;padding:0;border:0;border-radius:50%;background:var(--an-sx-fill-2);color:var(--an-ink);cursor:pointer}
.seg{display:grid;grid-template-columns:repeat(3,1fr);flex:none;gap:2px;padding:3px;height:36px;box-sizing:border-box;border-radius:10px;background:var(--an-sx-fill)}
.seg button{height:30px;border:0;border-radius:7px;background:none;font:var(--an-font-sx-k);color:var(--an-sx-soft);cursor:pointer;transition:background var(--an-dur-hover),color var(--an-dur-hover)}
.seg button.cur{background:var(--an-sx-card);color:var(--an-ink);box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.seg b,.chips b,.gh b{margin-left:6px;font:500 11.5px var(--an-mono);color:var(--an-sx-dim);font-variant-numeric:tabular-nums}
.chips{display:flex;flex-wrap:wrap;gap:6px;flex:none}
.chips button{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border:0;border-radius:8px;background:var(--an-sx-fill);font:600 12.5px var(--an-sans);color:var(--an-sx-soft);cursor:pointer}
.chips button.cur{background:var(--an-ink);color:var(--an-bg)}.chips button.cur b{color:inherit;opacity:.6}
.list{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;margin:0 -10px;padding:0 10px 12px}
.list.more{-webkit-mask-image:linear-gradient(var(--an-shade) calc(100% - 24px),transparent);mask-image:linear-gradient(var(--an-shade) calc(100% - 24px),transparent)}
.gh{display:flex;align-items:center;gap:8px;margin:12px 4px 6px;font:600 11.5px var(--an-mono);letter-spacing:.04em;text-transform:uppercase;color:var(--an-sx-soft)}
.gh::after{content:"";flex:1;height:1px;background:var(--an-sx-rule)}
.gh:first-child{margin-top:4px}
.row{display:flex;align-items:center;gap:12px;width:100%;min-width:0;padding:9px 10px;border:0;border-radius:10px;background:none;text-align:left;color:var(--an-ink);cursor:pointer;font-family:var(--an-sans)}
.row:hover{background:var(--an-sx-row-hover)}
.row.cur{background:color-mix(in srgb,var(--an-sel) 14%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-sel) 55%,transparent)}
.row.skill.cur{background:color-mix(in srgb,var(--an-pend) 12%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-pend) 45%,transparent)}
.tile{display:grid;place-items:center;flex:none;width:32px;height:32px;border-radius:5px;background:color-mix(in srgb,var(--an-sel) 16%,transparent);color:var(--an-sel)}
.skill .tile,.det .tile.sk{background:color-mix(in srgb,var(--an-pend) 16%,transparent);color:var(--an-pend)}
.tile.big{width:44px;height:44px;border-radius:12px}
.tx{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}
.nm{font:var(--an-font-sx-kb);overflow-wrap:anywhere}
.ds{font:var(--an-font-sx-sub);color:var(--an-sx-soft);overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden;line-height:1.35}
mark{padding:0 1px;border-radius:3px;background:color-mix(in srgb,var(--an-pend) 30%,transparent);color:inherit}
.rt{display:flex;flex-direction:column;align-items:flex-end;gap:5px;flex:none;max-width:130px}
.src{display:inline-flex;align-items:center;gap:4px;max-width:100%;overflow-wrap:anywhere;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.cat{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:6px;font:600 11.5px var(--an-sans);color:hsl(var(--th,212) 60% var(--an-sx-title-l));background:hsl(var(--th,212) var(--an-hue-s) 55% / .2);white-space:nowrap}
.none{display:grid;justify-items:center;gap:8px;margin:0;padding:36px 12px;text-align:center;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.none b{font:var(--an-font-sx-det);color:var(--an-ink)}
.hints{display:flex;align-items:center;gap:6px;flex:none;margin:0 -16px;padding:12px 16px;border-top:1px solid var(--an-sx-rule);font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
kbd{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 5px;border-radius:5px;background:var(--an-sx-fill-2);font:500 11px/1 var(--an-mono);color:var(--an-ink)}

/* the card */
.det{display:flex;flex-direction:column;min-width:0;min-height:0;container-type:inline-size}
.det .body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:24px 32px}
.hd2{display:flex;align-items:center;gap:14px;min-width:0}
.hd2 h2{margin:0;min-width:0;overflow-wrap:anywhere;font:700 26px/1.2 var(--an-sans);letter-spacing:-.2px;color:var(--an-ink)}
.prog{display:inline-flex;align-items:center;gap:4px;font:var(--an-font-sx-sub);color:var(--an-sx-soft);white-space:nowrap}
.prog i{width:8px;height:8px;border-radius:2px;background:var(--an-sx-fill-hover)}.prog i.on{background:var(--an-sel)}.prog i:last-of-type{margin-right:6px}
.ic{display:grid;place-items:center;width:34px;height:34px;padding:0;border:0;border-radius:10px;background:var(--an-sx-fill);color:var(--an-ink);cursor:pointer}
.ic:hover{background:var(--an-sx-fill-hover)}
.meta{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:10px 0 22px 58px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.meta span{display:inline-flex;align-items:center;gap:5px}.meta i{font-style:normal;color:var(--an-sx-dim)}
.lab{margin:20px 0 10px;font:600 11px var(--an-mono);letter-spacing:.06em;text-transform:uppercase;color:var(--an-sx-soft)}
.sentence{margin:0;font:400 17px/2.05 var(--an-sans);color:var(--an-ink)}
.blank{display:inline-flex;align-items:center;gap:6px;height:30px;margin:0 2px;padding:0 10px;border-radius:7px;vertical-align:1px;line-height:1;background:var(--an-soft-pend);box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--an-pend) 70%,transparent);border:0}
.blank:not(.val){box-shadow:none;outline:1.5px dashed color-mix(in srgb,var(--an-pend) 80%,transparent);outline-offset:-1.5px}
.blank.val{background:color-mix(in srgb,var(--an-sel) 15%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-sel) 30%,transparent)}
.blank input{min-width:3ch;padding:0;border:0;outline:0;background:none;font:inherit;font-size:15.5px;font-weight:550;color:var(--an-ink)}
.blank:not(.val) input{font-family:var(--an-mono);font-size:14px;font-weight:500;color:var(--an-pend)}
.blank:not(.val) input::placeholder{color:var(--an-pend);opacity:1}
.blank:focus-within{outline:1.5px solid var(--an-pend);outline-offset:0;box-shadow:0 0 0 4px color-mix(in srgb,var(--an-pend) 18%,transparent)}
.blank small{font:500 10.5px var(--an-mono);color:var(--an-sel);opacity:.9}
.prev{margin:0;padding:14px 16px;border-radius:12px;background:var(--an-sx-fill);box-shadow:inset 0 0 0 1px var(--an-sx-edge);font:400 14.5px/1.6 var(--an-sans);color:var(--an-sx-soft2)}
.prev b{color:var(--an-ink);font-weight:650}
.prev code{font:500 13px var(--an-mono);color:var(--an-pend)}
.warn{display:flex;align-items:center;gap:8px;margin:18px 0 0;font:var(--an-font-sx-v);color:var(--an-sx-soft)}.warn .icon{color:var(--an-pend)}
.foot{display:flex;align-items:center;gap:10px;flex:none;min-height:60px;padding:12px 20px;border-top:1px solid var(--an-sx-rule);font:var(--an-font-sx-v)}
.foot .sx-b{height:34px;padding:0 14px;flex:none}
/* a long skill name never pushes Use in chat out of the card: the Copy button shrinks and cuts its name with a full title */
.foot{flex-wrap:wrap;row-gap:8px}.foot .d{min-width:0;flex:1 1 180px}.foot .sp{display:none}.foot .sx-b.cp{flex:0 1 auto;min-width:0;max-width:100%}.foot .sx-b.pri{margin-left:auto}.foot .cpt{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sx .foot .sx-b.pri:disabled{opacity:.4;cursor:default}
.side{min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain;padding:24px 20px;border-left:1px solid var(--an-sx-rule)}
.side .lab:first-child{margin-top:0}
.fld{display:flex;flex-direction:column;gap:6px;margin-bottom:8px;padding:10px 12px;border-radius:10px;background:var(--an-sx-fill);box-shadow:inset 0 0 0 1px var(--an-sx-edge);font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.fld.cur{box-shadow:inset 0 0 0 1.5px var(--an-pend);background:var(--an-soft-pend)}
.fh{display:flex;align-items:center;justify-content:space-between;gap:10px}
.fld b{font-size:13px;color:var(--an-pend)}.fld.on b{color:var(--an-sel)}
.fhelp{margin:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.opts{display:flex;flex-wrap:wrap;gap:6px}
.opts button{height:26px;padding:0 10px;border:0;border-radius:7px;background:var(--an-sx-fill-2);box-shadow:inset 0 0 0 1px var(--an-sx-edge);font:var(--an-font-sx-sub);color:var(--an-ink);cursor:pointer}
.opts button.cur{background:color-mix(in srgb,var(--an-sel) 22%,transparent);box-shadow:inset 0 0 0 1px var(--an-sel)}
.uses{margin:0;padding:0;list-style:none;border-radius:12px;box-shadow:inset 0 0 0 1px var(--an-sx-edge);overflow:hidden}
.uses li{display:flex;align-items:center;gap:12px;padding:10px 12px;font:var(--an-font-sx-v);color:var(--an-ink)}
.uses li+li{border-top:1px solid var(--an-sx-rule)}
.uses .uv{flex:1;min-width:0;overflow-wrap:anywhere}
.uses .uv b{font-weight:650}
.uses .uv .d{margin-right:5px}
.uses .sx-b{flex:none;height:30px;padding:0 12px}
.av{flex:none;width:22px;height:22px;border-radius:50%;background:conic-gradient(hsl(var(--th,212) 60% 55%),hsl(calc(var(--th,212) + 60) 60% 40%),hsl(var(--th,212) 60% 55%))}
.imp .ih{margin:0;font:700 22px/1.2 var(--an-sans);color:var(--an-ink)}
.imp .ip{margin:0;font:var(--an-font-sx-v)}
.fgrid.one{grid-template-columns:minmax(0,640px)}
.fkinds{display:grid;gap:8px;flex:none;padding:0 32px 18px}
.fk{display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.fk b{min-width:80px;font-size:13px;color:var(--an-sel)}
.kseg{display:inline-flex;gap:2px;padding:3px;border-radius:9px;background:var(--an-sx-fill)}
.kseg button{height:26px;padding:0 10px;border:0;border-radius:7px;background:none;font:var(--an-font-sx-small);color:var(--an-sx-soft);cursor:pointer}
.kseg button.cur{background:var(--an-sx-card);color:var(--an-ink);box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.fi{flex:1;min-width:200px;height:30px;padding:0 10px;border:0;border-radius:8px;background:var(--an-sx-fill);box-shadow:inset 0 0 0 1px var(--an-sx-edge);color:var(--an-ink);font:var(--an-font-sx-small);outline:0}
dl{display:grid;grid-template-columns:96px minmax(0,1fr);gap:10px 18px;margin:0;font:var(--an-font-sx-v)}
dt{color:var(--an-sx-soft)}dd{margin:0;min-width:0;color:var(--an-ink)}
.two{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:40px}
/* a pane under 640 px: the description, the steps and the files stack and each uses the pane width */
@container (max-width:640px){.two{grid-template-columns:minmax(0,1fr);gap:24px}}
.quote{margin:0;padding:14px 16px;border-radius:10px;border-left:3px solid var(--an-pend);background:var(--an-soft-pend);font:400 15px/1.5 var(--an-sans);color:var(--an-ink)}
.steps{margin:0;padding:0 0 0 20px;display:grid;gap:8px;font:var(--an-font-sx-v);color:var(--an-sx-soft2)}
.steps code{padding:2px 6px;border-radius:5px;background:var(--an-soft-pend);color:var(--an-pend);font-size:12.5px}
.files{margin:0 0 16px;padding:0;list-style:none;border-radius:10px;box-shadow:inset 0 0 0 1px var(--an-sx-edge);overflow:hidden}
.files li{display:flex;align-items:center;gap:8px;padding:8px 12px;font-size:12.5px;color:var(--an-ink)}
.files li+li{border-top:1px solid var(--an-sx-rule)}

/* add or change */
.form{display:flex;flex-direction:column;min-width:0;min-height:0}
.fgrid{flex:1;min-height:0;overflow:auto;display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:16px 24px;align-content:start;padding:24px 32px}
.f{display:flex;flex-direction:column;gap:8px;min-width:0;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.f.tall{grid-column:1;grid-row:2/4}
.fgrid:not(.one)>.f:not(.tall):last-child{grid-column:2;grid-row:2}
.f input,.f textarea,.hd{width:100%;box-sizing:border-box;padding:0 12px;border:0;border-radius:10px;background:var(--an-sx-fill);box-shadow:inset 0 0 0 1px var(--an-sx-edge);color:var(--an-ink);font:var(--an-font-sx-k);outline:0}
.f input{height:40px}
.f textarea{min-height:220px;height:100%;padding:12px;resize:none;font:500 14px/1.7 var(--an-mono);box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.f input:focus,.f textarea:focus,.hd:focus-within{box-shadow:inset 0 0 0 2px var(--an-sel)}
.hd{display:flex;align-items:center;gap:6px;height:40px}.hd i{font-style:normal;color:var(--an-sx-soft)}.hd input{height:auto;padding:0;background:none;box-shadow:none!important}
.fnd{display:flex;align-items:center;flex-wrap:wrap;gap:8px;flex:none;padding:0 32px 18px}
.fnd .lab{margin:0 8px 0 0}
.fchip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:7px;background:color-mix(in srgb,var(--an-sel) 14%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-sel) 40%,transparent);font-size:12.5px;color:var(--an-ink)}
.fchip small{font-size:11px;color:var(--an-sx-soft)}
.oops{display:flex;align-items:center;gap:6px;margin:0;padding:0 32px 12px;font:var(--an-font-sx-v);color:var(--an-bad)}
@media (max-width:1100px){
  .card{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,45%) minmax(0,1fr);overflow:auto}
  .card>.form,.card>.det.wide{grid-column:1}
  .idx{border-right:0;border-bottom:1px solid var(--an-sx-rule)}
  .side{display:none}.two,.fgrid{grid-template-columns:minmax(0,1fr)}.f.tall,.fgrid:not(.one)>.f:not(.tall):last-child{grid-column:auto;grid-row:auto}
  .det .body,.fgrid{padding:16px}.meta{margin-left:0}
}
</style>
