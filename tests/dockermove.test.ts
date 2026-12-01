import { expect, test } from "bun:test";
import { cannotPlace, containerdRoot, containerdToml, daemonJson, inFstab } from "../src/dockermove";

const roots = ["/var/lib/docker", "/var/lib/containerd"];
const keep = ["/var/lib/hata", "/etc/hata", "/DATA"];

test("cannotPlace: a folder on a disk, outside Docker's, Hata's and the data folder", () => {
  expect(cannotPlace("/mnt/500/docker/", roots, keep)).toEqual({ path: "/mnt/500/docker" });
  expect(cannotPlace("mnt/x", roots, keep)).toEqual({ error: "docker.placeBad" });
  expect(cannotPlace("/mnt/../etc", roots, keep)).toEqual({ error: "docker.placeBad" });
  expect(cannotPlace("/mnt", roots, keep)).toEqual({ error: "docker.placeSystem" });
  expect(cannotPlace("/var/lib/docker/new", roots, keep)).toEqual({ error: "docker.placeSame" });
  expect(cannotPlace("/var/lib/containerd", roots, keep)).toEqual({ error: "docker.placeSame" });
  expect(cannotPlace("/DATA/docker", roots, keep)).toEqual({ error: "docker.placeKept", detail: { folder: "/DATA" } });
  expect(cannotPlace("/var/lib/hata/x", roots, keep)).toEqual({ error: "docker.placeKept", detail: { folder: "/var/lib/hata" } });
});

test("daemonJson: data-root set, the rest kept", () => {
  expect(JSON.parse(daemonJson(null, "/mnt/d/docker"))).toEqual({ "data-root": "/mnt/d/docker" });
  expect(JSON.parse(daemonJson('{ "log-driver": "local", "data-root": "/old" }', "/mnt/d/docker"))).toEqual({ "log-driver": "local", "data-root": "/mnt/d/docker" });
  expect(() => daemonJson("[1]", "/x")).toThrow();
});

test("containerdToml and containerdRoot: the top-level root, tables untouched", () => {
  const debian = '#   Copyright 2018-2022 Docker Inc.\n\ndisabled_plugins = ["cri"]\n\n#root = "/var/lib/containerd"\n#state = "/run/containerd"\n\n[grpc]\n  root = "not this one"\n';
  expect(containerdRoot(debian)).toBe("/var/lib/containerd");
  const moved = containerdToml(debian, "/mnt/d/containerd", 3);
  expect(containerdRoot(moved)).toBe("/mnt/d/containerd");
  expect(moved).toContain('[grpc]\n  root = "not this one"');
  expect(containerdRoot(containerdToml(moved, "/mnt/e/containerd", 3))).toBe("/mnt/e/containerd");
  expect(containerdToml('version = 2\n[plugins]\n', "/x", 3)).toBe('version = 2\nroot = "/x"\n[plugins]\n');
  expect(containerdToml(null, "/x", 3)).toBe('version = 3\nroot = "/x"\n');
});

test("inFstab: a line mounting at the folder, comments left out", () => {
  const fstab = "UUID=1 / ext4 defaults 0 1\n# UUID=2 /mnt/old ext4 nofail 0 2\nUUID=3 /mnt/500 ext4 nofail 0 2\nUUID=4 /mnt/my\\040disk ext4 nofail 0 2\n";
  expect(inFstab(fstab, "/mnt/500")).toBe(true);
  expect(inFstab(fstab, "/mnt/old")).toBe(false);
  expect(inFstab(fstab, "/mnt/my disk")).toBe(true);
});
