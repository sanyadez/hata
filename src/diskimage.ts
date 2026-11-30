/**
 * An image of a disk or of one partition, kept as files in a folder, and a disk or a partition put back from it.
 *
 * The folder holds `hata-image.json` (written last: a folder without it is not a whole image), the partition
 * table as `sfdisk -d` gives it, the disk's first MiB (boot code, a GPT's header and the gap before the first
 * partition), and one file per partition: what partclone reads of a file system it knows — only the blocks in use
 * — or the partition's bytes as they are, compressed with zstd. Each file's SHA-256 is in the description and is
 * checked before anything is written back.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { record } from "./activity";
import { DATA_DIR, SECRETS_DIR } from "./config";
import { connected, diskLabel, type Disk, type Volume } from "./disks";
import { familyOf, MIB } from "./format";
import { claimWhole, diskTurn, onlyHata, settleDevices, withoutMounts, type Failure } from "./mounting";
import { installCommand, PATH, run } from "./packages";

export const MANIFEST = "hata-image.json";
const TABLE = "table.sfdisk";
const HEAD = "head.bin";
/** The disk's start kept as it is: the boot code, the table and the room before the first partition */
const HEAD_BYTES = MIB;

/** How a partition is kept */
export type How = "partclone" | "raw" | "swap";

export interface ImagePart {
  /** Its number on the disk it was taken from */
  number: number;
  /** Where it began and how large it was, bytes */
  start: number;
  size: number;
  fs: string;
  label: string;
  uuid: string;
  how: How;
  /** partclone's program for it: partclone.<tool> */
  tool: string;
  /** The file in the folder; "" for swap (made anew) */
  file: string;
  /** What the program gave before compression, bytes: what a restore reads */
  bytes: number;
  /** The file's size and SHA-256 */
  stored: number;
  sha256: string;
}

export interface ImageManifest {
  hata: 1;
  kind: "disk" | "part";
  taken: number;
  by: string;
  source: { model: string; serial: string; size: number; name: string; table: string; sectorSize: number };
  /** Read past unreadable places: what could not be read is zeros in the image */
  rescue: boolean;
  head: { file: string; bytes: number; sha256: string } | null;
  table: string | null;
  parts: ImagePart[];
}

// ---- pure ----

/** partclone's program for a file system, or null: it is kept byte for byte */
export function partcloneTool(fstype: string): string | null {
  const fs = familyOf(fstype);
  return fs ? { ext4: "extfs", vfat: "fat", exfat: "exfat", ntfs: "ntfs", btrfs: "btrfs", xfs: "xfs" }[fs] : null;
}

export function howOf(volume: { fstype: string; swap?: boolean }): How {
  if (volume.fstype === "swap") return "swap";
  return partcloneTool(volume.fstype) ? "partclone" : "raw";
}

/** A partition of a disk by its number, as the kernel names it (`sdb2`, `nvme0n1p2`, `mmcblk0p2`) */
export const partPath = (disk: string, n: number): string => `${disk}${/\d$/.test(disk) ? "p" : ""}${n}`;

/**
 * The table as sfdisk dumped it, made to be written on another disk: its own name on every line, and no end
 * of its own — sfdisk puts the end where the new disk ends.
 */
export function tableFor(dump: string, target: string): string {
  return dump
    .split("\n")
    .filter((line) => !/^(device|last-lba):/.test(line.trim()))
    .map((line) => line.replace(/^\s*\S+?(\d+)\s*:/, (_, n: string) => `${partPath(target, Number(n))} :`))
    .join("\n");
}

/** How large a disk must be to take the image: up to the end of its last partition, and a GPT's copy at the end */
export function neededBytes(m: Pick<ImageManifest, "parts" | "source">): number {
  const end = Math.max(HEAD_BYTES, ...m.parts.map((p) => p.start + p.size));
  return end + (m.source.table === "gpt" ? 34 * m.source.sectorSize : 0);
}

