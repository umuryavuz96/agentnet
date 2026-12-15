#!/usr/bin/env node
// The version of agentnet lives in six places; the release workflow (.github/workflows/release.yml) sets them all with this file, and
// test/release.test.ts keeps them equal.
//   node scripts/release-version.mjs              prints the version of every file, exits 1 when they differ
//   node scripts/release-version.mjs next <patch|minor|major|x.y.z>   prints the next version
//   node scripts/release-version.mjs set <x.y.z>  writes it into every file
import { readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SEMVER = /^\d+\.\d+\.\d+$/;
/** The plugin package folder as the marketplace entry names it (test/plugin-dir.test.ts keeps it equal to src/runtime/pluginDir.ts). */
const MANIFEST_DIR = ".claude-plugin";
const PKG = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", MANIFEST_DIR, "marketplace.json"), "utf8")).plugins[0].source.replace(/^\.\//, "");

/** The manifests of the other CLI packages: a JSON file under plugin/ (not the marketplace package, not shared code) whose name is "agentnet" and that has a version. Found by content, so no provider is named here. */
function otherPackages() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const out = [];
  const walk = (rel) => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) { if (e.name !== "node_modules" && r !== PKG && r !== "plugin/shared") walk(r); continue; }
      if (!e.name.endsWith(".json")) continue;
      try { const j = JSON.parse(readFileSync(join(root, r), "utf8")); if (j && j.name === "agentnet" && typeof j.version === "string") out.push(r); } catch { /* not a manifest */ }
    }
  };
  walk("plugin");
  return out.sort();
}

/** Each file, how to read its version and how to write a new one (text edits, so the files keep their layout). */
export const FILES = [
  { file: "package.json", read: (t) => JSON.parse(t).version, write: (t, v) => firstVersion(t, v, 1) },
  { file: "desktop/package.json", read: (t) => JSON.parse(t).version, write: (t, v) => firstVersion(t, v, 1) },
  // the lock names the version twice: the top and packages[""]
  { file: "desktop/package-lock.json", read: (t) => { const j = JSON.parse(t); return j.version === j.packages[""].version ? j.version : `${j.version} / ${j.packages[""].version}`; }, write: (t, v) => firstVersion(t, v, 2) },
  { file: `${PKG}/${MANIFEST_DIR}/plugin.json`, read: (t) => JSON.parse(t).version, write: (t, v) => firstVersion(t, v, 1) },
  { file: `${PKG}/hooks/register.ts`, read: (t) => /const PLUGIN_VERSION = "([^"]+)"/.exec(t)?.[1] ?? "(missing)", write: (t, v) => t.replace(/const PLUGIN_VERSION = "[^"]+"/, `const PLUGIN_VERSION = "${v}"`) },
  // every other CLI package under plugin/ carries the release version too, so its install cache follows a release
  ...otherPackages().map((file) => ({ file, read: (t) => JSON.parse(t).version, write: (t, v) => firstVersion(t, v, 1) })),
  // the generated agent manual names the release in its first line (test/capabilities.test.ts compares the whole file)
  { file: "plugin/AGENTNET-MANUAL.md", read: (t) => /^agentnet manual, release (\d+\.\d+\.\d+)\./.exec(t)?.[1] ?? "(missing)", write: (t, v) => t.replace(/^agentnet manual, release \d+\.\d+\.\d+\./, `agentnet manual, release ${v}.`) },
  { file: `${PKG}/AGENTNET-MANUAL.md`, read: (t) => /^agentnet manual, release (\d+\.\d+\.\d+)\./.exec(t)?.[1] ?? "(missing)", write: (t, v) => t.replace(/^agentnet manual, release \d+\.\d+\.\d+\./, `agentnet manual, release ${v}.`) },
];

/** Replaces the first `count` `"version": "..."` pairs. */
function firstVersion(text, version, count) {
  let n = 0;
  return text.replace(/"version": "[^"]+"/g, (m) => (n++ < count ? `"version": "${version}"` : m));
}

export function versions(root) {
  return FILES.map(({ file, read }) => ({ file, version: read(readFileSync(join(root, file), "utf8")) }));
}

export function setVersion(root, version) {
  if (!SEMVER.test(version)) throw new Error(`not a version: ${version}`);
  for (const { file, write } of FILES) {
    const path = join(root, file);
    writeFileSync(path, write(readFileSync(path, "utf8"), version));
  }
}

/** `bump` is patch, minor, major or an exact x.y.z that must be after `current`. */
export function nextVersion(current, bump) {
  const [a, b, c] = current.split(".").map(Number);
  const next = bump === "patch" ? `${a}.${b}.${c + 1}` : bump === "minor" ? `${a}.${b + 1}.0` : bump === "major" ? `${a + 1}.0.0` : bump;
  if (!SEMVER.test(next)) throw new Error(`use patch, minor, major or x.y.z, not "${bump}"`);
  const x = next.split(".").map(Number), y = [a, b, c];
  const after = x[0] !== y[0] ? x[0] > y[0] : x[1] !== y[1] ? x[1] > y[1] : x[2] > y[2];
  if (!after) throw new Error(`${next} is not after ${current}`);
  return next;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const [cmd, arg] = process.argv.slice(2);
  try {
    if (cmd === "next") console.log(nextVersion(versions(root)[0].version, arg));
    else if (cmd === "set") { setVersion(root, arg); console.log(`version ${arg} set in ${FILES.length} files`); }
    else {
      const all = versions(root);
      for (const { file, version } of all) console.log(`${version}\t${file}`);
      if (new Set(all.map((v) => v.version)).size !== 1) { console.error("the versions differ"); process.exit(1); }
    }
  } catch (e) { console.error(e.message); process.exit(1); }
}
