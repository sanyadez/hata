import { expect, test } from "bun:test";
import { sees } from "../src/ha";
import { atHome, isHome, isOwnHost, toldAddresses } from "../src/guestentry";

const ask = (over: Partial<Parameters<typeof atHome>[0]> = {}, headers: Record<string, string> = {}) =>
  atHome({ direct: "192.168.1.20", headers: new Headers(headers), host: "192.168.1.108", ours: false, mustTell: false, networks: ["2001:db8:1:2::5/64"], ...over });

test("a guest enters from the home network only", () => {
  expect(ask()).toBe(true);
  expect(ask({ direct: "::ffff:192.168.1.20" })).toBe(true);
  expect(ask({ direct: "8.8.8.8" })).toBe(false);
  expect(ask({ direct: "unknown" })).toBe(false);
});

test("an address a proxy or a tunnel tells counts too, wherever it stands", () => {
  expect(ask({}, { "x-forwarded-for": "192.168.1.30" })).toBe(true);
  expect(ask({}, { "x-forwarded-for": "8.8.8.8" })).toBe(false);
  expect(ask({}, { "x-forwarded-for": "8.8.8.8, 192.168.1.220" })).toBe(false);
  expect(ask({}, { "cf-connecting-ip": "8.8.8.8" })).toBe(false);
  expect(ask({}, { forwarded: 'for="[2001:db8:9::1]:4711";proto=https' })).toBe(false);
  expect(ask({}, { "x-forwarded-for": "unknown" })).toBe(false);
  // the settings say there is a proxy, and it tells nothing
  expect(ask({ mustTell: true })).toBe(false);
  expect(ask({ mustTell: true }, { "x-forwarded-for": "192.168.1.30" })).toBe(true);
});

test("IPv6: the private ranges and the server's own network", () => {
  for (const ip of ["::1", "fe80::1%eth0", "fd12:3456::1", "2001:db8:1:2::77"]) expect(isHome(ip, ["2001:db8:1:2::5/64"])).toBe(true);
  for (const ip of ["2001:db8:1:3::77", "2606:4700::1111", "::ffff:8.8.8.8", "999.1.1.1", ""]) expect(isHome(ip, ["2001:db8:1:2::5/64"])).toBe(false);
});

test("a stranger's name pointed at the server opens nothing", () => {
  for (const host of ["192.168.1.108", "[fd00::1]", "hata", "hata.local", "nas.lan", "box.home.arpa"]) expect(isOwnHost(host, false)).toBe(true);
  expect(isOwnHost("evil.example.com", false)).toBe(false);
  expect(isOwnHost("home.example.com", true)).toBe(true);
  expect(ask({ host: "evil.example.com" })).toBe(false);
});

test("addresses are taken out of the headers without their ports", () => {
  expect(toldAddresses(new Headers({ "x-forwarded-for": "10.0.0.1:5555, [fd00::1]:80", forwarded: "for=192.168.1.5;by=x" }))).toEqual(["10.0.0.1", "fd00::1", "192.168.1.5"]);
});

test("a guest sees a Home Assistant only when named", () => {
  expect(sees("all", { id: "x", role: "guest" })).toBe(false);
  expect(sees("all", { id: "x", role: "member" })).toBe(true);
  expect(sees(["x"], { id: "x", role: "guest" })).toBe(true);
});
