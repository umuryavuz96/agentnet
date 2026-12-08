// A light call lives as long as it streams: a silent or endless stream is killed, and the ledger note holds the reason of every
// failed call. A fake `claude` binary stands in for the model.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db, useDatabase } from "../core/db";
import { askLight, setLightCall } from "./lightModel";

const dir = mkdtempSync(join(tmpdir(), "light-"));
const was = process.env.AGENTNET_CLAUDE_BIN;
const fake = (script: string) => {
  const bin = join(dir, "claude");
  writeFileSync(bin, `#!/bin/sh\ncat >/dev/null\n${script}\n`); chmodSync(bin, 0o755);
  process.env.AGENTNET_CLAUDE_BIN = bin;
};
const row = () => db().query("SELECT ok, note FROM light_usage ORDER BY id DESC LIMIT 1").get();
const ask = (limits: { stallMs?: number; maxMs?: number } = {}) => askLight({ feature: "works-vision", system: "s", input: "i", ...limits });
const CHUNK = `echo '{"type":"stream_event"}'`;
const RESULT = `echo '{"type":"result","result":"hi","usage":{"output_tokens":2}}'`;

beforeEach(() => { useDatabase(new Database(":memory:")); setLightCall(null); });
afterAll(() => { if (was === undefined) delete process.env.AGENTNET_CLAUDE_BIN; else process.env.AGENTNET_CLAUDE_BIN = was; rmSync(dir, { recursive: true, force: true }); });

describe("a failed light call writes its reason", () => {
  test("model error", async () => {
    fake(`echo '{"type":"result","is_error":true,"result":"x"}'`);
    expect(await ask()).toBeNull();
    expect(row()).toEqual({ ok: 0, note: "model error" });
  });
  test("unreadable output", async () => {
    fake("echo nope; exit 3");
    expect(await ask()).toBeNull();
    expect(row()).toEqual({ ok: 0, note: "bad output, exit 3" });
  });
  test("a good call leaves the note empty", async () => {
    fake(`echo 'not a json line'\n${RESULT}`);
    expect(await ask()).toEqual({ text: "hi", tokens: 2 });
    expect(row()).toEqual({ ok: 1, note: null });
  });
});

describe("the stall limit", () => {
  test("a stream longer than stallMs succeeds while it keeps writing", async () => {
    fake(`for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do ${CHUNK}; sleep 0.1; done\n${RESULT}`);
    expect(await ask({ stallMs: 600 })).toEqual({ text: "hi", tokens: 2 });
    expect(row()).toEqual({ ok: 1, note: null });
  });
  test("a silent stream is killed", async () => {
    fake(`${CHUNK}\nsleep 5\n${RESULT}`);
    expect(await ask({ stallMs: 300 })).toBeNull();
    expect(row()).toEqual({ ok: 0, note: "stalled: no output for 0.3 s" });
  });
  test("a stream that never ends is killed at the ceiling", async () => {
    fake(`while :; do ${CHUNK} || exit; sleep 0.1; done`);
    expect(await ask({ stallMs: 600, maxMs: 1000 })).toBeNull();
    expect(row()).toEqual({ ok: 0, note: "over the 1 s ceiling" });
  });
});
