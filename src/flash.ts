/**
 * Erasing a disk by its own controller and keeping a flash disk well: what a disk says it can do, and which way of
 * erasing it Hata may use. Everything here is a pure function — the running part is in `flashcare.ts`.
 *
 * - discard (TRIM of the whole disk): the controller marks every block free. Seconds; works wherever discard reaches
 *   the disk — a USB bridge often does not pass it.
 * - ATA Secure Erase: the disk erases itself (an SSD drops its keys or erases every block; a hard disk writes
 *   itself over). Needs a password set for the time of the erase; a disk "frozen" by the computer's firmware refuses.
 * - NVMe Format with "user data erase": the same for an NVMe disk, one namespace.
 */

export type EraseHow = "quick" | "zeros" | "discard" | "ata" | "nvme";
export const ERASE_HOWS: EraseHow[] = ["quick", "zeros", "discard", "ata", "nvme"];
export const isEraseHow = (v: unknown): v is EraseHow => typeof v === "string" && (ERASE_HOWS as string[]).includes(v);

/** What `hdparm -I` says under "Security:" */
export interface AtaSecurity {
  supported: boolean;
  /** A password is set: the disk asks it after every power-up once locked */
  enabled: boolean;
  locked: boolean;
  /** The computer's firmware froze the security commands until the next power-up */
  frozen: boolean;
  enhanced: boolean;
  /** The disk's own estimate, minutes; null — it does not say */
  minutes: number | null;
  enhancedMinutes: number | null;
}

/** The "Security:" part of `hdparm -I`; null — there is none (the disk or the bridge to it does not tell) */
export function parseAtaSecurity(text: string): AtaSecurity | null {
  const at = text.search(/^Security:\s*$/m);
  if (at < 0) return null;
  // the part ends at the next heading that starts a line
  const rest = text.slice(at).split("\n").slice(1);
  const end = rest.findIndex((line) => /^\S/.test(line));
  const lines = (end < 0 ? rest : rest.slice(0, end)).map((l) => l.trim());
  const flag = (word: string): boolean => lines.some((l) => new RegExp(`^${word}\\b`).test(l));
  const not = (word: string): boolean => lines.some((l) => new RegExp(`^not\\s+${word}\\b`).test(l));
  const times = lines.join(" ");
  const time = (what: string): number | null => {
    const m = new RegExp(`(\\d+|more than \\d+)\\s*min for ${what}`, "i").exec(times);
    if (!m) return null;
    const n = Number(/\d+/.exec(m[1]!)![0]);
    return Number.isFinite(n) ? n : null;
  };
  const enhanced = lines.some((l) => /supported:\s*enhanced erase/.test(l));
  return {
    supported: flag("supported") && !not("supported"),
    enabled: flag("enabled") && !not("enabled"),
    locked: flag("locked") && !not("locked"),
    frozen: flag("frozen") && !not("frozen"),
    enhanced: enhanced && !lines.some((l) => /^not\s+supported:\s*enhanced erase/.test(l)),
    minutes: time("SECURITY ERASE UNIT"),
    enhancedMinutes: time("ENHANCED SECURITY ERASE UNIT"),
  };
}

/** What an NVMe controller can do, from `nvme id-ctrl -o json` */
export interface NvmeCaps {
  /** The Format NVM command is there (OACS bit 1) */
  format: boolean;
  /** A format erases every namespace at once (FNA bit 0) */
  allAtOnce: boolean;
  /** A cryptographic erase is there (FNA bit 2) */
  crypto: boolean;
}

const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && /^(0x)?[0-9a-f]+$/i.test(v) ? Number(v) : 0);

export function parseNvmeCtrl(json: unknown): NvmeCaps | null {
  if (!json || typeof json !== "object") return null;
  const o = json as Record<string, unknown>;
  if (!("oacs" in o)) return null;
  const oacs = num(o.oacs);
  const fna = num(o.fna);
  return { format: (oacs & 2) !== 0, allAtOnce: (fna & 1) !== 0, crypto: (fna & 4) !== 0 };
}

/** What is known of a disk for erasing it and for TRIM */
export interface FlashFacts {
  /** Not a spinning disk */
  solid: boolean;
  transport: string;
  /** The most bytes one discard may cover, as the kernel says; 0 — discard does not reach the disk */
  discard: number;
  /** hdparm is installed */
  hdparm: boolean;
  ata: AtaSecurity | null;
  /** nvme-cli is installed */
  nvmeCli: boolean;
  nvme: NvmeCaps | null;
  /** How many namespaces the NVMe controller has now */
  namespaces: number;
  /** Hata set the disk's password itself (an erase cut half-way) and knows it */
  ours: boolean;
}

export interface EraseWay {
  how: EraseHow;
  ok: boolean;
  /** Why it cannot be used now: a key of `erase.why.*` */
  why?: string;
  /** A program to install first */
  package?: string;
  /** The disk's own estimate, minutes */
  minutes?: number;
  /** A risk the person is told of: `usb` — a bridge may drop the disk while it erases itself */
  note?: "usb";
}

/**
 * Whether the enhanced erase is the one to give. Through a USB bridge the shorter of the two: a bridge gives up on a
 * long command (a cheap one after about 30 s) and resets itself while the disk erases on.
 */
