import { expect, test } from "bun:test";
import type { Smart } from "../src/disks";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { BLOCK, grewDuring, patternStream, kernelSays, newPattern, patternAt, piecesForTests, slowSpots, surfaceVerdict, thin } from "../src/surface";

const reading = (patch: Partial<Smart> = {}): Smart => ({ passed: true, temperature: 30, powerOnHours: 1, powerCycles: 1, reallocated: 0, pending: 0, uncorrectable: 0, crc: 0, mediaErrors: null, programFails: 649, eraseFails: null, reported: 9, errorLog: 2, failingNow: [], attributes: [], wear: null, spare: null, critical: false, lastTest: null, testing: null, ...patch });

test("grewDuring: only what grew during the look, whatever was there before", () => {
  expect(grewDuring(reading(), reading())).toEqual({});
  expect(grewDuring(reading(), reading({ programFails: 700, reported: 12, crc: 1 }))).toEqual({ programFails: 51, reported: 3, crc: 1 });
  // a counter the disk stopped giving, or a disk gone, is no growth
  expect(grewDuring(reading(), reading({ reported: null }))).toEqual({});
  expect(grewDuring(reading(), null)).toEqual({});
});

test("kernelSays: the disk's own troubles and USB going wrong, nothing else", () => {
  const journal = [
    "2026-11-30T02:12:00 test kernel: sd 6:0:0:0: [sdd] tag#0 FAILED Result: hostbyte=DID_OK driverbyte=DRIVER_OK",
    "2026-11-30T02:12:00 test kernel: sd 6:0:0:0: [sdd] tag#0 Sense Key : Medium Error [current]",
    "2026-11-30T02:12:00 test kernel: I/O error, dev sdd, sector 41943040 op 0x0:(READ)",
    "2026-11-30T02:12:01 test kernel: I/O error, dev sdc, sector 8 op 0x0:(READ)",
    "2026-11-30T02:12:01 test kernel: I/O error, dev sddx, sector 8 op 0x0:(READ)",
    "2026-11-30T02:12:02 test kernel: usb 2-1: reset high-speed USB device number 3 using xhci_hcd",
    "2026-11-30T02:12:03 test kernel: [sdd] Attached SCSI removable disk",
  ].join("\n");
  expect(kernelSays(journal, ["sdd"])).toEqual([0, 1, 2, 5].map((i) => journal.split("\n")[i]));
  const many = Array.from({ length: 50 }, (_, i) => `I/O error, dev sdd, sector ${i}`).join("\n");
  const said = kernelSays(many, ["sdd"], 10);
  expect(said).toHaveLength(10);
  expect(said.at(-1)).toBe("… 41 more");
});

test("thin: fewer points, a dip kept", () => {
  const points = Array.from({ length: 1000 }, (_, i) => ({ at: i, mbps: i === 501 ? 3 : 200, temp: i === 502 ? 60 : 40 }));
  const fewer = thin(points, 100);
  expect(fewer).toHaveLength(100);
  expect(fewer.some((p) => p.mbps === 3 && p.temp === 60)).toBe(true);
  expect(thin(points.slice(0, 10), 100)).toHaveLength(10);
});

test("surfaceVerdict: worst first", () => {
  const points = Array.from({ length: 10 }, (_, i) => ({ at: i, mbps: 200, temp: null }));
  const none = { gone: false, stuck: false, stopped: false, bad: [], grew: {}, kernel: [], points };
  expect(surfaceVerdict(none)).toBe("fine");
  expect(surfaceVerdict({ ...none, points: points.map((p, i) => (i === 4 ? { ...p, mbps: 12 } : p)) })).toBe("slowSpots");
  expect(slowSpots(points.slice(0, 3))).toBe(0);
  expect(surfaceVerdict({ ...none, stopped: true })).toBe("stopped");
  // a cable's errors and the error log alone are not the surface's
  expect(surfaceVerdict({ ...none, grew: { crc: 3, errorLog: 1 } })).toBe("fine");
  expect(surfaceVerdict({ ...none, kernel: ["usb 2-1: reset high-speed USB device"] })).toBe("fine");
  expect(surfaceVerdict({ ...none, kernel: ["I/O error, dev sdd, sector 8"] })).toBe("kernel");
  expect(surfaceVerdict({ ...none, grew: { programFails: 2 }, stopped: true })).toBe("grew");
  expect(surfaceVerdict({ ...none, grew: { programFails: 2 }, bad: [{ from: 0, to: 1 }] })).toBe("unreadable");
  expect(surfaceVerdict({ ...none, bad: [{ from: 0, to: 1, why: "read" }, { from: 1, to: 2, why: "differs" }] })).toBe("differs");
  expect(surfaceVerdict({ ...none, bad: [{ from: 0, to: 1 }], stuck: true })).toBe("stuck");
  expect(surfaceVerdict({ ...none, stuck: true, gone: true })).toBe("gone");
});