const FILE_RE = /^[a-z0-9][a-z0-9.-]{0,40}$/;
const HEX_RE = /^[0-9a-f]{64}$/;

/** The description read back and checked: what does not fit is refused, never guessed */
export function readManifest(value: unknown): ImageManifest | null {
  const m = value as ImageManifest | null;
  if (!m || typeof m !== "object" || m.hata !== 1 || (m.kind !== "disk" && m.kind !== "part")) return null;
  const s = m.source;
  if (!s || typeof s.size !== "number" || typeof s.model !== "string" || typeof s.serial !== "string" || typeof s.name !== "string" || typeof s.sectorSize !== "number" || typeof s.table !== "string") return null;
  if (!Array.isArray(m.parts) || !m.parts.length || (m.kind === "part" && m.parts.length !== 1)) return null;
  for (const p of m.parts) {
    if (!p || typeof p !== "object" || !Number.isInteger(p.number) || p.number < 1 || typeof p.start !== "number" || typeof p.size !== "number" || p.size <= 0) return null;
    if (!["partclone", "raw", "swap"].includes(p.how) || typeof p.fs !== "string" || typeof p.label !== "string" || typeof p.uuid !== "string") return null;
    if (p.how === "partclone" && partcloneTool(p.fs) !== p.tool) return null;
    if (p.how !== "swap" && (!FILE_RE.test(p.file) || !HEX_RE.test(p.sha256) || typeof p.bytes !== "number")) return null;
  }
  if (m.kind === "disk") {
    if (typeof m.table !== "string" || !m.head || !FILE_RE.test(m.head.file) || !HEX_RE.test(m.head.sha256)) return null;
  }
  return m;
}

/** "WDC WD5000LPVX 2026-11-30": a folder name of the disk or partition and the day */
export function imageName(what: string, at: Date): string {
  const day = at.toISOString().slice(0, 10);
  const plain = what.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "disk";
  return `${plain}-${day}`;
}

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,79}$/;

/** partclone's word on what it will read: "Space in use:  82.8 MB = 80867 Blocks" and "Block size: 1024 Byte" */
export function partcloneUse(text: string): number | null {
  const blocks = /Space in use:.*?=\s*(\d+)\s*Blocks/i.exec(text);
  const size = /Block size:\s*(\d+)\s*Byte/i.exec(text);
  return blocks && size ? Number(blocks[1]) * Number(size[1]) : null;
}

// ---- reading and writing ----

const gb = (bytes: number) => (bytes / 1e9).toFixed(1);

/** The tools an image needs: zstd always, partclone for file systems it knows */
function lacking(parts: { how: How }[]): Failure | null {
  if (!Bun.which("zstd", { PATH })) return { error: "image.noTool", needs: { package: "zstd", install: installCommand("zstd") } };
  if (parts.some((p) => p.how === "partclone") && !Bun.which("partclone.extfs", { PATH })) return { error: "image.noTool", needs: { package: "partclone", install: installCommand("partclone") } };
  return null;
}

/** The device under a folder: the longest mount point it lies in */
function deviceOf(folder: string): string {
  let best = "";
  let device = "";
  for (const line of readFileSync("/proc/self/mounts", "utf8").split("\n")) {
    const [source, point] = line.split(" ");
    if (!source || !point) continue;
    const at = point.replace(/\\040/g, " ");
    if ((folder === at || folder.startsWith(at === "/" ? "/" : at + "/")) && at.length > best.length) {
      best = at;
      device = source;
    }
  }
  return device;
}

const inside = (path: string, dir: string) => path === dir || path.startsWith(dir.endsWith("/") ? dir : dir + "/");

