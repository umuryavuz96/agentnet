// For chrome.test.ts only: a stand-in for agentnet that holds the browser `main`, signs in at the made-up site, prints the process id
// of its Chrome and waits to be killed. argv[2]: the host rules that send *.test to the made-up site.
import { holderOf, startArgs } from "./holder";
startArgs(() => [process.argv[2]!]);
const b = holderOf("main"), lease = await b.use("child");
await lease.cdp.send("Target.createTarget", { url: "http://shop.test/login?hand=1", background: true });
console.log(b.pid());
setInterval(() => {}, 60_000);
