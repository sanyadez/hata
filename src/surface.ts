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

/**
 * Where writing slowed down for good: a flash disk's fast cache (SLC) ran out — usual, not a fault — or the disk
 * is worn. null when it kept its speed.
 */
export function slowedAt(points: SurfaceResult["points"]): { at: number; from: number; to: number } | null {
  const known = points.filter((p): p is typeof p & { mbps: number } => p.mbps !== null);
  if (known.length < 6) return null;
  const fast = median(known.slice(0, 5).map((p) => p.mbps));
  for (let i = 2; i < known.length - 2; i++) {
    const after = median(known.slice(i).map((p) => p.mbps));
    if (known[i]!.mbps < fast / 2 && after < fast / 2) return { at: known[i]!.at, from: Math.round(fast), to: Math.round(after) };
  }
  return null;
}

/** The look's answer, worst first */
export function surfaceVerdict(r: { gone: boolean; stuck: boolean; stopped: boolean; bad: unknown[]; grew: Partial<Record<Counter, number>>; kernel: string[]; points: SurfaceResult["points"] }): SurfaceVerdict {
  if (r.gone) return "gone";
  if (r.stuck) return "stuck";
  if (r.bad.some((b) => (b as Bad).why === "differs")) return "differs";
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

/** Runs dd, feeding it or reading from it; ends when dd does, on a stop, or when the disk does not answer for too long */
async function withDd(args: string[], stop: AbortSignal | undefined, onBytes: (n: number) => void, input?: ReadableStream<Uint8Array>, take?: (out: ReadableStream<Uint8Array>) => Promise<string | null>): Promise<{ ms: number; differs: string | null } | { error: string; stuck: boolean }> {
  const started = performance.now();
  let proc;
  try {
    proc = Bun.spawn({ cmd: ["dd", ...args, "status=progress"], stdin: input ?? "ignore", stdout: take ? "pipe" : "ignore", stderr: "pipe", timeout: PIECE_TIMEOUT_MS, killSignal: "SIGKILL", signal: stop, env: { ...process.env, PATH, LC_ALL: "C" } });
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
  let differs: string | null = null;
  const taken = take ? take(proc.stdout as ReadableStream<Uint8Array>).then((d) => {
    differs = d;
    if (d) proc.kill("SIGKILL");
  }) : Promise.resolve();
  // a program waiting on a disk that does not answer cannot be killed (it waits in the kernel): neither a stop
  // nor the time limit waits for it
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ended = await Promise.race([
    Promise.all([said, taken, proc.exited]).then(([, , c]) => c),
    new Promise<"stopped">((resolve) => (stop?.aborted ? resolve("stopped") : stop?.addEventListener("abort", () => resolve("stopped"), { once: true }))),
    new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), PIECE_TIMEOUT_MS + 5000))),
  ]);
  clearTimeout(timer);
  if (ended === "stopped") return { error: "stopped", stuck: false };
  if (ended === "late") return { error: "no answer in 10 minutes", stuck: true };
  const ms = performance.now() - started;
  if (differs && differs !== SHORT) return { ms, differs };
  if (ended === 0) return { ms, differs };
  const stuck = !stop?.aborted && ms >= PIECE_TIMEOUT_MS - 1000;
  return { error: words.find((w) => /error/i.test(w)) ?? words[0] ?? (stuck ? "no answer in 10 minutes" : `dd ended with ${ended}`), stuck };
}

/** What the comparing says of a read that ended early: dd's own words come first */
const SHORT = "fewer bytes came back than were written";

// ---- the pattern written: xoshiro128** with a seed of the run's own ----
// AES-CTR was the first choice, but a processor without AES instructions (the test PC's Celeron) makes it
// 109 MB/s — slower than the disk; this one gives over 1 GB/s there and cannot be squeezed or told in advance

/** Bytes of the pattern in one go */
export const BLOCK = 4 << 20;

export interface Pattern {
  seed: Uint32Array;
}

/** A seed of this run: what is written cannot be told in advance, so the disk cannot make it smaller or fake it */
export async function newPattern(): Promise<Pattern> {
  return { seed: crypto.getRandomValues(new Uint32Array(4)) };
}

const rotl = (x: number, k: number) => (x << k) | (x >>> (32 - k));

