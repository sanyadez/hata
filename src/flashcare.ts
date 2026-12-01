/**
 * Erasing a disk by its own controller (TRIM of the whole disk, ATA Secure Erase, NVMe Format) and TRIM in everyday
 * life. What may be done is decided in `flash.ts`; the guards of erasing (which disk, nothing of Hata's on it, the
 * name typed) are the caller's — `mounting.ts`.
 *
 * An ATA erase sets a password on the disk for its time. Should it be cut (Hata stopped, the power gone), the disk
 * would ask that password after the next power-up: Hata keeps it in `erase-passwords.json` until the disk is seen
 * without one, and takes it off by itself (`tidy`).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SECRETS_DIR } from "./config";
import type { Disk } from "./disks";
import { ataCommands, ataEnhanced, ataTimeout, erasePassword, eraseWays, nvmeController, nvmeFormatCommand, parseAtaSecurity, parseNvmeCtrl, timerState, type EraseHow, type EraseWay, type FlashFacts, type TrimState } from "./flash";
import { readJsonFile, writeJsonAtomic } from "./fsutil";
import { installCommand, PATH, run, runLogged } from "./packages";

export interface Failure {
  error: string;
  message?: string;
  needs?: { package: string; install: string };
}

const has = (program: string): boolean => !!Bun.which(program, { PATH });
const said = (r: { out: string; err: string }): string => (r.err.trim() || r.out.trim()).split("\n").slice(-4).join("\n");
const KEPT = join(SECRETS_DIR, "erase-passwords.json");

type Kept = Record<string, string>;
const kept = (): Kept => {
  const data = readJsonFile<Kept>(KEPT, {});
  return data && typeof data === "object" ? data : {};
};
const keep = (serial: string, password: string | null): void => {
  const all = kept();
  if (password) all[serial] = password;
  else delete all[serial];
  writeJsonAtomic(KEPT, all, 0o600);
};

const sysBlock = (disk: Disk, file: string): string => {
  try {
    return readFileSync(`/sys/block/${disk.name}/${file}`, "utf8").trim();
  } catch {
    return "";
  }
};

/** The most bytes the kernel lets one discard cover on the disk; 0 — discard does not reach it */
export const discardMax = (disk: Disk): number => Number(sysBlock(disk, "queue/discard_max_bytes")) || 0;

async function ataOf(disk: Disk) {
  if (!has("hdparm") || disk.transport === "nvme") return null;
  const r = await run(["hdparm", "-I", disk.path], 20_000);
  return r.code === 0 ? parseAtaSecurity(r.out) : null;
}

