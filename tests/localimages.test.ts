import { expect, test } from "bun:test";
import { buildables, cleanBuilds, likelyFolders, notInRegistry } from "../src/localimages";

test("buildables: the person's folder, the compose file's own, or not known", () => {
  const compose = { services: { web: { image: "tvhub:latest" }, api: { build: "./api" }, job: { image: "job:1", build: { context: "https://example.com/x.git" } }, none: {} } };
  const at = "/var/lib/hata/apps/tv";
  expect(buildables("tv", compose, at)).toEqual([
    { service: "web", image: "tvhub:latest", dir: "", declared: false },
    { service: "api", image: "tv-api", dir: `${at}/api`, declared: true },
    { service: "job", image: "job:1", dir: "", declared: true },
  ]);
  expect(buildables("tv", compose, at, { web: { dir: "/DATA/TVhub", image: "tvhub:latest" } })[0]).toEqual({ service: "web", image: "tvhub:latest", dir: "/DATA/TVhub", declared: false });
  // the image was changed since: the folder was another image's
  expect(buildables("tv", compose, at, { web: { dir: "/DATA/TVhub", image: "old:1" } })[0]!.dir).toBe("");
});

test("likelyFolders: beside the data, never the data folder itself or a top folder", () => {
  expect(likelyFolders(["/DATA/TVhub/data", "/DATA/TVhub/media", "/DATA"], ["/DATA", "/DATA/AppData"])).toEqual(["/DATA/TVhub/data", "/DATA/TVhub", "/DATA/TVhub/media"]);
  expect(likelyFolders(["/DATA/AppData/x/config"], ["/DATA/AppData"])).toEqual(["/DATA/AppData/x/config", "/DATA/AppData/x"]);
});

test("cleanBuilds keeps only whole entries; notInRegistry reads what docker says", () => {
  expect(cleanBuilds({ a: { web: { dir: "/x", image: "i" }, bad: { dir: "x", image: "i" } }, b: 1, c: {} })).toEqual({ a: { web: { dir: "/x", image: "i" } } });
  expect(cleanBuilds(null)).toEqual({});
  expect(notInRegistry("Error response from daemon: pull access denied for tvhub, repository does not exist or may require 'docker login'")).toBe(true);
  expect(notInRegistry("dial tcp: i/o timeout")).toBe(false);
});