/** The pattern's bytes from `offset` (a multiple of BLOCK) on, `length` of them (at most BLOCK): the same every time it is asked */
export async function patternAt(pattern: Pattern, offset: number, length = BLOCK): Promise<Uint8Array> {
  // each block from a state of its own (splitmix32 of the seed and the block's number), so any of them can be made alone
  let z = (pattern.seed[0]! ^ Math.floor(offset / BLOCK)) >>> 0;
  const mix = (): number => {
    z = (z + 0x9e3779b9) >>> 0;
    let x = z;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    return (x ^ (x >>> 16)) >>> 0;
  };
  let s0 = mix() ^ pattern.seed[1]!;
  let s1 = mix() ^ pattern.seed[2]!;
  let s2 = mix() ^ pattern.seed[3]!;
  let s3 = mix() | 1;
  const words = new Uint32Array(Math.ceil(length / 4));
  for (let i = 0; i < words.length; i++) {
    words[i] = Math.imul(rotl(Math.imul(s1, 5), 7), 9);
    const t = s1 << 9;
    s2 ^= s0;
    s3 ^= s1;
    s1 ^= s2;
    s0 ^= s3;
    s2 ^= t;
    s3 = rotl(s3, 11);
  }
  return new Uint8Array(words.buffer, 0, length);
}

/** Writes one piece of the pattern with the page cache out of the way, waiting until the disk says it holds it */
function writePiece(path: string, from: number, length: number, pattern: Pattern, stop: AbortSignal | undefined, onBytes: (n: number) => void) {
  return withDd([`of=${path}`, "bs=4M", "iflag=fullblock", "oflag=direct,seek_bytes", `seek=${from}`, "conv=fsync,notrunc"], stop, onBytes, patternStream(pattern, from, length, stop));
}

/**
 * The pattern of a piece as a stream dd pulls from: a block is made only when dd asks for one, so nothing piles up in
 * memory, and dd dying (a disk that drops off) only cancels the stream. Writing into dd's pipe by hand did not: a
 * write still pending when dd died ended the whole server with EPIPE (2026-11-30, a failing SSD gone mid-write).
 */
export function patternStream(pattern: Pattern, from: number, length: number, stop?: AbortSignal): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream<Uint8Array>(
    {
      async pull(c) {
        if (at >= length || stop?.aborted) return c.close();
        const size = Math.min(BLOCK, length - at);
        const block = await patternAt(pattern, from + at, size);
        at += size;
        c.enqueue(block);
      },
    },
    { highWaterMark: 0 },
  );
}

/** Reads one piece; with a pattern, also compares what came with what was written — the first place it differs */
function readPiece(path: string, from: number, length: number, stop: AbortSignal | undefined, onBytes: (n: number) => void, pattern?: Pattern) {
  const take = pattern
    ? async (out: ReadableStream<Uint8Array>): Promise<string | null> => {
        const box = new Uint8Array(BLOCK);
        let filled = 0;
        let at = 0;
        const compare = async (size: number): Promise<string | null> => {
          const want = await patternAt(pattern, from + at, size);
          if (Buffer.from(want.buffer, want.byteOffset, size).equals(Buffer.from(box.buffer, 0, size))) return null;
          let i = 0;
          while (i < size && want[i] === box[i]) i++;
          return `${(from + at + i).toLocaleString("en")} bytes from the start`;
        };
        for await (const chunk of out) {
          let used = 0;
          while (used < chunk.length) {
            const size = Math.min(BLOCK, length - at);
            const part = Math.min(size - filled, chunk.length - used);
            box.set(chunk.subarray(used, used + part), filled);
            filled += part;
            used += part;
            if (filled === size) {
              const differs = await compare(size);
              if (differs) return differs;
              at += size;
              filled = 0;
            }
          }
        }
        // fewer bytes than asked: dd says why (a read error), unless it ended well
        return at < length ? SHORT : null;
      }
    : undefined;
  return withDd([`if=${path}`, ...(take ? [] : ["of=/dev/null"]), "bs=4M", "iflag=direct,skip_bytes,count_bytes", `skip=${from}`, `count=${length}`], stop, onBytes, undefined, take);
}


type Piece = (from: number, length: number, onBytes: (n: number) => void) => Promise<{ mbps: number; read?: number | null } | { error: string; stuck: boolean; why: Bad["why"] }>;
type Bad = SurfaceResult["bad"][number];

