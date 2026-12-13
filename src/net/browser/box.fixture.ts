// For box.test.ts only: a stand-in for agentnet that holds the box browser argv[2], opens its account page through the way out, prints the
// id of its box and whether it is signed in, then waits to be killed. argv[3]: the port of the made-up site.
import { liveBoxes } from "./box";
import { holderOf } from "./holder";
import { configureWayOut, useWayOut } from "./wayout";
configureWayOut({ resolve: async (host, port) => (/\.test$/.test(host) ? { host: "127.0.0.1", port: Number(process.argv[3]) } : null) });
useWayOut(() => ({ sites: ["shop.test"], helpers: [], asks: [] }));
const lease = await holderOf(process.argv[2]!).use("child");
const { targetId } = await lease.cdp.send("Target.createTarget", { url: "http://shop.test/account", background: true }) as { targetId: string };
const { sessionId } = await lease.cdp.send("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
await Bun.sleep(1500);
const text = ((await lease.cdp.send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true }, sessionId)).result as { value: string }).value;
console.log(`box ${[...liveBoxes][0]} ${/Signed in as tester/.test(text) ? "signed in" : "not signed in"}`);
setInterval(() => {}, 60_000);
