import { expect, test } from "bun:test";

import { howOf, imageName, neededBytes, partcloneTool, partcloneUse, partPath, readManifest, tableFor, type ImageManifest } from "../src/diskimage";

const SHA = "a".repeat(64);

test("partcloneTool, howOf: a file system partclone knows is read by what is in use, the rest byte for byte", () => {
  expect(partcloneTool("ext4")).toBe("extfs");
  expect(partcloneTool("ext3")).toBe("extfs");
  expect(partcloneTool("ntfs")).toBe("ntfs");
  expect(partcloneTool("vfat")).toBe("fat");
  expect(partcloneTool("exfat")).toBe("exfat");
  expect(partcloneTool("xfs")).toBe("xfs");
  expect(partcloneTool("btrfs")).toBe("btrfs");
  expect(partcloneTool("zfs_member")).toBeNull();
  expect(howOf({ fstype: "swap" })).toBe("swap");
  expect(howOf({ fstype: "" })).toBe("raw");
  expect(howOf({ fstype: "ext4" })).toBe("partclone");
});

test("tableFor: the dump written on another disk names its partitions and leaves its end to sfdisk", () => {
  const dump = `label: gpt
label-id: 1C4A
device: /dev/sdb
unit: sectors
first-lba: 2048
last-lba: 976773134
sector-size: 512

/dev/sdb1 : start=        2048, size=   390623232, type=0FC63DAF-8483-4772-8E79-3D69D8477DE4, uuid=A
/dev/sdb3 : start=   390625280, size=   195311616, type=0FC63DAF-8483-4772-8E79-3D69D8477DE4, uuid=B
`;
  const out = tableFor(dump, "/dev/nvme0n1");
  expect(out).not.toContain("device:");
  expect(out).not.toContain("last-lba");
  expect(out).toContain("label-id: 1C4A");
  expect(out).toContain("/dev/nvme0n1p1 : start=        2048");
  expect(out).toContain("/dev/nvme0n1p3 : start=   390625280");
  expect(tableFor("/dev/nvme0n1p2 : start=2048", "/dev/sdc")).toBe("/dev/sdc2 : start=2048");
  expect(partPath("/dev/mmcblk0", 2)).toBe("/dev/mmcblk0p2");
});

test("neededBytes: up to the last partition's end, and a GPT's copy after it", () => {
  const source = { model: "", serial: "", size: 0, name: "sdb", table: "gpt", sectorSize: 512 };
  const parts = [{ start: 1 << 20, size: 100 << 20 }, { start: 200 << 20, size: 50 << 20 }] as ImageManifest["parts"];
  expect(neededBytes({ source, parts })).toBe((250 << 20) + 34 * 512);
  expect(neededBytes({ source: { ...source, table: "dos" }, parts })).toBe(250 << 20);
});

test("readManifest: only a description that fits is believed", () => {
  const part = { number: 1, start: 1048576, size: 1 << 30, fs: "ext4", label: "Media", uuid: "u", how: "partclone", tool: "extfs", file: "p1.extfs.zst", bytes: 10, stored: 5, sha256: SHA };
  const good = { hata: 1, kind: "disk", taken: 1, by: "a", source: { model: "M", serial: "S", size: 2 << 30, name: "sdb", table: "gpt", sectorSize: 512 }, rescue: false, head: { file: "head.bin.zst", bytes: 1048576, sha256: SHA }, table: "table.sfdisk", parts: [part] };
  expect(readManifest(good)).not.toBeNull();
  expect(readManifest({ ...good, hata: 2 })).toBeNull();
  expect(readManifest({ ...good, parts: [{ ...part, file: "../../etc/passwd" }] })).toBeNull();
  expect(readManifest({ ...good, parts: [{ ...part, tool: "ntfs" }] })).toBeNull();
  expect(readManifest({ ...good, parts: [{ ...part, sha256: "x" }] })).toBeNull();
  expect(readManifest({ ...good, head: null })).toBeNull();
  expect(readManifest({ ...good, kind: "part", head: null, table: null })).not.toBeNull();
  expect(readManifest({ ...good, kind: "part", parts: [part, { ...part, number: 2 }] })).toBeNull();
  expect(readManifest({ ...good, parts: [{ ...part, how: "swap", file: "", sha256: "" }] })).not.toBeNull();
  expect(readManifest(null)).toBeNull();
});

test("imageName, partcloneUse", () => {
  expect(imageName("WDC WD5000LPVX / Media", new Date("2026-11-30T03:00:00Z"))).toBe("WDC-WD5000LPVX-Media-2026-11-30");
  expect(imageName("Дані", new Date("2026-11-30T03:00:00Z"))).toBe("disk-2026-11-30");
  expect(partcloneUse("File system:  EXTFS\nDevice size:  314.6 MB = 307200 Blocks\nSpace in use:  82.8 MB = 80867 Blocks\nFree Space:   231.8 MB = 226333 Blocks\nBlock size:   1024 Byte\n")).toBe(80867 * 1024);
  expect(partcloneUse("Reading Super Block")).toBeNull();
});
