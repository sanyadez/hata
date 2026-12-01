/**
 * Where Docker keeps its images, containers and volumes, and moving that to another disk. A system disk is
 * often small, and Docker's images fill it first.
 *
 * Docker keeps two folders: its own `data-root` (`/var/lib/docker`: containers, volumes, networks) and,
 * with the containerd image store Docker uses since version 29, containerd's `root`
 * (`/var/lib/containerd`: the images and their layers). Both move: Docker and containerd are stopped,
 * the folders copied with owners, modes, links and extended attributes (`cp -a`), `data-root` written to
 * `/etc/docker/daemon.json` and `root` to `/etc/containerd/config.toml` (each kept once as
 * `….before-hata`), both services told to wait for the disk (`RequiresMountsFor`), started again and
 * checked: the same images and containers must be there, and the containers that ran run again. Only then
 * are the old folders deleted. Anything that fails before that puts the old settings back and starts
 * Docker where it was; the copy is taken away.
 *
 * A restart of Hata in the middle leaves `docker-move.json` behind: at the next start the copy is taken
 * away and Docker started where it was, or — when the settings were already written — simply started.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statfsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { record } from "./activity";
import { AppError, listJobs, startJob, stoppable, type Job, type Log } from "./apps";
import { bus } from "./bus";
import { DATA_DIR, SECRETS_DIR, settings } from "./config";
import { api, dockerInfo, forgetRoot, listContainers, listImages } from "./docker";
import { isPlainObject, readJsonFile, writeJsonAtomic, writeTextAtomic } from "./fsutil";
import { PATH, run } from "./packages";

const DAEMON_JSON = "/etc/docker/daemon.json";
const CONTAINERD_TOML = "/etc/containerd/config.toml";
const DROPIN = "hata-place.conf";
const MARK = join(DATA_DIR, "docker-move.json");

/** File systems Docker's overlay layers work on */
const FIT = ["ext4", "ext3", "xfs", "btrfs"];
/** Places Docker must never be put: the system's own folders */
const SYSTEM = ["/", "/bin", "/boot", "/dev", "/etc", "/lib", "/lib64", "/proc", "/root", "/run", "/sbin", "/sys", "/tmp", "/usr", "/var", "/var/lib", "/home", "/mnt", "/media", "/srv", "/opt"];

const inside = (path: string, folder: string): boolean => path === folder || path.startsWith(folder.replace(/\/$/, "") + "/");

/**
 * Why Docker cannot be put at `target`, or the clean path. Pure. `roots` — where Docker's folders are now;
 * `keep` — folders it must stay out of (Hata's state, its secrets, the data folder).
 */
export function cannotPlace(target: unknown, roots: string[], keep: string[]): { error: string; detail?: Record<string, string> } | { path: string } {
  if (typeof target !== "string" || !/^\/[^\0]*$/.test(target) || target.split("/").includes("..")) return { error: "docker.placeBad" };
  const path = target.replace(/\/+$/, "") || "/";
  if (SYSTEM.includes(path)) return { error: "docker.placeSystem" };
  if (roots.some((root) => inside(path, root) || inside(root, path))) return { error: "docker.placeSame" };
  for (const folder of keep) if (inside(path, folder) || inside(folder, path)) return { error: "docker.placeKept", detail: { folder } };
  return { path };
}

/** daemon.json with `data-root` set, everything else in it kept. Pure. */
export function daemonJson(text: string | null, root: string): string {
  let config: Record<string, unknown> = {};
  if (text?.trim()) {
    const parsed = JSON.parse(text);
    if (!isPlainObject(parsed)) throw new Error(`${DAEMON_JSON} is not a JSON object`);
    config = parsed;
  }
  return JSON.stringify({ ...config, "data-root": root }, null, 2) + "\n";
}

