import { expect, test } from "bun:test";
import type { Smart } from "../src/disks";
import { grewDuring, kernelSays, slowSpots, surfaceVerdict, thin } from "../src/surface";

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
  expect(surfaceVerdict({ ...none, bad: [{ from: 0, to: 1 }], stuck: true })).toBe("stuck");
  expect(surfaceVerdict({ ...none, stuck: true, gone: true })).toBe("gone");
});
