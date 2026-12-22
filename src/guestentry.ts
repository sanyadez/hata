/**
 * Entering as a guest without a password: one button on the sign-in page, for whoever is at home. Off
 * until an administrator picks the guest account it opens (`settings.security.guest`). Here is only the
 * question whether the asker is at home — pure; every address known of the request has to be a home one.
 */
import { inNetworkOf, isPublic } from "./outside";

/** Headers in which a proxy or a tunnel tells whom it asks for */
const TOLD_BY = ["x-forwarded-for", "x-real-ip", "cf-connecting-ip", "true-client-ip", "forwarded"];

/** Every address the headers name; what is not an address stays as it is, and is then nobody's home */
export function toldAddresses(headers: Headers): string[] {
  const out: string[] = [];
  for (const name of TOLD_BY) {
    const value = headers.get(name);
    if (!value) continue;
    for (const part of value.split(",")) {
      const said = name === "forwarded" ? /(?:^|;)\s*for=("?)([^";]+)\1/i.exec(part)?.[2] : part;
      if (said === undefined) continue;
      const bare = said.trim().replace(/^\[(.*)\](:\d+)?$/, "$1").replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, "$1");
      if (bare) out.push(bare);
    }
  }
  return out;
}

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

export function atHome(ask: { direct: string; headers: Headers; host: string; ours: boolean; mustTell: boolean; networks: string[] }): boolean {
  const told = toldAddresses(ask.headers);
  // behind a proxy that does not say whom it asks for, everybody would look like the proxy
  if (ask.mustTell && !told.length) return false;
  return isOwnHost(ask.host, ask.ours) && [ask.direct, ...told].every((address) => isHome(address, ask.networks));
}
