// The argv and environment a running process was started with (macOS: sysctl KERN_PROCARGS2; Linux: /proc). Restart and launch backfill read it.
import { readFileSync } from "node:fs";
import { dlopen, FFIType, ptr } from "bun:ffi";

export interface Proc { argv: string[]; env: Record<string, string> }
const envOf = (list: string[]): Record<string, string> => Object.fromEntries(list.filter((e) => e.indexOf("=") > 0).map((e) => [e.slice(0, e.indexOf("=")), e.slice(e.indexOf("=") + 1)]));
/** macOS KERN_PROCARGS2: argc, the executable path, NUL padding, argc arguments, then the environment up to an empty string. */
function darwinProc(pid: number): Proc | null {
  const lib = dlopen("/usr/lib/libSystem.B.dylib", { sysctl: { args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u64], returns: FFIType.i32 } });
  try {
    const mib = new Int32Array([1 /* CTL_KERN */, 49 /* KERN_PROCARGS2 */, pid]), buf = new Uint8Array(1 << 20), len = new BigUint64Array([BigInt(buf.length)]);
    if (lib.symbols.sysctl(ptr(mib), 3, ptr(buf), ptr(len), null, 0n) !== 0) return null;
    const argc = new DataView(buf.buffer).getInt32(0, true), parts = new TextDecoder().decode(buf.subarray(4, Number(len[0]))).split("\0");
    let i = 1; while (i < parts.length && parts[i] === "") i++; // parts[0] is the executable path
    const argv = parts.slice(i, i + argc), tail = parts.slice(i + argc), end = tail.indexOf("");
    return argc > 0 && argv.length === argc ? { argv, env: envOf(end < 0 ? tail : tail.slice(0, end)) } : null;
  } finally { lib.close(); }
}
/** The argv and environment a process was started with; null when it cannot be read (gone, or another user's). */
export function readProc(pid: number): Proc | null {
  try {
    if (process.platform === "darwin") return darwinProc(pid);
    const read = (f: string) => readFileSync(`/proc/${pid}/${f}`, "utf8").split("\0").slice(0, -1);
    const argv = read("cmdline");
    return argv.length ? { argv, env: envOf(read("environ")) } : null;
  } catch { return null; }
}