test("patternAt: the same bytes every time, other ones elsewhere and under another key", async () => {
  const p = await newPattern();
  const a = await patternAt(p, BLOCK * 3, 4096);
  expect(Buffer.from(a).equals(Buffer.from(await patternAt(p, BLOCK * 3, 4096)))).toBe(true);
  expect(Buffer.from(a).equals(Buffer.from(await patternAt(p, BLOCK * 4, 4096)))).toBe(false);
  expect(Buffer.from(a).equals(Buffer.from(await patternAt(await newPattern(), BLOCK * 3, 4096)))).toBe(false);
  // a part of a block is the start of the whole one; nothing to squeeze
  expect(Bun.gzipSync((await patternAt(p, 0, BLOCK)) as Uint8Array<ArrayBuffer>).length).toBeGreaterThan(BLOCK);
  expect(Buffer.from(a).equals(Buffer.from((await patternAt(p, BLOCK * 3, BLOCK)).subarray(0, 4096)))).toBe(true);
});

// O_DIRECT needs a real file system: the folder of the repository, not a tmpfs
test("a piece written and read back; one byte changed is found where it is", async () => {
  const dir = mkdtempSync(join(import.meta.dir, ".surface-"));
  try {
    const file = join(dir, "disk");
    const size = BLOCK * 2 + 512 * 8;
    const p = await newPattern();
    const wrote = await piecesForTests.writePiece(file, 0, size, p, undefined, () => {});
    expect("ms" in wrote).toBe(true);
    expect(readFileSync(file).length).toBe(size);
    const read = await piecesForTests.readPiece(file, 0, size, undefined, () => {}, p);
    expect("ms" in read && read.differs).toBe(null);
    // the second half alone, from its own place
    const half = await piecesForTests.readPiece(file, BLOCK, BLOCK + 4096, undefined, () => {}, p);
    expect("ms" in half && half.differs).toBe(null);
    // the disk gave back less than asked
    const short = await piecesForTests.readPiece(file, 0, size + BLOCK, undefined, () => {}, p);
    expect("ms" in short && short.differs).toBe("fewer bytes came back than were written");
    const fd = openSync(file, "r+");
    writeSync(fd, new Uint8Array([readFileSync(file)[BLOCK + 1000]! ^ 0xff]), 0, 1, BLOCK + 1000);
    closeSync(fd);
    const bad = await piecesForTests.readPiece(file, 0, size, undefined, () => {}, p);
    expect("ms" in bad && bad.differs).toBe(`${(BLOCK + 1000).toLocaleString("en")} bytes from the start`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// a failing disk drops off mid-write: dd dies, and that must end the piece, never the server (2026-11-30)
test("dd dying while the pattern is written ends the piece with an error", async () => {
  const p = await newPattern();
  const wrote = await piecesForTests.writePiece("/dev/full", 0, BLOCK * 16, p, undefined, () => {});
  expect("error" in wrote).toBe(true);
});

test("the pattern's stream gives the same bytes as its blocks, made one at a time", async () => {
  const p = await newPattern();
  const size = BLOCK * 2 + 4096;
  const got = new Uint8Array(await new Response(patternStream(p, BLOCK, size)).arrayBuffer());
  expect(got.length).toBe(size);
  const want = new Uint8Array([...(await patternAt(p, BLOCK)), ...(await patternAt(p, BLOCK * 2)), ...(await patternAt(p, BLOCK * 3, 4096))]);
  expect(Bun.hash(got)).toBe(Bun.hash(want));
});

test("slowedAt: where writing slowed for good, not a dip", async () => {
  const { slowedAt } = await import("../src/surface");
  const at = (speeds: number[]) => speeds.map((mbps, i) => ({ at: i * 1e9, mbps, temp: null }));
  expect(slowedAt(at([210, 205, 212, 208, 209, 207, 30, 28, 29, 27, 28]))).toEqual({ at: 6e9, from: 209, to: 28 });
  expect(slowedAt(at([210, 205, 212, 208, 30, 207, 209, 210, 206, 211]))).toBeNull();
  expect(slowedAt(at([210, 205]))).toBeNull();
});