/** Where an image may be written: a folder that is there, not the system's own, not Hata's state, not on the disk read */
function checkFolder(dir: string, source: Disk): string | null {
  if (typeof dir !== "string" || !dir.startsWith("/")) return "image.badFolder";
  const abs = resolve(dir);
  if (["/proc", "/sys", "/dev"].some((v) => inside(abs, v)) || [DATA_DIR, SECRETS_DIR].some((v) => inside(abs, resolve(v)))) return "image.badFolder";
  try {
    if (!statSync(abs).isDirectory()) return "image.badFolder";
  } catch {
    return "image.badFolder";
  }
  const devices = [source.path, ...source.volumes.map((v) => v.path)];
  if (devices.includes(deviceOf(abs))) return "image.sameDisk";
  try {
    const here = statSync(abs).dev;
    if (source.volumes.some((v) => statSync(v.path).rdev === here)) return "image.sameDisk";
  } catch {}
  return null;
}

/** Runs `cmd`, its output compressed by zstd into `file`; counts what it gave and hashes what is kept */
async function takeInto(cmd: string[], file: string, stop: AbortSignal | undefined, onBytes: (n: number) => void, onErr: (text: string) => void): Promise<{ bytes: number; stored: number; sha256: string } | { error: string }> {
  const source = Bun.spawn({ cmd, stdout: "pipe", stderr: "pipe", stdin: "ignore", signal: stop, env: { ...process.env, PATH, LC_ALL: "C" } });
  const zstd = Bun.spawn({ cmd: ["zstd", "-q", "-T0", "-3", "-c"], stdin: "pipe", stdout: "pipe", stderr: "pipe", signal: stop, env: { ...process.env, PATH } });
  const hash = new Bun.CryptoHasher("sha256");
  const out = Bun.file(file).writer({ highWaterMark: 4 * MIB });
  let bytes = 0;
  let stored = 0;
  const said: string[] = [];
  const errs = (async () => {
    for await (const chunk of source.stderr.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>)) {
      said.push(chunk);
      onErr(said.join(""));
    }
  })();
  const feed = (async () => {
    for await (const chunk of source.stdout) {
      bytes += chunk.length;
      onBytes(bytes);
      zstd.stdin.write(chunk);
      await zstd.stdin.flush();
    }
    await zstd.stdin.end();
  })();
  const keep = (async () => {
    for await (const chunk of zstd.stdout) {
      stored += chunk.length;
      hash.update(chunk);
      out.write(chunk);
    }
    await out.end();
  })();
  try {
    await Promise.all([feed, keep, errs]);
  } catch {}
  const [a, b] = await Promise.all([source.exited, zstd.exited]);
  if (stop?.aborted) return { error: "stopped" };
  if (a !== 0) return { error: said.join("").replace(/\r/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean).slice(-4).join(" ") || `exit ${a}` };
  if (b !== 0) return { error: `zstd: exit ${b}` };
  return { bytes, stored, sha256: hash.digest("hex") };
}

/** The SHA-256 of a file, read once */
async function sha256Of(file: string, stop?: AbortSignal, onBytes: (n: number) => void = () => {}): Promise<string> {
  const hash = new Bun.CryptoHasher("sha256");
  let n = 0;
  for await (const chunk of Bun.file(file).stream()) {
    if (stop?.aborted) throw new Error("stopped");
    hash.update(chunk);
    n += chunk.length;
    onBytes(n);
  }
  return hash.digest("hex");
}