/** containerd's config with its top-level `root` set, the rest as it was. Pure. `version` — of the file to make when there is none. */
export function containerdToml(text: string | null, root: string, version: number): string {
  const line = `root = ${JSON.stringify(root)}`;
  if (!text?.trim()) return `version = ${version}\n${line}\n`;
  const lines = text.split("\n");
  // top-level keys come before the first table
  const table = lines.findIndex((l) => /^\s*\[/.test(l));
  const end = table < 0 ? lines.length : table;
  const at = lines.slice(0, end).findIndex((l) => /^\s*root\s*=/.test(l));
  if (at >= 0) lines[at] = line;
  else {
    const version = lines.slice(0, end).findIndex((l) => /^\s*version\s*=/.test(l));
    lines.splice(version >= 0 ? version + 1 : 0, 0, line);
  }
  return lines.join("\n");
}

/** containerd's top-level `root` in its config; the default when it says none. Pure. */
export function containerdRoot(text: string | null): string {
  const lines = (text ?? "").split("\n");
  const table = lines.findIndex((l) => /^\s*\[/.test(l));
  for (const l of lines.slice(0, table < 0 ? lines.length : table)) {
    const m = /^\s*root\s*=\s*["']([^"']+)["']/.exec(l);
    if (m) return m[1]!;
  }
  return "/var/lib/containerd";
}

/** Whether `/etc/fstab` mounts something at this folder: such a disk is there at every start. Pure. */
export const inFstab = (fstab: string, mountpoint: string): boolean =>
  fstab.split("\n").some((line) => {
    const fields = line.replace(/#.*/, "").trim().split(/\s+/);
    return fields.length >= 2 && fields[1]!.replace(/\\040/g, " ") === mountpoint;
  });

const unit = (name: string) => `[Unit]\n# Written by Hata: Docker's folders are on this disk, so it waits for it\nRequiresMountsFor=${name}\n`;

export interface DockerPlace {
  /** Docker's own folder */
  docker: string;
  /** containerd's folder when a containerd of the system keeps the images; null — Docker keeps them under its own */
  containerd: string | null;
  /** The disks they lie on: mount point, file system, free room */
  disks: { path: string; fstype: string; free: number; size: number }[];
  /** Bytes they take, counted on request (`used`); null — not counted */
  used: number | null;
}

async function mountOf(path: string): Promise<{ path: string; fstype: string }> {
  let dir = path;
  while (!existsSync(dir) && dir !== "/") dir = dirname(dir);
  const r = await run(["findmnt", "-n", "-o", "TARGET,FSTYPE", "-T", dir]);
  const [target, fstype] = r.out.trim().split(/\s+/);
  return { path: target || "/", fstype: fstype || "" };
}

const containerdService = async (): Promise<boolean> => (await run(["systemctl", "is-active", "containerd"])).out.trim() === "active";

async function roots(): Promise<{ docker: string; containerd: string | null }> {
  const info = await api<{ DockerRootDir?: string }>("/info").catch(() => null);
  const docker = info?.DockerRootDir?.replace(/\/+$/, "") || "/var/lib/docker";
  const containerd = (await containerdService()) ? containerdRoot(existsSync(CONTAINERD_TOML) ? readFileSync(CONTAINERD_TOML, "utf8") : null) : null;
  return { docker, containerd };
}

async function sizeOf(paths: string[]): Promise<number> {
  const r = await run(["du", "-sxkc", ...paths.filter(existsSync)], 10 * 60_000);
  return (Number(/^(\d+)\s+total$/m.exec(r.out)?.[1]) || 0) * 1024;
}

let counted: { at: number; used: number } | null = null;

/** Where Docker keeps its data now; `count` — also how much it takes (a walk of every file: seconds to minutes) */
export async function dockerPlace(count = false): Promise<DockerPlace> {
  const r = await roots();
  const folders = [r.docker, ...(r.containerd ? [r.containerd] : [])];
  if (count) counted = { at: Date.now(), used: await sizeOf(folders) };
  const disks: DockerPlace["disks"] = [];
  for (const folder of folders) {
    const m = await mountOf(folder);
    if (disks.some((d) => d.path === m.path)) continue;
    const s = statfsSync(m.path);
    disks.push({ ...m, free: s.bavail * s.bsize, size: s.blocks * s.bsize });
  }
  return { docker: r.docker, containerd: r.containerd, disks, used: counted?.used ?? null };
}

const services = (containerd: boolean) => ["docker.socket", "docker.service", ...(containerd ? ["containerd.service"] : [])];

async function sh(cmd: string[], log: Log, timeout = 120_000): Promise<string> {
  log(`$ ${cmd.join(" ")}`);
  const r = await run(cmd, timeout);
  if (r.code !== 0) throw new Error((r.err || r.out).trim().split("\n").slice(-1)[0] || `${cmd[0]} exited with ${r.code}`);
  return r.out;
}

/** Waits for Docker to answer from `root` */
async function dockerAt(root: string, seconds = 60): Promise<boolean> {
  for (let i = 0; i < seconds; i++) {
    const info = await api<{ DockerRootDir?: string }>("/info").catch(() => null);
    if (info?.DockerRootDir?.replace(/\/+$/, "") === root) return true;
    await Bun.sleep(1000);
  }
  return false;
}

interface Mark {
  stage: "copying" | "switched";
  from: { docker: string; containerd: string | null };
  to: { docker: string; containerd: string | null };
  /** What the two files said before, null — there was none */
  daemon: string | null;
  toml: string | null;
  made: boolean;
  target: string;
}

const writeDropins = (containerd: boolean, target: string) => {
  for (const name of ["docker", ...(containerd ? ["containerd"] : [])]) {
    mkdirSync(`/etc/systemd/system/${name}.service.d`, { recursive: true });
    writeTextAtomic(`/etc/systemd/system/${name}.service.d/${DROPIN}`, unit(target));
  }
};
const dropDropins = () => {
  for (const name of ["docker", "containerd"]) rmSync(`/etc/systemd/system/${name}.service.d/${DROPIN}`, { force: true });
};
const putBack = (path: string, text: string | null) => (text === null ? rmSync(path, { force: true }) : writeTextAtomic(path, text));

/** Takes a half-made move back: the old settings, the copy away, Docker started where it was */
async function undo(mark: Mark, log: Log): Promise<void> {
  putBack(DAEMON_JSON, mark.daemon);
  if (mark.to.containerd) putBack(CONTAINERD_TOML, mark.toml);
  dropDropins();
  await run(["systemctl", "daemon-reload"]);
  await run(["systemctl", "stop", ...services(!!mark.from.containerd)], 120_000);
  for (const folder of [mark.to.docker, mark.to.containerd]) if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {});
  if (mark.made) rmSync(mark.target, { recursive: true, force: true });
  await run(["systemctl", "start", ...services(!!mark.from.containerd).reverse()], 120_000);
  forgetRoot();
  rmSync(MARK, { force: true });
  log(`Docker is back at ${mark.from.docker}`);
}

/** At the start: a move a restart of Hata cut in the middle is finished or taken back */
export async function resumeDockerMove(): Promise<void> {
  const mark = readJsonFile<Mark | null>(MARK, null, isPlainObject);
  if (!mark) return;
  const say = (line: string) => console.log(`Docker move: ${line}`);
  if (mark.stage === "copying") await undo(mark, say).catch((e) => console.error("Could not take the cut move of Docker back:", e));
  else {
    // the settings name the new place: it is started there; the old folders stay for the person
    await run(["systemctl", "start", ...services(!!mark.from.containerd).reverse()], 120_000);
    rmSync(MARK, { force: true });
    record("system.docker.moveCut", { user: "system", detail: mark.target });
  }
}

/** Moves Docker's folders into `target` (a folder made for it, or an empty one) as a job */
export async function moveDocker(target: unknown, user: string, dry = false): Promise<Job | null> {
  const info = await dockerInfo();
  if (!info.available) throw new AppError("docker.missing", 409);
  const from = await roots();
  const checked = cannotPlace(target, [from.docker, ...(from.containerd ? [from.containerd] : [])], [DATA_DIR, SECRETS_DIR, settings.dataRoot]);
  if ("error" in checked) throw new AppError(checked.error, 400, checked.detail);
  const path = checked.path;
  if (existsSync(path) && readdirSync(path).some((name) => name !== "lost+found")) throw new AppError("docker.placeNotEmpty", 409);
  const disk = await mountOf(path);
  if (!FIT.includes(disk.fstype)) throw new AppError("docker.placeFs", 400, { fstype: disk.fstype || "?" });
  if (disk.path !== "/" && !inFstab(existsSync("/etc/fstab") ? readFileSync("/etc/fstab", "utf8") : "", disk.path)) throw new AppError("docker.placeNotKept", 400, { disk: disk.path });
  if ((await mountOf(from.docker)).path === disk.path && (!from.containerd || (await mountOf(from.containerd)).path === disk.path)) throw new AppError("docker.placeSameDisk", 400);
  if (listJobs().some((job) => job.status === "running")) throw new AppError("data.busy", 409);
  if (dry) return null;

  const to = { docker: join(path, "docker"), containerd: from.containerd ? join(path, "containerd") : null };
  const stopper = new AbortController();
  const job = startJob(
    "",
    "dockermove",
    user,
    async (log) => {
      const used = await sizeOf([from.docker, ...(from.containerd ? [from.containerd] : [])]);
      const free = (() => {
        let dir = path;
        while (!existsSync(dir)) dir = dirname(dir);
        const s = statfsSync(dir);
        return s.bavail * s.bsize;
      })();
      log(`Docker's folders take ${gb(used)}; free at ${path}: ${gb(free)}`);
      if (used + 1024 ** 3 > free) throw new AppError("docker.placeNoRoom", 400, { need: gb(used), free: gb(free) });

      const images = (await listImages()).length;
      const containers = await listContainers();
      const running = containers.filter((c) => c.State === "running").map((c) => c.Id);
      const mark: Mark = {
        stage: "copying",
        from,
        to,
        daemon: existsSync(DAEMON_JSON) ? readFileSync(DAEMON_JSON, "utf8") : null,
        toml: existsSync(CONTAINERD_TOML) ? readFileSync(CONTAINERD_TOML, "utf8") : null,
        made: !existsSync(path),
        target: path,
      };
      // both files are read now: one Docker would not read stops the move before anything is stopped
      const daemon = daemonJson(mark.daemon, to.docker);
      const version = /containerd v?(\d+)/.exec((await run(["containerd", "--version"])).out)?.[1] === "1" ? 2 : 3;
      const toml = to.containerd ? containerdToml(mark.toml, to.containerd, version) : null;

      log(`Stopping Docker: ${running.length} running containers stop until it is back`);
      writeJsonAtomic(MARK, mark);
      try {
        await sh(["systemctl", "stop", ...services(!!from.containerd)], log, 5 * 60_000);
        const mounts = readFileSync("/proc/mounts", "utf8").split("\n").map((l) => l.split(" ")[1]?.replace(/\\040/g, " ") ?? "");
        const left = mounts.filter((m) => [from.docker, from.containerd].some((root) => root && m.startsWith(root + "/")));
        if (left.length) throw new Error(`Still mounted under Docker's folders: ${left.slice(0, 3).join(", ")}`);
        mkdirSync(path, { recursive: true, mode: 0o711 });
        for (const [a, b] of [[from.docker, to.docker], [from.containerd, to.containerd]] as const) {
          if (!a || !b) continue;
          log(`Copying ${a} → ${b}`);
          const before = statfsSync(path);
          const tick = setInterval(() => {
            const now = statfsSync(path);
            log(`  ${gb(Math.max(0, (before.bfree - now.bfree) * now.bsize))} of ${gb(used)}`);
          }, 3000);
          try {
            const cp = Bun.spawn(["cp", "-a", "--", a, b], { stdout: "ignore", stderr: "pipe", env: { ...process.env, PATH }, signal: stopper.signal });
            const [code, err] = await Promise.all([cp.exited, new Response(cp.stderr).text()]);
            if (stopper.signal.aborted) throw new Error("Stopped");
            if (code !== 0) throw new Error(err.trim().split("\n").slice(-1)[0] || `cp exited with ${code}`);
          } finally {
            clearInterval(tick);
          }
        }
        log("Writing where Docker keeps its data");
        if (mark.daemon !== null && !existsSync(DAEMON_JSON + ".before-hata")) writeTextAtomic(DAEMON_JSON + ".before-hata", mark.daemon);
        mkdirSync(dirname(DAEMON_JSON), { recursive: true });
        writeTextAtomic(DAEMON_JSON, daemon);
        if (toml !== null) {
          if (mark.toml !== null && !existsSync(CONTAINERD_TOML + ".before-hata")) writeTextAtomic(CONTAINERD_TOML + ".before-hata", mark.toml);
          writeTextAtomic(CONTAINERD_TOML, toml);
        }
        if (disk.path !== "/") writeDropins(!!from.containerd, disk.path);
        await sh(["systemctl", "daemon-reload"], log);
        await sh(["systemctl", "start", ...services(!!from.containerd).reverse()], log, 5 * 60_000);
        if (!(await dockerAt(to.docker))) throw new Error(`Docker did not start from ${to.docker}`);
        forgetRoot();
        const nowImages = (await listImages()).length;
        const nowContainers = (await listContainers()).length;
        log(`Images: ${nowImages} of ${images}; containers: ${nowContainers} of ${containers.length}`);
        if (nowImages !== images || nowContainers !== containers.length) throw new Error("Docker does not see everything it had: the move is taken back");
      } catch (e) {
        log(`Taking the move back: ${e instanceof Error ? e.message : e}`);
        await undo(mark, log);
        await startAgain(running, log);
        throw e;
      }
      mark.stage = "switched";
      writeJsonAtomic(MARK, mark);
      await startAgain(running, log);
      log("Deleting the old folders");
      for (const folder of [from.docker, from.containerd]) {
        if (!folder) continue;
        if ((await mountOf(folder)).path === folder) {
          log(`${folder} is a disk of its own: its files are left on it`);
          continue;
        }
        await rm(folder, { recursive: true, force: true }).catch((e) => log(`Could not delete ${folder}: ${e instanceof Error ? e.message : e}`));
      }
      rmSync(MARK, { force: true });
      counted = null;
      log(`Docker keeps its data in ${path} now`);
      record("system.docker.moved", { user, detail: `${from.docker} → ${path}` });
      bus.publish("apps");
    },
    true,
  );
  stoppable(job, stopper);
  return job;
}

/** Starts the containers that ran before and did not come up by their own restart policy */
async function startAgain(ids: string[], log: Log): Promise<void> {
  const now = await listContainers().catch(() => []);
  for (const id of ids) {
    const c = now.find((one) => one.Id === id);
    if (!c || c.State === "running") continue;
    await api(`/containers/${id}/start`, { method: "POST" }).catch((e) => log(`Could not start ${c.Names[0] ?? id}: ${e instanceof Error ? e.message : e}`));
  }
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
