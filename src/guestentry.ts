/**
 * Entering as a guest without a password: one button on the sign-in page, for whoever is at home. Off
 * until an administrator picks the guest account it opens (`settings.security.guest`). Here is only the
 * question whether the asker is at home — pure: they came straight, not through a proxy, from a home address.
 */
import { inNetworkOf, isPublic } from "./outside";

/** What a proxy or a tunnel leaves in a request it passes on */
const PASSED_ON = /^(x-forwarded-.+|x-real-ip|x-client-ip|x-original-.+|true-client-ip|forwarded|via|cf-.+|cdn-loop|tailscale-.+)$/;

/**
 * Whether somebody between passed the request on. Then the address it came from is theirs, and what the
 * headers say of the asker may be the asker's own words: a proxy is not obliged to replace them.
 */
export const passedOn = (headers: Headers): boolean => [...headers.keys()].some((name) => PASSED_ON.test(name.toLowerCase()));

/** Whether an address is one of the home's; `networks` are the server's own (`2001:db8::5/64`) */
export function isHome(address: string, networks: string[]): boolean {
  const ip = address.toLowerCase().replace(/^::ffff:(?=\d+\.)/, "").replace(/%.*$/, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip.split(".").every((n) => Number(n) <= 255) && !isPublic(ip);
  if (!ip.includes(":")) return false;
  // the machine's own, a link's own, and the private range; a global one has to be of a network the server is in
  return ip === "::1" || /^fe[89ab][0-9a-f]:/.test(ip) || /^f[cd][0-9a-f]{2}:/.test(ip) || inNetworkOf(ip, networks);
}

/**
 * Whether the name in the address bar can be the server's own: an address, a bare word, a home ending, or
 * `ours`. A page of the internet that points its own name at this server is not let in by it.
 */
export function isOwnHost(host: string, ours: boolean): boolean {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return ours || /^\d+\.\d+\.\d+\.\d+$/.test(name) || name.includes(":") || (name !== "" && !name.includes(".")) || /\.(local|lan|home|internal|localdomain|home\.arpa)$/.test(name);
}

/** `proxied` — the name asked for is one the settings lead through a proxy */
export function atHome(ask: { direct: string; headers: Headers; host: string; ours: boolean; proxied: boolean; networks: string[] }): boolean {
  return !ask.proxied && !passedOn(ask.headers) && isOwnHost(ask.host, ask.ours) && isHome(ask.direct, ask.networks);
}