/** Decompresses `file` into `cmd`'s input; counts what was given */
async function putBack(file: string, cmd: string[], stop: AbortSignal | undefined, onBytes: (n: number) => void): Promise<string | null> {
  const zstd = Bun.spawn({ cmd: ["zstd", "-q", "-dc", file], stdout: "pipe", stderr: "pipe", stdin: "ignore", signal: stop, env: { ...process.env, PATH } });
  const target = Bun.spawn({ cmd, stdin: "pipe", stdout: "pipe", stderr: "pipe", signal: stop, env: { ...process.env, PATH, LC_ALL: "C" } });
  let bytes = 0;
  const feed = (async () => {
    for await (const chunk of zstd.stdout) {
      bytes += chunk.length;
      onBytes(bytes);
      target.stdin.write(chunk);
      await target.stdin.flush();
    }
    await target.stdin.end();
  })();
  const [err] = await Promise.all([new Response(target.stderr).text(), new Response(target.stdout).text(), feed.catch(() => {})]);
  const [a, b] = await Promise.all([zstd.exited, target.exited]);
  if (stop?.aborted) return "stopped";
  if (a !== 0) return `zstd: exit ${a}`;
  if (b !== 0) return err.replace(/\r/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean).slice(-4).join(" ") || `exit ${b}`;
  return null;
}

/** Lines a job's progress reads, at most every 2 s */
function progress(log: (line: string) => void, total: () => number) {
  let last = 0;
  return (done: number, force = false) => {
    if (!force && Date.now() - last < 2000) return;
    last = Date.now();
    log(`  ${gb(done)} GB of ${gb(Math.max(done, total()))} GB`);
  };
}

export interface ImageAsk {
  /** A partition of the disk; "" — the whole disk */
  part: string;
  /** The folder the image's folder is made in, and that folder's name */
  dir: string;
  name: string;
  /** Read on past places that cannot be read */
  rescue: boolean;
}

interface Planned {
  disk: Disk;
  volumes: Volume[];
  folder: string;
  /** What will be read, bytes: the room the image may take before it is compressed */
  estimate: number;
}

async function planTake(name: string, seen: { serial: string; size: number }, ask: ImageAsk): Promise<Planned | Failure> {
  const disk = (await connected()).find((d) => d.name === name);
  if (!disk || !existsSync(disk.path)) return { error: "disk.unknown" };
  if (disk.serial !== seen.serial || disk.size !== seen.size) return { error: "disk.changed" };
  const volumes = ask.part ? disk.volumes.filter((v) => v.path === ask.part && v.kind === "part") : disk.volumes.filter((v) => v.kind === "part");
  if (ask.part && !volumes.length) return { error: "disk.unknown" };
  if (!ask.part && !volumes.length) return { error: "image.noTable" };
  const bad = checkFolder(ask.dir, disk);
  if (bad) return { error: bad };
  if (!NAME_RE.test(ask.name) || ask.name.includes("..")) return { error: "image.badName" };
  const folder = join(resolve(ask.dir), ask.name);
  if (existsSync(folder)) return { error: "image.exists" };
  const free = onlyHata(volumes);
  if (free) return free;
  const missing = lacking(volumes.map((v) => ({ how: howOf(v) })));
  if (missing) return missing;
  const estimate = volumes.reduce((sum, v) => sum + (howOf(v) === "swap" ? 0 : howOf(v) === "raw" || v.used == null ? v.size : v.used), 0) + (ask.part ? 0 : HEAD_BYTES);
  try {
    const room = statfsSync(resolve(ask.dir));
    // what partclone reads is compressed, yet a full disk of photos hardly shrinks: room for all of it
    if (room.bavail * room.bsize < estimate) return { error: "image.noRoom", message: `${gb(estimate)} GB` };
  } catch {}
  return { disk, volumes, folder, estimate };
}

/**
 * Takes an image of a disk (every partition and its table) or of one partition into a new folder. Hata's own
 * folders on it are let go meanwhile and connected again after; anything else mounted there refuses it.
 * `dry` — only what can be refused is asked.
 */