export function ataEnhanced(a: AtaSecurity, usb: boolean): boolean {
  if (!a.enhanced) return false;
  if (!usb) return true;
  return (a.enhancedMinutes ?? Infinity) <= (a.minutes ?? Infinity);
}

/**
 * Every way of erasing the disk, whether it may be used and why not. quick and zeros always may; the others
 * only where the disk and the way to it allow.
 */
export function eraseWays(f: FlashFacts): EraseWay[] {
  const ways: EraseWay[] = [{ how: "quick", ok: true }, { how: "zeros", ok: true }];
  ways.push(f.discard > 0 ? { how: "discard", ok: true } : { how: "discard", ok: false, why: f.transport === "usb" ? "bridge" : "noDiscard" });
  if (f.transport === "nvme") {
    if (!f.nvmeCli) ways.push({ how: "nvme", ok: false, why: "needsTool", package: "nvme-cli" });
    else if (!f.nvme?.format) ways.push({ how: "nvme", ok: false, why: "noFormat" });
    else if (f.namespaces > 1) ways.push({ how: "nvme", ok: false, why: "namespaces" });
    else ways.push({ how: "nvme", ok: true });
  } else {
    const a = f.ata;
    const usb = f.transport === "usb";
    const minutes = a ? ((ataEnhanced(a, usb) ? a.enhancedMinutes : a.minutes) ?? undefined) : undefined;
    // through a USB bridge it may be cut: the bridge gives up on a long command while the disk goes on erasing
    const way = (why?: string): EraseWay => ({ how: "ata", ok: !why, ...(why ? { why } : {}), ...(minutes ? { minutes } : {}), ...(usb && !why ? { note: "usb" } : {}) });
    if (!f.hdparm) ways.push({ how: "ata", ok: false, why: "needsTool", package: "hdparm" });
    else if (!a || !a.supported) ways.push(way(f.transport === "usb" ? "bridge" : "noAta"));
    else if (a.locked && !f.ours) ways.push(way("locked"));
    else if (a.enabled && !f.ours) ways.push(way("passwordSet"));
    else if (a.frozen) ways.push(way("frozen"));
    else ways.push(way());
  }
  return ways;
}

/** The way Hata offers first: the disk's own erase, else TRIM for a flash disk, else the quick one */
export function bestWay(ways: EraseWay[], solid: boolean): EraseHow {
  const ok = (how: EraseHow) => ways.some((w) => w.how === how && w.ok);
  if (ok("nvme")) return "nvme";
  // not through a USB bridge: chosen there only by the person who has read why
  if (solid && ways.some((w) => w.how === "ata" && w.ok && !w.note)) return "ata";
  if (solid && ok("discard")) return "discard";
  return "quick";
}

/** A password for the time of an ATA erase: letters and digits only, so no shell or hdparm reads it otherwise */
export const erasePassword = (random: Uint8Array): string => "hata" + [...random.slice(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** hdparm's commands of an ATA erase: set the password, erase (the password goes with the erase) */
export function ataCommands(path: string, password: string, enhanced: boolean): { set: string[]; erase: string[]; unlock: string[]; disable: string[] } {
  const by = ["--user-master", "u"];
  return {
    set: ["hdparm", ...by, "--security-set-pass", password, path],
    erase: ["hdparm", ...by, enhanced ? "--security-erase-enhanced" : "--security-erase", password, path],
    unlock: ["hdparm", ...by, "--security-unlock", password, path],
    disable: ["hdparm", ...by, "--security-disable", password, path],
  };
}

/** How long to wait for an ATA erase: twice the disk's own estimate and half an hour more, at least an hour */
export const ataTimeout = (minutes: number | null): number => Math.max(60, (minutes ?? 120) * 2 + 30) * 60_000;

/** The NVMe namespace's controller: /dev/nvme0n1 → /dev/nvme0 */
export const nvmeController = (path: string): string | null => /^(\/dev\/nvme\d+)n\d+$/.exec(path)?.[1] ?? null;

/** nvme-cli's format of one namespace with its data erased; `force` — no question asked (nvme-cli 2) */
export const nvmeFormatCommand = (path: string, force = true): string[] => ["nvme", "format", path, "--ses=1", ...(force ? ["--force"] : []), "--timeout=3600000"];

/** The command a person would type for the way, shown in the window */
export function eraseCommand(how: EraseHow, path: string): string {
  if (how === "zeros") return `dd if=/dev/zero of=${path} bs=4M`;
  if (how === "discard") return `blkdiscard -f ${path}`;
  if (how === "ata") return `hdparm --security-set-pass … ${path}; hdparm --security-erase-enhanced … ${path}`;
  if (how === "nvme") return `nvme format ${path} --ses=1`;
  return `wipefs -a ${path}`;
}

/** Where TRIM of the file systems stands: the system's weekly timer, and whether discard reaches the disk */
export interface TrimState {
  /** enabled — the timer runs by itself; disabled — it is there but off; missing — the system has none */
  timer: "enabled" | "disabled" | "missing";
  reaches: boolean;
}

/** `systemctl is-enabled fstrim.timer` into one of three */
export function timerState(said: string, code: number): TrimState["timer"] {
  const word = said.trim().split("\n")[0] ?? "";
  if (code === 0 && /^(enabled|static|alias|indirect|enabled-runtime)$/.test(word)) return "enabled";
  if (/^(disabled|masked|masked-runtime)$/.test(word)) return "disabled";
  return "missing";
}
