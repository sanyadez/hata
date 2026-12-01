import { expect, test } from "bun:test";
import { ataCommands, ataEnhanced, ataTimeout, bestWay, eraseWays, erasePassword, nvmeController, parseAtaSecurity, parseNvmeCtrl, timerState, type FlashFacts } from "../src/flash";

// hdparm 9.65 of a SATA SSD (the dev machine), cut to the part that matters
const HDPARM = `Commands/features:
	   *	Data Set Management TRIM supported (limit 8 blocks)
Security: 
	Master password revision code = 65534
		supported
	not	enabled
	not	locked
		frozen
	not	expired: security count
		supported: enhanced erase
	2min for SECURITY ERASE UNIT. 2min for ENHANCED SECURITY ERASE UNIT.
Logical Unit WWN Device Identifier: 0000000000000000
	NAA		: 0
`;

test("hdparm's security part is read", () => {
  expect(parseAtaSecurity(HDPARM)).toEqual({ supported: true, enabled: false, locked: false, frozen: true, enhanced: true, minutes: 2, enhancedMinutes: 2 });
  const hdd = HDPARM.replace("\t\tfrozen", "\tnot\tfrozen").replace("\t\tsupported: enhanced erase\n", "\tnot\tsupported: enhanced erase\n").replace("2min for SECURITY ERASE UNIT. 2min for ENHANCED SECURITY ERASE UNIT.", "more than 508min for SECURITY ERASE UNIT.");
  expect(parseAtaSecurity(hdd)).toMatchObject({ frozen: false, enhanced: false, minutes: 508, enhancedMinutes: null });
  expect(parseAtaSecurity("Model Number: X\n")).toBeNull();
  const locked = HDPARM.replace("\tnot\tenabled", "\t\tenabled").replace("\tnot\tlocked", "\t\tlocked");
  expect(parseAtaSecurity(locked)).toMatchObject({ enabled: true, locked: true });
});

test("an NVMe controller's abilities come from its bits", () => {
  expect(parseNvmeCtrl({ oacs: 0x17, fna: 4 })).toEqual({ format: true, allAtOnce: false, crypto: true });
  expect(parseNvmeCtrl({ oacs: 0, fna: 1 })).toEqual({ format: false, allAtOnce: true, crypto: false });
  expect(parseNvmeCtrl({})).toBeNull();
  expect(nvmeController("/dev/nvme0n1")).toBe("/dev/nvme0");
  expect(nvmeController("/dev/sda")).toBeNull();
});

const facts = (over: Partial<FlashFacts> = {}): FlashFacts => ({ solid: true, transport: "sata", discard: 1 << 30, hdparm: true, ata: parseAtaSecurity(HDPARM.replace("\t\tfrozen", "\tnot\tfrozen")), nvmeCli: false, nvme: null, namespaces: 0, ours: false, ...over });
const of = (f: FlashFacts) => Object.fromEntries(eraseWays(f).map((w) => [w.how, w.ok ? "ok" : (w.why ?? "")]));

test("which ways of erasing a disk has, and why not", () => {
  expect(of(facts())).toEqual({ quick: "ok", zeros: "ok", discard: "ok", ata: "ok" });
  expect(of(facts({ ata: parseAtaSecurity(HDPARM) })).ata).toBe("frozen");
  expect(of(facts({ transport: "usb", discard: 0, ata: null }))).toMatchObject({ discard: "bridge", ata: "bridge" });
  expect(of(facts({ hdparm: false })).ata).toBe("needsTool");
  const locked = parseAtaSecurity(HDPARM.replace("\tnot\tenabled", "\t\tenabled").replace("\tnot\tlocked", "\t\tlocked"))!;
  expect(of(facts({ ata: locked })).ata).toBe("locked");
  // a password Hata itself left (an erase cut half-way) does not stop the next one
  expect(of(facts({ ata: { ...locked, frozen: false }, ours: true })).ata).toBe("ok");
  const nvme = facts({ transport: "nvme", ata: null, nvmeCli: true, nvme: { format: true, allAtOnce: false, crypto: false }, namespaces: 1 });
  expect(of(nvme)).toEqual({ quick: "ok", zeros: "ok", discard: "ok", nvme: "ok" });
  expect(of({ ...nvme, namespaces: 2 }).nvme).toBe("namespaces");
  expect(eraseWays({ ...nvme, nvmeCli: false }).find((w) => w.how === "nvme")).toMatchObject({ ok: false, package: "nvme-cli" });
});

test("through a USB bridge: the shorter erase, said, not offered first", () => {
  const a = parseAtaSecurity(HDPARM.replace("\t\tfrozen", "\tnot\tfrozen").replace("2min for ENHANCED", "20min for ENHANCED"))!;
  const usb = eraseWays(facts({ transport: "usb", discard: 0, ata: a })).find((w) => w.how === "ata");
  expect(usb).toEqual({ how: "ata", ok: true, minutes: 2, note: "usb" });
  expect(bestWay(eraseWays(facts({ transport: "usb", discard: 0, ata: a })), true)).toBe("quick");
  expect(ataEnhanced(a, true)).toBe(false);
  expect(ataEnhanced(a, false)).toBe(true);
});

test("the way offered first", () => {
  expect(bestWay(eraseWays(facts()), true)).toBe("ata");
  expect(bestWay(eraseWays(facts({ ata: parseAtaSecurity(HDPARM) })), true)).toBe("discard");
  // a hard disk's own erase takes hours: not offered first
  expect(bestWay(eraseWays(facts({ solid: false, discard: 0 })), false)).toBe("quick");
  expect(bestWay(eraseWays(facts({ transport: "nvme", ata: null, nvmeCli: true, nvme: { format: true, allAtOnce: false, crypto: false }, namespaces: 1 })), true)).toBe("nvme");
});

test("the erase's password and commands", () => {
  const pw = erasePassword(new Uint8Array([1, 2, 255, 16, 0, 9]));
  expect(pw).toBe("hata0102ff100009");
  expect(ataCommands("/dev/sdb", pw, true).erase).toEqual(["hdparm", "--user-master", "u", "--security-erase-enhanced", pw, "/dev/sdb"]);
  expect(ataCommands("/dev/sdb", pw, false).erase[3]).toBe("--security-erase");
  expect(ataTimeout(2)).toBe(60 * 60_000);
  expect(ataTimeout(508)).toBe((508 * 2 + 30) * 60_000);
});

test("the weekly timer", () => {
  expect(timerState("enabled\n", 0)).toBe("enabled");
  expect(timerState("disabled\n", 1)).toBe("disabled");
  expect(timerState("", 1)).toBe("missing");
});
