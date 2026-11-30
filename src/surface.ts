/**
 * A look over a whole disk: read from its start to its end in pieces, how fast each piece came, what could not
 * be read, how the disk's own counters moved meanwhile and what the kernel said of it. Nothing is written.
 *
 * What the disk counted before the look is not the look's business: its verdict is what happened during it,
 * so it can be run again and again and each run answers for itself.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { record } from "./activity";
import { connected, diskLabel, noteSurface, smartNow, type Counter, type Disk, type Smart, type SurfaceResult, type SurfaceVerdict } from "./disks";
import { PATH, run } from "./packages";

/** One read: big enough that starting a program for it costs nothing, small enough to say where trouble lies */
export const PIECE = 1 << 30;
/** A piece that has not come in this long is stuck: a dying disk may stop answering instead of failing */
const PIECE_TIMEOUT_MS = 10 * 60_000;
/** Enough unreadable pieces to know the answer; reading on would only wear the disk further */
const MAX_BAD = 32;
/** So many in a row and the disk does not read at all: each may take minutes on a dying disk */
const BAD_IN_ROW = 4;
const TEMP_EVERY_MS = 2 * 60_000;
/** Points kept for the chart */
const KEEP_POINTS = 600;

const COUNTERS: Counter[] = ["reallocated", "pending", "uncorrectable", "mediaErrors", "crc", "programFails", "eraseFails", "reported", "errorLog"];

/** How the disk's own counters moved between two readings: only those that grew */
export function grewDuring(before: Smart | null, after: Smart | null): Partial<Record<Counter, number>> {
  const out: Partial<Record<Counter, number>> = {};
  if (!before || !after) return out;
  for (const counter of COUNTERS) {
    const a = before[counter];
    const b = after[counter];
    if (typeof a === "number" && typeof b === "number" && b > a) out[counter] = b - a;
  }
  return out;
}

const KERNEL_TROUBLE = /error|fail|reset|disconnect|timeout|timed out|medium|sense key|not ready|offline|abort/i;

/** The kernel's lines about the disk (by its device names) or about USB going wrong, at most `most` of them */
export function kernelSays(text: string, names: string[], most = 40): string[] {
  const own = names.filter(Boolean).map((n) => new RegExp(`\\b${n.replace(/[^A-Za-z0-9]/g, "")}\\b`));
  const lines = text.split("\n").filter((line) => KERNEL_TROUBLE.test(line) && (own.some((r) => r.test(line)) || /\busb\b.*\b(reset|disconnect)/i.test(line)));
  return lines.length > most ? [...lines.slice(0, most - 1), `… ${lines.length - most + 1} more`] : lines;
}

