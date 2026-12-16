import { expect, test } from "bun:test";
import { useProviderAccounts } from "./providerAccounts";

test("lists both accounts and starts the chosen account", async () => {
  const calls: { path: string; body: unknown }[] = [];
  const call = (async (path: string, init?: { body?: unknown }) => { calls.push({ path, body: init?.body }); return path.endsWith("/accounts") ? { accounts: [{ id: "main" }, { id: "work" }] } : { provider: { login: { state: "waiting" } } }; }) as any;
  const state = useProviderAccounts(call, "sample");
  await state.load();
  expect(state.list.value?.map((a) => a.id)).toEqual(["main", "work"]);
  await state.start("work");
  expect(calls[1]?.body).toEqual({ account: "work" });
});

test("starts the chosen account with the selected sign-in method", async () => {
  const calls: { body?: unknown }[] = [];
  const call = (async (_path: string, init?: { body?: unknown }) => { calls.push(init ?? {}); return { provider: { login: { state: "waiting" } } }; }) as any;
  const state = useProviderAccounts(call, "sample");
  await state.start("work", "oauth-browser", true);
  expect(calls[0]?.body).toEqual({ account: "work", method: "oauth-browser", clientOpens: true });
});

test("account sign-in selects the provider method for the viewer", async () => {
  const { startFor } = await import("./providers");
  const browser = { method: { kind: "paste-code" as const, label: "Sign in" }, localBrowser: true };
  expect(startFor(browser, "localhost")?.start).toBe("oauth-browser");
  expect(startFor(browser, "remote.example")?.start).toBe("paste-code");
  expect(startFor({ method: { kind: "device-code", label: "Sign in" }, localBrowser: false }, "localhost")?.start).toBe("device-code");
});

test("closing the sheet always cancels at the service, also before the first answer and after a failure; a late answer opens nothing", async () => {
  const calls: string[] = []; let answer: (v: unknown) => void = () => {};
  const call = ((path: string) => { calls.push(path.split("/").pop()!); if (path.endsWith("/accounts")) return Promise.resolve({ accounts: [] }); return path.endsWith("/start") ? new Promise((r) => { answer = r; }) : Promise.resolve({ provider: { login: null } }); }) as any;
  const state = useProviderAccounts(call, "sample");
  const started = state.start("work"); await state.close();
  answer({ provider: { login: { state: "waiting" } } });
  expect(await started).toBe(false); expect(calls).toEqual(["start", "cancel", "accounts"]);
  expect([state.signing.value, state.login.value, state.err.value]).toEqual(["", null, ""]);
  const again = state.start("work"); answer({ provider: { login: { state: "failed" } } }); await again; await state.close();
  expect(calls.slice(3)).toEqual(["start", "cancel", "accounts"]);
});
