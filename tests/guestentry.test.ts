import { expect, test } from "bun:test";
import { sees } from "../src/ha";
import { atHome, isHome, isOwnHost, passedOn } from "../src/guestentry";

const ask = (over: Partial<Parameters<typeof atHome>[0]> = {}, headers: Record<string, string> = {}) =>
  atHome({ direct: "192.168.1.20", headers: new Headers(headers), host: "192.168.1.108", ours: false, proxied: false, networks: ["2001:db8:1:2::5/64"], ...over });

test("a guest enters from the home network only", () => {
  expect(ask()).toBe(true);
  expect(ask({ direct: "::ffff:192.168.1.20" })).toBe(true);
  expect(ask({ direct: "8.8.8.8" })).toBe(false);
  expect(ask({ direct: "unknown" })).toBe(false);
});

test("nobody enters through a proxy, whatever the headers say", () => {
  for (const headers of [{ "x-forwarded-for": "192.168.1.30" }, { "x-forwarded-proto": "https" }, { "x-forwarded-host": "192.168.1.108" }, { "x-real-ip": "192.168.1.30" }, { "cf-connecting-ip": "192.168.1.30" }, { forwarded: "for=192.168.1.30" }, { via: "1.1 proxy" }] as Record<string, string>[]) {
    expect(passedOn(new Headers(headers))).toBe(true);
    expect(ask({}, headers)).toBe(false);
  }
  expect(passedOn(new Headers({ host: "hata.local", cookie: "a=b", "user-agent": "x" }))).toBe(false);
  // a proxy that leaves no trace is known by the domain
  expect(ask({ host: "home.example.com", ours: true, proxied: true })).toBe(false);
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

test("a guest sees a Home Assistant only when named", () => {
  expect(sees("all", { id: "x", role: "guest" })).toBe(false);
  expect(sees("all", { id: "x", role: "member" })).toBe(true);
  expect(sees(["x"], { id: "x", role: "guest" })).toBe(true);
});