/** Fewer points for the chart: each bucket keeps its slowest piece, so a dip stays seen */
export function thin(points: SurfaceResult["points"], most = KEEP_POINTS): SurfaceResult["points"] {
  if (points.length <= most) return points;
  const size = Math.ceil(points.length / most);
  const out: SurfaceResult["points"] = [];
  for (let i = 0; i < points.length; i += size) {
    const bucket = points.slice(i, i + size);
    const speeds = bucket.map((p) => p.mbps).filter((v): v is number => v !== null);
    const temps = bucket.map((p) => p.temp).filter((v): v is number => v !== null);
    out.push({ at: bucket[0]!.at, mbps: speeds.length ? Math.min(...speeds) : null, temp: temps.length ? Math.max(...temps) : null });
  }
  return out;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

/** Pieces that came at a tenth of the usual speed or slower: a disk that reads them with retries */
export function slowSpots(points: SurfaceResult["points"]): number {
  const speeds = points.map((p) => p.mbps).filter((v): v is number => v !== null);
  if (speeds.length < 5) return 0;
  const usual = median(speeds);
  return speeds.filter((v) => v < usual / 10).length;
}

/** The look's answer, worst first */
export function surfaceVerdict(r: { gone: boolean; stuck: boolean; stopped: boolean; bad: unknown[]; grew: Partial<Record<Counter, number>>; kernel: string[]; points: SurfaceResult["points"] }): SurfaceVerdict {
  if (r.gone) return "gone";
  if (r.stuck) return "stuck";
  if (r.bad.length) return "unreadable";
  // a cable's errors and the disk's own log alone are not the surface's
  if (Object.keys(r.grew).some((k) => k !== "crc" && k !== "errorLog")) return "grew";
  if (r.kernel.some((line) => /error|medium|sense key|not ready/i.test(line))) return "kernel";
  if (r.stopped) return "stopped";
  if (slowSpots(r.points)) return "slowSpots";
  return "fine";
}

/** The disk's own lasting name under /dev/disk/by-id: a letter may move while hours of reading go on */
function lastingPath(disk: Disk): string {
  try {
    const names = readdirSync("/dev/disk/by-id").filter((n) => !/-part\d+$/.test(n) && !n.startsWith("wwn-"));
    const own = names.filter((n) => realpathSync(`/dev/disk/by-id/${n}`) === realpathSync(disk.path));
    // the disk's own name first: a USB bridge's may be one every bridge of its make carries
    const best = ["ata-", "nvme-", "scsi-", "usb-"].map((p) => own.find((n) => n.startsWith(p))).find(Boolean) ?? own[0];
    if (best) return `/dev/disk/by-id/${best}`;
  } catch {}
  return disk.path;
}

/** The size the kernel gives the device: what is read must be exactly the disk asked for */
function sizeNow(path: string): number | null {
  try {
    const name = realpathSync(path).replace(/^\/dev\//, "");
    return Number(readFileSync(`/sys/class/block/${name}/size`, "utf8").trim()) * 512;
  } catch {
    return null;
  }
}

export type Refusal = "disk.unknown" | "disk.changed";

/** Whether the look may start: the disk the page saw is the one here */
export async function mayReadSurface(name: string, seen: { serial: string; size: number }): Promise<{ disk: Disk } | { error: Refusal }> {
  const disk = (await connected()).find((d) => d.name === name);
  if (!disk || !existsSync(disk.path)) return { error: "disk.unknown" };
  if (disk.serial !== seen.serial || disk.size !== seen.size) return { error: "disk.changed" };
  return { disk };
}

const gb = (bytes: number) => (bytes / 1e9).toFixed(1);

/** A disk that hangs makes smartctl hang with it, beyond its own time limit: the look does not wait for it */
const smartWithin = (disk: Disk, ms = 60_000): Promise<Smart | null> => Promise.race([smartNow(disk), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);

/** Reads one piece with the page cache out of the way; the time it took, or what went wrong */
async function readPiece(path: string, from: number, length: number, stop?: AbortSignal, onBytes: (n: number) => void = () => {}): Promise<{ ms: number } | { error: string; stuck: boolean }> {
  const started = performance.now();
  let proc;
  try {
    proc = Bun.spawn({
      cmd: ["dd", `if=${path}`, "of=/dev/null", "bs=4M", "iflag=direct,skip_bytes,count_bytes", `skip=${from}`, `count=${length}`, "status=progress"],
      stdout: "ignore",
      stderr: "pipe",
      stdin: "ignore",
      timeout: PIECE_TIMEOUT_MS,
      killSignal: "SIGKILL",
      signal: stop,
      env: { ...process.env, PATH, LC_ALL: "C" },
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), stuck: false };
  }
  // dd says how far it got every second, each time on the same line
  let rest = "";
  const words: string[] = [];
  const said = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stderr) {
      const pieces = (rest + decoder.decode(chunk, { stream: true })).split(/[\r\n]/);
      rest = pieces.pop() ?? "";
      for (const piece of pieces) {
        const m = /^(\d+) bytes/.exec(piece);
        if (m) onBytes(Number(m[1]));
        else if (piece.trim() && !/records (in|out)$/.test(piece)) words.push(piece.trim());
      }
    }
  })();
  // a read the disk does not answer cannot be killed (the program waits in the kernel): a stop does not wait for it
  // neither is the time limit: the program is killed, but may stay waiting on the disk
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ended = await Promise.race([
    Promise.all([said, proc.exited]).then(([, c]) => c),
    new Promise<"stopped">((resolve) => (stop?.aborted ? resolve("stopped") : stop?.addEventListener("abort", () => resolve("stopped"), { once: true }))),
    new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), PIECE_TIMEOUT_MS + 5000))),
  ]);
  clearTimeout(timer);
  if (ended === "stopped") return { error: "stopped", stuck: false };
  if (ended === "late") return { error: "no answer in 10 minutes", stuck: true };
  const code = ended;
  const ms = performance.now() - started;
  if (code === 0) return { ms };
  const stuck = !stop?.aborted && ms >= PIECE_TIMEOUT_MS - 1000;
  return { error: words.find((w) => /error/i.test(w)) ?? words[0] ?? (stuck ? "no answer in 10 minutes" : `dd ended with ${code}`), stuck };
}