export function takeImage(name: string, seen: { serial: string; size: number }, ask: ImageAsk, user: string, log: (line: string) => void = () => {}, dry = false, stop?: AbortSignal): Promise<{ folder: string; manifest: ImageManifest | null } | Failure> {
  return diskTurn(async () => {
    const planned = await planTake(name, seen, ask);
    if ("error" in planned) return planned;
    if (dry) return { folder: planned.folder, manifest: null };
    const { disk, volumes, folder } = planned;
    mkdirSync(folder, { recursive: false });
    let whole = false;
    const fail = (f: Failure): Failure => {
      if (!whole) rmSync(folder, { recursive: true, force: true });
      return f;
    };
    // what each partition turned out to hold, as partclone says once it starts
    const known = new Map<string, number>();
    let doneBefore = 0;
    const total = () => volumes.reduce((sum, v) => sum + (known.get(v.path) ?? (howOf(v) === "swap" ? 0 : howOf(v) === "raw" || v.used == null ? v.size : v.used)), 0);
    const tell = progress(log, total);
    const outcome = await withoutMounts(volumes, async (): Promise<ImageManifest | Failure> => {
      const manifest: ImageManifest = {
        hata: 1,
        kind: ask.part ? "part" : "disk",
        taken: Date.now(),
        by: user,
        source: { model: disk.model, serial: disk.serial, size: disk.size, name: disk.name, table: "", sectorSize: 512, },
        rescue: ask.rescue,
        head: null,
        table: null,
        parts: [],
      };
      const dump = await run(["sfdisk", "-d", disk.path], 30_000);
      if (dump.code === 0) {
        manifest.source.table = /^label:\s*(\S+)/m.exec(dump.out)?.[1] ?? "";
        manifest.source.sectorSize = Number(/^sector-size:\s*(\d+)/m.exec(dump.out)?.[1] ?? 512);
      } else if (!ask.part) return { error: "image.noTable" };
      const json = await run(["sfdisk", "-J", disk.path], 30_000);
      const starts = new Map<string, number>();
      try {
        for (const p of JSON.parse(json.out).partitiontable.partitions) starts.set(String(p.node), Number(p.start) * manifest.source.sectorSize);
      } catch {}
      if (!ask.part) {
        log(`Keeping the partition table and the disk's first MiB of ${disk.path}`);
        manifest.table = TABLE;
        writeFileSync(join(folder, TABLE), dump.out);
        const head = await takeInto(["dd", `if=${disk.path}`, `bs=${HEAD_BYTES}`, "count=1", "status=none"], join(folder, HEAD + ".zst"), stop, () => {}, () => {});
        if ("error" in head) return { error: head.error === "stopped" ? "disk.stopped" : "image.failed", message: head.error };
        manifest.head = { file: HEAD + ".zst", bytes: head.bytes, sha256: head.sha256 };
      }
      for (const v of volumes) {
        const number = Number(/(\d+)$/.exec(v.path)?.[1] ?? 0);
        const how = howOf(v);
        const tool = partcloneTool(v.fstype) ?? "";
        const part: ImagePart = { number, start: starts.get(v.path) ?? 0, size: v.size, fs: v.fstype, label: v.label, uuid: v.uuid, how, tool: how === "partclone" ? tool : "", file: "", bytes: 0, stored: 0, sha256: "" };
        if (how === "swap") {
          log(`${v.path}: swap — made anew when put back`);
          manifest.parts.push(part);
          continue;
        }
        part.file = `p${number}.${how === "partclone" ? tool : "raw"}.zst`;
        log(`${v.path}: ${how === "partclone" ? `${v.fstype}, only what is in use (partclone.${tool})` : "byte for byte"}`);
        const cmd = how === "partclone" ? [`partclone.${tool}`, "-c", ...(ask.rescue ? ["-R"] : []), "-s", v.path, "-o", "-", "-L", "/dev/null"] : ["dd", `if=${v.path}`, "bs=4M", "status=none", ...(ask.rescue ? ["conv=noerror,sync", "iflag=direct"] : [])];
        const got = await takeInto(
          cmd,
          join(folder, part.file),
          stop,
          (n) => tell(doneBefore + n),
          (text) => {
            const use = partcloneUse(text);
            if (use !== null) known.set(v.path, use);
          },
        );
        if ("error" in got) return { error: got.error === "stopped" ? "disk.stopped" : "image.failed", message: `${v.path}: ${got.error}` };
        Object.assign(part, got);
        known.set(v.path, got.bytes);
        doneBefore += got.bytes;
        tell(doneBefore, true);
        manifest.parts.push(part);
      }
      writeFileSync(join(folder, MANIFEST), JSON.stringify(manifest, null, 2) + "\n");
      whole = true;
      return manifest;
    });
    if ("error" in outcome) return fail(outcome);
    const manifest = outcome.done;
    if ("error" in manifest) return fail(manifest);
    if (outcome.back.length) log(`Not connected again: ${outcome.back.join("; ")}`);
    const stored = manifest.parts.reduce((s, p) => s + p.stored, 0);
    log(`Done: ${folder} (${gb(stored)} GB)`);
    record("system.disk.image", { user, detail: `${ask.part || diskLabel(disk)} → ${folder}` });
    return { folder, manifest };
  }, "long");
}

