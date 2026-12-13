// Which addresses are on the public internet: a fetched address of somebody else's data (link chips, the public catalog) and an
// address that the owner typed (the agents' browser) never reach this computer or the home network.
import { BlockList, isIP } from "node:net";

const closed = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) closed.addSubnet(net, bits, "ipv4");
// only global unicast IPv6 is open; inside it, the ranges that carry an IPv4 address or are not routed
const open6 = new BlockList(); open6.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) closed.addSubnet(net, bits, "ipv6");
export function publicAddress(ip: string): boolean {
  const v = isIP(ip);
  return v === 4 ? !closed.check(ip, "ipv4") : v === 6 && open6.check(ip, "ipv6") && !closed.check(ip, "ipv6");
}

/** An address that the owner typed: https, no user name, not this computer or the home network. null when it is fine, else why not. */
export function siteRule(u: URL): string | null {
  if (u.protocol !== "https:") return "the address must start with https://";
  if (u.username || u.password) return "the address must not hold a user name or a password";
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const ip = /^[\d.]+$/.test(host) || host.includes(":");
  if (ip ? !publicAddress(host) : !host.includes(".") || /\.(?:local|localhost|localdomain|home|lan|internal|intranet|corp|arpa|test|invalid)$/.test(host))
    return "the address must be a site on the internet, not this computer or the home network";
  return null;
}