/** Goes over the disk piece by piece; what both looks share */
async function overDisk(disk: Disk, kind: SurfaceResult["kind"], user: string, log: (line: string) => void, stop: AbortSignal | undefined, piece: (path: string) => Piece): Promise<SurfaceResult> {
  const path = lastingPath(disk);
  const size = sizeNow(path);
  if (size !== disk.size) throw new Error(`${path} is ${size ?? "?"} bytes, not ${disk.size}: not the disk that was asked for`);
  const started = Date.now();
  const before = await smartWithin(disk);
  log(kind === "read" ? `Reading ${diskLabel(disk)} (${path}), ${gb(size)} GB, piece by piece; nothing is written` : `Writing ${diskLabel(disk)} (${path}) over, ${gb(size)} GB, and reading each piece back`);
  if (before) log(`The disk's own counters before: ${COUNTERS.filter((c) => before[c] != null).map((c) => `${c} ${before[c]}`).join(", ") || "none"}`);

  const each = piece(path);
  const points: SurfaceResult["points"] = [];
  const bad: Bad[] = [];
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
    const got = await each(from, length, (n) => {
      if (Date.now() - toldAt < 5000) return;
      toldAt = Date.now();
      log(`  ${gb(from + n)} GB of ${gb(size)} GB`);
    });
    if (stop?.aborted) break;
    if ("mbps" in got) {
      stuckInRow = 0;
      badInRow = 0;
      points.push({ at: from, mbps: got.mbps, ...(got.read !== undefined ? { read: got.read } : {}), temp });
    } else {
      bad.push({ from, to: from + length, why: got.why });
      points.push({ at: from, mbps: null, temp });
      log(`${got.why === "differs" ? "Came back other than written" : got.why === "write" ? "Could not write" : "Could not read"} ${gb(from)}–${gb(from + length)} GB: ${got.error}`);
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
        log(`${BAD_IN_ROW} pieces in a row failed: the disk does not work, stopping here`);
        break;
      }
      if (bad.length >= MAX_BAD) {
        log(`${MAX_BAD} pieces failed: stopping here, going on would only wear the disk further`);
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
    kind,
    at: started,
    verdict: surfaceVerdict({ gone, stuck, stopped, bad, grew, kernel, points }),
    size,
    done,
    minutes: Math.round((Date.now() - started) / 60_000),
    points: thin(points),
    ...(kind === "write" ? { slowed: slowedAt(points) } : {}),
    bad,
    grew,
    kernel,
  };
  noteSurface(disk, result);
  if (Object.keys(grew).length) log(`The disk's own counters grew during it: ${Object.entries(grew).map(([c, n]) => `${c} +${n}`).join(", ")}`);
  if (kernel.length) log(`The kernel said meanwhile:\n${kernel.join("\n")}`);
  log(`Verdict: ${result.verdict}`);
  record(kind === "read" ? "system.disk.surface" : "system.disk.writeTest", { user, detail: `${diskLabel(disk)}: ${result.verdict}` });
  return result;
}

const mbpsOf = (bytes: number, ms: number) => Math.round((bytes / 1e6 / (ms / 1000)) * 10) / 10;

/** Reads the whole disk; `log` gets lines the job's progress reads ("  1.0 GB of 256.1 GB"), `stop` ends it where it is */
export function readSurface(disk: Disk, user: string, log: (line: string) => void, stop?: AbortSignal): Promise<SurfaceResult> {
  return overDisk(disk, "read", user, log, stop, (path) => async (from, length, onBytes) => {
    const got = await readPiece(path, from, length, stop, onBytes);
    return "ms" in got ? { mbps: mbpsOf(length, got.ms) } : { ...got, why: "read" };
  });
}

/**
 * Writes the whole disk over with a pattern of this run, piece by piece, and reads each piece back at once to
 * compare: ERASES everything on it. The caller has made sure the disk may be erased (mounting.ts).
 */
export async function writeSurface(disk: Disk, user: string, log: (line: string) => void, stop?: AbortSignal): Promise<SurfaceResult> {
  const pattern = await newPattern();
  return overDisk(disk, "write", user, log, stop, (path) => async (from, length, onBytes) => {
    const wrote = await writePiece(path, from, length, pattern, stop, onBytes);
    if (!("ms" in wrote)) return { ...wrote, why: "write" };
    const read = await readPiece(path, from, length, stop, () => {}, pattern);
    if (!("ms" in read)) return { ...read, why: "read" };
    if (read.differs) return { error: read.differs, stuck: false, why: "differs" };
    return { mbps: mbpsOf(length, wrote.ms), read: mbpsOf(length, read.ms) };
  });
}

/** For the tests: a piece written and read back on a plain file */
export const piecesForTests = { writePiece, readPiece };
