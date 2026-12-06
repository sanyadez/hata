import { expect, test } from "bun:test";
import { canWrite, mayGive, writerOf, writtenFolders } from "../src/appowners";

test("writerOf: user with numbers, PUID / PGID from the app's variables, root, and the image's own", () => {
  expect(writerOf({ user: "1000:1001" }, {})).toEqual({ uid: 1000, gid: 1001 });
  expect(writerOf({ user: "472" }, {})).toEqual({ uid: 472, gid: 472 });
  expect(writerOf({ user: "${PUID}:${PGID}" }, { PUID: "1000", PGID: "100" })).toEqual({ uid: 1000, gid: 100 });
  expect(writerOf({ user: "0:0" }, {})).toBe(null);
  expect(writerOf({ user: "node" }, {})).toBe("image");
  expect(writerOf({ environment: { PUID: "${PUID:-1000}", PGID: "${PGID:-1000}" } }, {})).toEqual({ uid: 1000, gid: 1000 });
  expect(writerOf({ environment: ["PUID=1001", "PGID=1002"] }, {})).toEqual({ uid: 1001, gid: 1002 });
  expect(writerOf({ environment: { PUID: "0" } }, {})).toBe(null);
  expect(writerOf({ image: "nginx" }, {})).toBe("image");
});

test("writtenFolders: binds that are not read-only, absolute and filled", () => {
  const service = {
    volumes: [
      { type: "bind", source: "/DATA/Torrents/", target: "/downloads" },
      { type: "bind", source: "/DATA/Media", target: "/media", read_only: true },
      { type: "volume", source: "db", target: "/var/lib/db" },
      { type: "bind", source: "${X}/a", target: "/a" },
      "/x:/y",
    ],
  };
  expect(writtenFolders(service)).toEqual(["/DATA/Torrents"]);
});

test("mayGive: inside the data folder or a disk, never their tops, AppData, another app's folder or Hata's own", () => {
  const places = { dataRoot: "/DATA", app: "qbittorrent", mounts: ["/mnt/500", "/boot/efi", "/var/lib/docker/overlay2/x"], own: ["/var/lib/hata", "/etc/hata"] };
  expect(mayGive("/DATA/Torrents", places)).toBe(true);
  expect(mayGive("/DATA/Media/Films", places)).toBe(true);
  expect(mayGive("/DATA/AppData/qbittorrent/config", places)).toBe(true);
  expect(mayGive("/mnt/500/Torrent", places)).toBe(true);
  expect(mayGive("/DATA", places)).toBe(false);
  expect(mayGive("/DATA/AppData", places)).toBe(false);
  expect(mayGive("/DATA/AppData/immich/upload", places)).toBe(false);
  expect(mayGive("/mnt/500", places)).toBe(false);
  expect(mayGive("/boot/efi/x", places)).toBe(false);
  expect(mayGive("/etc", places)).toBe(false);
  expect(mayGive("/var/lib/hata/apps", places)).toBe(false);
  expect(mayGive("/home/me", places)).toBe(false);
  expect(mayGive("/DATA/.hata-trash/1", places)).toBe(false);
  expect(mayGive("/DATA/../etc", places)).toBe(false);
  // a folder that holds Hata's state is not given either
  expect(mayGive("/DATA/state", { ...places, own: ["/DATA/state/hata"] })).toBe(false);
});

test("canWrite: owner, group, others", () => {
  const me = { uid: 1000, gid: 1000 };
  expect(canWrite({ uid: 0, gid: 0, mode: 0o40755 }, me)).toBe(false);
  expect(canWrite({ uid: 0, gid: 0, mode: 0o40777 }, me)).toBe(true);
  expect(canWrite({ uid: 1000, gid: 1000, mode: 0o40755 }, me)).toBe(true);
  expect(canWrite({ uid: 1000, gid: 1000, mode: 0o40555 }, me)).toBe(false);
  expect(canWrite({ uid: 0, gid: 1000, mode: 0o40775 }, me)).toBe(true);
});
