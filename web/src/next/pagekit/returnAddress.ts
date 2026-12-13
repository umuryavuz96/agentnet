// The fixed return address of a sign-in (docs/api.md "The return address"): agentnet's own https address, which every service sends the
// browser back to. It is saved only after this browser reached this agentnet there: the server gives one-time words, a tab opens the
// address with them (GET <address>/connections/here), and the save names the same words. A tab, not a fetch: the page's CSP reaches
// no other origin, and a visit also proves that this browser trusts the address.

/** What the owner typed, as an https origin: "agentnet.example" gets https://; a path, http or a broken address is null. */
export function originFrom(text: string): string | null {
  const t = text.trim(), full = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
  if (!t || !URL.canParse(full)) return null;
  const u = new URL(full);
  return u.protocol === "https:" && u.pathname === "/" && !u.search && !u.hash && !u.username ? u.origin : null;
}

type Call = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Check from this browser that `text` opens this agentnet, then save it. Empty text clears it. Answers the saved address.
 *  `show(url)` opens the check in a tab (false: the browser did not). The save is tried each second until the tab got there. */
export async function saveReturn(text: string, call: Call, show: (url: string) => boolean, tries = 60, wait = sleep): Promise<string | null> {
  const put = (body: unknown) => call<{ address: string | null }>("v1/panel/connections/return", { method: "PUT", body }).then((r) => r.address);
  if (!text.trim()) return put({ address: null });
  const origin = originFrom(text);
  if (!origin) throw new Error("Give an https address with no path, like https://agentnet.example");
  const { probe } = await call<{ probe: string }>("v1/panel/connections/return/probe", { method: "POST" });
  if (!show(`${origin}/connections/here?probe=${encodeURIComponent(probe)}`)) throw new Error("The browser did not open a tab. Allow it for agentnet, then save again");
  for (let i = 0; i < tries; i++) { await wait(1000); try { return await put({ address: origin, probe }); } catch { /* the tab is not there yet */ } }
  throw new Error(`This agentnet did not answer at ${origin} in this browser. Check the address, then save again`);
}