async function nvmeOf(disk: Disk) {
  const controller = nvmeController(disk.path);
  if (!controller || !has("nvme")) return { caps: null, namespaces: 0 };
  const r = await run(["nvme", "id-ctrl", controller, "-o", "json"], 20_000);
  let caps = null;
  try {
    caps = parseNvmeCtrl(JSON.parse(r.out));
  } catch {}
  const base = controller.replace(/^\/dev\//, "");
  let namespaces = 0;
  try {
    namespaces = readdirSync(`/sys/class/nvme/${base}`).filter((n) => new RegExp(`^${base}n\\d+$`).test(n)).length;
  } catch {}
  return { caps, namespaces };
}

/**
 * A password Hata set on the disk and the disk still has: taken off — unlocked first when the disk locked itself.
 * Nothing when the disk is busy erasing (the commands fail and the password is kept for the next look).
 */
async function tidy(disk: Disk): Promise<void> {
  const password = disk.serial ? kept()[disk.serial] : undefined;
  if (!password) return;
  const ata = await ataOf(disk);
  if (!ata) return;
  if (!ata.enabled) return keep(disk.serial, null);
  const c = ataCommands(disk.path, password, false);
  if (ata.locked) await run(c.unlock, 30_000);
  const off = await run(c.disable, 30_000);
  if (off.code === 0 && !(await ataOf(disk))?.enabled) keep(disk.serial, null);
}

/** What is known of the disk for erasing it; `tidy` — a password Hata left on it is taken off first */
export async function flashFacts(disk: Disk, tidyFirst = true): Promise<FlashFacts> {
  if (tidyFirst) await tidy(disk);
  const [ata, nvme] = await Promise.all([ataOf(disk), nvmeOf(disk)]);
  return {
    solid: !disk.rotational,
    transport: disk.transport,
    discard: discardMax(disk),
    hdparm: has("hdparm"),
    ata,
    nvmeCli: has("nvme"),
    nvme: nvme.caps,
    namespaces: nvme.namespaces,
    ours: !!(disk.serial && kept()[disk.serial]),
  };
}

export async function waysFor(disk: Disk): Promise<{ facts: FlashFacts; ways: EraseWay[] }> {
  const facts = await flashFacts(disk);
  return { facts, ways: eraseWays(facts) };
}

/**
 * Whether the way may be used on the disk now: a refusal with its reason (`erase.why.*` in the message), a program
 * to install as `needs`.
 */
export async function mayErase(disk: Disk, how: EraseHow): Promise<Failure | null> {
  if (how === "quick" || how === "zeros") return null;
  const way = eraseWays(await flashFacts(disk)).find((w) => w.how === how);
  if (!way) return { error: "erase.notHere" };
  if (way.ok) return null;
  if (way.package) return { error: "erase.needsTool", needs: { package: way.package, install: installCommand(way.package) } };
  return { error: "erase.cannot", message: way.why ?? "" };
}

/**
 * Erases the disk by its own controller. The caller has claimed the whole disk (nothing mounted, signatures wiped).
 * `stop` ends a discard; the disk's own erase cannot be stopped once it is given.
 */
export async function eraseBy(disk: Disk, how: Exclude<EraseHow, "quick" | "zeros">, log: (line: string) => void, stop?: AbortSignal): Promise<Failure | null> {
  const refused = await mayErase(disk, how);
  if (refused) return refused;
  if (how === "discard") {
    log(`Telling the controller of ${disk.path} that every block is free (TRIM of the whole disk)`);
    let r = await runLogged(["blkdiscard", "-f", "-v", disk.path], log, 4 * 3600_000, {}, undefined, stop);
    // util-linux before 2.36 has no -f
    if (r.code !== 0 && /invalid option|unrecognized option/i.test(r.err)) r = await runLogged(["blkdiscard", "-v", disk.path], log, 4 * 3600_000, {}, undefined, stop);
    if (stop?.aborted) return { error: "disk.stopped", message: "The TRIM was stopped: a part of the disk may still hold its old blocks." };
    return r.code === 0 ? null : { error: "erase.failed", message: said(r) };
  }
  if (how === "nvme") {
    log(`The disk ${disk.path} erases itself (NVMe Format, user data erase)`);
    let r = await runLogged(nvmeFormatCommand(disk.path), log, 2 * 3600_000);
    if (r.code !== 0 && /unrecognized option|invalid option/i.test(r.err)) r = await runLogged(nvmeFormatCommand(disk.path, false), log, 2 * 3600_000);
    return r.code === 0 ? null : { error: "erase.failed", message: said(r) };
  }
  // ATA: a password of this erase, kept before it is set, so a cut erase can be undone
  const ata = await ataOf(disk);
  if (!ata) return { error: "erase.cannot", message: "noAta" };
  if (!disk.serial) return { error: "erase.cannot", message: "noSerial" };
  const password = kept()[disk.serial] ?? erasePassword(crypto.getRandomValues(new Uint8Array(6)));
  keep(disk.serial, password);
  const usb = disk.transport === "usb";
  const enhanced = ataEnhanced(ata, usb);
  const c = ataCommands(disk.path, password, enhanced);
  if (!ata.enabled) {
    log("Setting a password of this erase on the disk");
    const set = await run(c.set, 30_000);
    if (set.code !== 0) {
      if (!(await ataOf(disk))?.enabled) keep(disk.serial, null);
      return { error: "erase.failed", message: said(set) };
    }
  }
  const minutes = enhanced ? ata.enhancedMinutes : ata.minutes;
  log(`The disk ${disk.path} erases itself (ATA ${enhanced ? "Enhanced " : ""}Secure Erase)${minutes ? `: the disk says about ${minutes} min` : ""}. It cannot be stopped once given.`);
  const started = Date.now();
  const tick = setInterval(() => log(`  ${Math.round((Date.now() - started) / 60_000)} min${minutes ? ` of about ${minutes}` : ""}`), 30_000);
  const erased = await run(c.erase, ataTimeout(minutes));
  clearInterval(tick);
  if (erased.code !== 0) {
    // The answer did not come, but the command may have reached the disk, which then erases on by itself and does not
    // answer meanwhile: asked now, it hangs its bridge, which resets and drops it (seen 2026-11-30 through a USB
    // bridge). It is left alone; the password stays known, and is taken off when the disk is seen again.
    return { error: "erase.cut", message: `${said(erased)}\nThe disk may still be erasing itself${minutes ? `: it said about ${minutes} min` : ""}. Leave it as it is until then; if it does not show up again afterwards, unplug it (and its power) and plug it back. Hata takes its erase password off as soon as it sees it.` };
  }
  const after = await ataOf(disk);
  if (after && !after.enabled) {
    keep(disk.serial, null);
    return null;
  }
  // the password must not stay on the disk: taken off now, or at the next look
  await tidy(disk);
  return { error: "erase.failed", message: "The disk said it erased itself, but its password is still on." };
}

/** The weekly TRIM of the file systems and whether it reaches this disk */
export async function trimState(disk: Disk): Promise<TrimState> {
  const unit = existsSync("/lib/systemd/system/fstrim.timer") || existsSync("/usr/lib/systemd/system/fstrim.timer");
  const r = unit ? await run(["systemctl", "is-enabled", "fstrim.timer"], 10_000) : { code: 1, out: "", err: "" };
  return { timer: unit ? timerState(r.out, r.code) : "missing", reaches: discardMax(disk) > 0 };
}

/** Turns the system's weekly TRIM on */
export async function enableTrim(): Promise<Failure | null> {
  const r = await run(["systemctl", "enable", "--now", "fstrim.timer"], 30_000);
  return r.code === 0 ? null : { error: "erase.failed", message: said(r) };
}