/** An image's description from its folder, or why it cannot be one */
export function imageAt(folder: string): { manifest: ImageManifest; folder: string } | Failure {
  if (typeof folder !== "string" || !folder.startsWith("/")) return { error: "image.notImage" };
  const abs = resolve(folder);
  if (["/proc", "/sys", "/dev"].some((v) => inside(abs, v))) return { error: "image.notImage" };
  let manifest: ImageManifest | null = null;
  try {
    manifest = readManifest(JSON.parse(readFileSync(join(abs, MANIFEST), "utf8")));
  } catch {}
  if (!manifest) return { error: "image.notImage" };
  for (const file of [...manifest.parts.map((p) => p.file).filter(Boolean), ...(manifest.head ? [manifest.head.file] : []), ...(manifest.table ? [manifest.table] : [])]) {
    if (!existsSync(join(abs, file))) return { error: "image.missingFile", message: file };
  }
  return { manifest, folder: abs };
}

/**
 * Puts a disk or a partition back from an image: ERASES the target. A whole disk gets the table and every
 * partition; a partition the one partition of a partition's image. Every file is checked against its SHA-256
 * before anything is written. `dry` — only what can be refused is asked.
 */
export function restoreImage(name: string, seen: { serial: string; size: number }, from: string, part: string, user: string, log: (line: string) => void = () => {}, dry = false, stop?: AbortSignal): Promise<{ device: string } | Failure> {
  return diskTurn(async () => {
    const found = imageAt(from);
    if ("error" in found) return found;
    const { manifest, folder } = found;
    const disk = (await connected()).find((d) => d.name === name);
    if (!disk || !existsSync(disk.path)) return { error: "disk.unknown" };
    if (disk.serial !== seen.serial || disk.size !== seen.size) return { error: "disk.changed" };
    // the image must not lie on what it would overwrite
    const devices = part ? [part] : [disk.path, ...disk.volumes.map((v) => v.path)];
    if (devices.includes(deviceOf(folder))) return { error: "image.onTarget" };
    const missing = lacking(manifest.parts);
    if (missing) return missing;
    let target: Volume | undefined;
    if (part) {
      if (manifest.kind !== "part") return { error: "image.wholeDisk" };
      target = disk.volumes.find((v) => v.path === part && v.kind === "part");
      if (!target) return { error: "disk.unknown" };
      if (target.size < manifest.parts[0]!.size) return { error: "image.tooSmall", message: `${gb(manifest.parts[0]!.size)} GB` };
      const free = onlyHata([target]);
      if (free) return free;
    } else {
      if (manifest.kind !== "disk") return { error: "image.onePartition" };
      if (disk.size < neededBytes(manifest)) return { error: "image.tooSmall", message: `${gb(neededBytes(manifest))} GB` };
    }
    if (dry) {
      if (!part) {
        const claimed = await claimWhole(name, seen, log, true);
        if ("error" in claimed) return claimed;
      }
      return { device: part || disk.path };
    }
    // every file first: a broken image is found before the disk is touched
    const files = [...(manifest.head ? [manifest.head] : []), ...manifest.parts.filter((p) => p.file)];
    const storedTotal = files.reduce((s, f) => s + statSync(join(folder, f.file)).size, 0);
    log(`Checking the image (${gb(storedTotal)} GB)`);
    let checked = 0;
    const tellCheck = progress(log, () => storedTotal);
    for (const f of files) {
      let sum = "";
      try {
        sum = await sha256Of(join(folder, f.file), stop, (n) => tellCheck(checked + n));
      } catch {
        return { error: "disk.stopped" };
      }
      if (sum !== f.sha256) return { error: "image.damaged", message: f.file };
      checked += statSync(join(folder, f.file)).size;
    }
    log("The image is whole.");
    const total = manifest.parts.reduce((s, p) => s + p.bytes, 0) + (manifest.head?.bytes ?? 0);
    const tell = progress(log, () => total);
    let done = 0;
    const putPart = async (p: ImagePart, device: string): Promise<Failure | null> => {
      if (p.how === "swap") {
        log(`${device}: swap made anew`);
        const made = await run(["mkswap", ...(p.uuid ? ["-U", p.uuid] : []), ...(p.label ? ["-L", p.label] : []), device], 60_000);
        return made.code === 0 ? null : { error: "image.failed", message: made.err.trim() };
      }
      log(`${device}: from ${p.file}`);
      const cmd = p.how === "partclone" ? [`partclone.${p.tool}`, "-r", "-s", "-", "-O", device, "-L", "/dev/null"] : ["dd", `of=${device}`, "bs=4M", "iflag=fullblock", "conv=fsync", "status=none"];
      const failed = await putBack(join(folder, p.file), cmd, stop, (n) => tell(done + n));
      if (failed) return { error: failed === "stopped" ? "disk.stopped" : "image.failed", message: `${device}: ${failed}` };
      done += p.bytes;
      tell(done, true);
      return null;
    };
    if (target) {
      const t = target;
      const outcome = await withoutMounts([t], () => putPart(manifest.parts[0]!, t.path));
      if ("error" in outcome) return outcome;
      if (outcome.done) return outcome.done;
    } else {
      const claimed = await claimWhole(name, seen, log, false);
      if ("error" in claimed) return claimed;
      log(`Writing the disk's first MiB to ${disk.path}`);
      const head = await putBack(join(folder, manifest.head!.file), ["dd", `of=${disk.path}`, "bs=1M", "count=1", "iflag=fullblock", "conv=fsync", "status=none"], stop, () => {});
      if (head) return { error: head === "stopped" ? "disk.stopped" : "image.failed", message: head };
      done += manifest.head!.bytes;
      log(`Writing the partition table to ${disk.path}`);
      const table = await run(["sfdisk", "--no-reread", "--wipe", "never", disk.path], 60_000, {}, tableFor(readFileSync(join(folder, manifest.table!), "utf8"), disk.path));
      if (table.code !== 0) return { error: "image.failed", message: (table.err || table.out).trim() };
      await run(["partx", "-u", disk.path], 30_000);
      await run(["blockdev", "--rereadpt", disk.path], 30_000);
      await settleDevices();
      for (const p of manifest.parts) {
        const device = partPath(disk.path, p.number);
        for (let i = 0; i < 20 && !existsSync(device); i++) await Bun.sleep(500);
        if (!existsSync(device)) return { error: "image.failed", message: `${device} did not show up` };
        const failed = await putPart(p, device);
        if (failed) return failed;
      }
    }
    await settleDevices();
    log("Done.");
    record("system.disk.restoreImage", { user, detail: `${folder} → ${part || diskLabel(disk)}` });
    return { device: part || disk.path };
  }, "long");
}