/**
 * Reads the whole disk. `log` gets a line a piece in the form the job's progress reads ("  1.0 GB of 256.1 GB");
 * `stop` ends it where it is. The result is kept with the disk and also returned.
 */
export async function readSurface(disk: Disk, user: string, log: (line: string) => void, stop?: AbortSignal): Promise<SurfaceResult> {
  const path = lastingPath(disk);
  const size = sizeNow(path);
  if (size !== disk.size) throw new Error(`${path} is ${size ?? "?"} bytes, not ${disk.size}: not the disk that was asked for`);
  const started = Date.now();
  const before = await smartWithin(disk);
  log(`Reading ${diskLabel(disk)} (${path}), ${gb(size)} GB, piece by piece; nothing is written`);
  if (before) log(`The disk's own counters before: ${COUNTERS.filter((c) => before[c] != null).map((c) => `${c} ${before[c]}`).join(", ") || "none"}`);

  const points: SurfaceResult["points"] = [];
  const bad: SurfaceResult["bad"] = [];
  let temp = before?.temperature ?? null;
  let tempAt = Date.now();
  let gone = false;
  let stuck = false;
  let stuckInRow = 0;
  let badInRow = 0;
  let done = 0;
  for (let from = 0; from < size; from += PIECE) {
    if (stop?.aborted) break;
    const length = Math.min(PIECE, size - from);
    let toldAt = Date.now();
    const got = await readPiece(path, from, length, stop, (n) => {
      if (Date.now() - toldAt < 5000) return;
      toldAt = Date.now();
      log(`  ${gb(from + n)} GB of ${gb(size)} GB`);
    });
    if (stop?.aborted) break;
    if ("ms" in got) {
      stuckInRow = 0;
      badInRow = 0;
      points.push({ at: from, mbps: Math.round((length / 1e6 / (got.ms / 1000)) * 10) / 10, temp });
    } else {
      bad.push({ from, to: from + length });
      points.push({ at: from, mbps: null, temp });
      log(`Could not read ${gb(from)}–${gb(from + length)} GB: ${got.error}`);
      if (!existsSync(path)) {
        gone = true;
        log("The disk is gone from the system");
        break;
      }
      if (got.stuck && ++stuckInRow >= 2) {
        stuck = true;
        log("The disk stopped answering");
        break;
      }
      if (++badInRow >= BAD_IN_ROW) {
        log(`${BAD_IN_ROW} pieces in a row could not be read: the disk does not read, stopping here`);
        break;
      }
      if (bad.length >= MAX_BAD) {
        log(`${MAX_BAD} pieces could not be read: stopping here, reading on would only wear the disk further`);
        break;
      }
    }
    done = from + length;
    log(`  ${gb(done)} GB of ${gb(size)} GB`);
    if (Date.now() - tempAt >= TEMP_EVERY_MS) {
      tempAt = Date.now();
      temp = (await smartWithin(disk, 20_000))?.temperature ?? temp;
    }
  }
  const stopped = !!stop?.aborted;

  // the disk may have come back under another letter after a reset of its USB bridge
  const now = gone ? null : ((await connected()).find((d) => d.serial === disk.serial && d.size === disk.size) ?? null);
  const after = now ? await smartWithin(now) : null;
  const grew = grewDuring(before, after);
  const journal = await run(["journalctl", "-k", "--no-pager", "-o", "short-iso", "--since", `@${Math.floor(started / 1000)}`], 30_000);
  const kernel = journal.code === 0 ? kernelSays(journal.out, [disk.name, now?.name ?? ""]) : [];
  const result: SurfaceResult = {
    kind: "read",
    at: started,
    verdict: surfaceVerdict({ gone, stuck, stopped, bad, grew, kernel, points }),
    size,
    done,
    minutes: Math.round((Date.now() - started) / 60_000),
    points: thin(points),
    bad,
    grew,
    kernel,
  };
  noteSurface(disk, result);
  if (Object.keys(grew).length) log(`The disk's own counters grew during it: ${Object.entries(grew).map(([c, n]) => `${c} +${n}`).join(", ")}`);
  if (kernel.length) log(`The kernel said meanwhile:\n${kernel.join("\n")}`);
  log(`Verdict: ${result.verdict}`);
  record("system.disk.surface", { user, detail: `${diskLabel(disk)}: ${result.verdict}` });
  return result;
}
