#!/usr/bin/env bun
// A fake `codex exec` for the generate_image tests. $FAKE_IMAGE_MODE: ok (writes a PNG in the working folder), none (no tool: says
// NO IMAGE TOOL), quota (usage limit on stderr), nofile (answers but writes nothing), slow (waits). It logs argv and CODEX_HOME to $FAKE_CODEX_LOG.
import { appendFileSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2), mode = process.env.FAKE_IMAGE_MODE ?? "ok";
if (process.env.FAKE_CODEX_LOG) appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ args: a, codexHome: process.env.CODEX_HOME, cwd: process.cwd() }) + "\n");
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
if (mode === "ok") { writeFileSync("made.png", PNG); console.log("saved made.png"); }
else if (mode === "none") console.log("NO IMAGE TOOL");
else if (mode === "quota") { console.error("You've hit your usage limit."); process.exit(1); }
else if (mode === "slow") await Bun.sleep(30_000);
else console.log("done, but I wrote nothing");
