/**
 * Docker access.
 *
 * - State, events and anything read-only goes to the Engine API over the unix socket.
 * - Everything that changes a compose project goes through the `docker compose` CLI plugin: it is the
 *   reference implementation of the compose format, so an app behaves here exactly as it does by hand.
 * - A container that belongs to no compose project is touched in one place only: when it is rebuilt into
 *   an app (stop, rename, remove — see `import.ts`).
 *
 * The socket is never exposed to the browser: only the specific calls below exist.
 */
import { existsSync } from "node:fs";
import { bus } from "./bus";

export const DOCKER_SOCK = process.env.HATA_DOCKER_SOCK ?? "/var/run/docker.sock";

export class DockerError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`http://docker${path}`, { ...init, unix: DOCKER_SOCK } as RequestInit);
  } catch (e) {
    throw new DockerError(`Docker is not reachable at ${DOCKER_SOCK}: ${e instanceof Error ? e.message : e}`);
  }
  if (!res.ok) {
    const body = await res.text();
    let message = body;
    try {
      message = JSON.parse(body).message ?? body;
    } catch {}
    throw new DockerError(message || `Docker answered ${res.status}`, res.status);
  }
  // the calls that change a container answer with an empty body
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

export interface DockerInfo {
  available: boolean;
  version?: string;
  compose?: string;
  error?: string;
  /** Why it is not available: not installed at all, installed and not running, or without the compose plugin */
  state?: "missing" | "stopped" | "noCompose";
}

let composeVersion: string | undefined;
/** Where Docker keeps its data (`data-root` of daemon.json); learnt from the engine the first time it answers */
export let dockerRoot = "/var/lib/docker";
let rootLearnt = false;
/** After Docker's folder moved: it is asked anew */
export const forgetRoot = (): void => void (rootLearnt = false);
/** After Docker was installed or started: what was learnt about the compose plugin is asked anew */
export const forgetCompose = (): void => void (composeVersion = undefined);

export async function dockerInfo(): Promise<DockerInfo> {
  try {
    const v = await api<{ Version: string }>("/version");
    if (!rootLearnt) {
      const info = await api<{ DockerRootDir?: string }>("/info").catch(() => null);
      if (info?.DockerRootDir?.startsWith("/")) [dockerRoot, rootLearnt] = [info.DockerRootDir.replace(/\/+$/, ""), true];
    }
    if (composeVersion === undefined) {
      const r = await run(["docker", "compose", "version", "--short"]).catch(() => null);
      composeVersion = r && r.code === 0 ? r.output.trim() : "";
    }
    if (!composeVersion) {
      // not remembered: it may be installed a minute from now
      composeVersion = undefined;
      return { available: false, version: v.Version, error: "The `docker compose` plugin is not installed", state: "noCompose" };
    }
    return { available: true, version: v.Version, compose: composeVersion };
  } catch (e) {
    return { available: false, error: e instanceof Error ? e.message : String(e), state: Bun.which("docker", { PATH: `${process.env.PATH ?? ""}:/usr/bin:/usr/local/bin` }) ? "stopped" : "missing" };
  }
}

export interface ContainerSummary {
  Id: string;
  Names: string[];
  Image: string;
  /** Id of the image the container was created from */
  ImageID: string;
  State: string;
  Status: string;
  Labels: Record<string, string>;
  Ports: { IP?: string; PrivatePort: number; PublicPort?: number; Type: string }[];
  Mounts?: { Type: string; Name?: string; Source?: string; Destination: string }[];
}

export const PROJECT_LABEL = "com.docker.compose.project";
export const SERVICE_LABEL = "com.docker.compose.service";

export function listContainers(): Promise<ContainerSummary[]> {
  return api<ContainerSummary[]>("/containers/json?all=1");
}

/** What `docker inspect` tells about a container — the parts a compose file can be written from */
export interface ContainerInspect {
  Id: string;
  Name: string;
  /** Id of the image the container was created from */
  Image: string;
  State: { Running: boolean; Status?: string; ExitCode?: number; OOMKilled?: boolean; Error?: string; StartedAt?: string; FinishedAt?: string; Health?: { Status?: string } | null };
  RestartCount?: number;
  Config: {
    Image: string;
    Hostname?: string;
    Domainname?: string;
    User?: string;
    WorkingDir?: string;
    Env?: string[] | null;
    Cmd?: string[] | null;
    Entrypoint?: string[] | null;
    Labels?: Record<string, string> | null;
    Tty?: boolean;
    OpenStdin?: boolean;
    StopSignal?: string;
    StopTimeout?: number | null;
    Healthcheck?: { Test?: string[]; Interval?: number; Timeout?: number; StartPeriod?: number; Retries?: number } | null;
  };
  HostConfig: Record<string, any>;
  Mounts?: { Type: string; Name?: string; Source: string; Destination: string; RW: boolean }[];
  NetworkSettings?: { Networks?: Record<string, { Aliases?: string[] | null; IPAMConfig?: { IPv4Address?: string } | null }> };
}

export const inspectContainer = (id: string) => api<ContainerInspect>(`/containers/${encodeURIComponent(id)}/json`);

/** The image's own configuration: what a container gets without being told */
export async function imageConfig(id: string): Promise<ContainerInspect["Config"] | null> {
  try {
    return (await api<{ Config?: ContainerInspect["Config"] }>(`/images/${id}/json`)).Config ?? null;
  } catch {
    return null;
  }
}

/** A field of a line of `/etc/passwd` or `/etc/group` whose first field is `name` */
export function accountId(text: string, name: string, field = 2): number | null {
  for (const line of text.split("\n")) {
    const parts = line.split(":");
    if (parts[0] === name && /^\d+$/.test(parts[field] ?? "")) return Number(parts[field]);
  }
  return null;
}

/** The first file of a tar stream (an archive Docker gives of one path) as text */
export function firstTarFile(bytes: Uint8Array): string {
  if (bytes.length < 512) return "";
  const size = parseInt(new TextDecoder().decode(bytes.subarray(124, 136)).replace(/\0.*$/, "").trim() || "0", 8);
  return new TextDecoder().decode(bytes.subarray(512, 512 + size));
}

/** A file of an image, read from a container made of it and never started; "" — not there */
async function imageFile(image: string, path: string): Promise<string> {
  let id = "";
  try {
    id = (await api<{ Id: string }>("/containers/create", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ Image: image, Entrypoint: ["/nonexistent"], Cmd: [], NetworkDisabled: true }) })).Id;
    const res = await fetch(`http://docker/containers/${id}/archive?path=${encodeURIComponent(path)}`, { unix: DOCKER_SOCK } as RequestInit);
    return res.ok ? firstTarFile(new Uint8Array(await res.arrayBuffer())) : "";
  } catch {
    return "";
  } finally {
    if (id) await api(`/containers/${id}?force=true`, { method: "DELETE" }).catch(() => {});
  }
}

/**
 * The user a service of an image runs as, by number: `user` of the compose file if given, else the
 * image's own. null — root, or a name the image does not know.
 */
export async function imageUser(image: string, user = ""): Promise<{ uid: number; gid: number } | null> {
  const given = user || (await imageConfig(image))?.User || "";
  if (!given) return null;
  const [u = "", g = ""] = given.split(":");
  let passwd: string | null = null;
  const lookup = async (file: string) => (file === "/etc/passwd" ? (passwd ??= await imageFile(image, file)) : imageFile(image, file));
  const uid = /^\d+$/.test(u) ? Number(u) : accountId(await lookup("/etc/passwd"), u);
  if (uid === null || uid === 0) return null;
  let gid = /^\d+$/.test(g) ? Number(g) : g ? accountId(await imageFile(image, "/etc/group"), g) : null;
  if (gid === null && !/^\d+$/.test(u)) gid = accountId(await lookup("/etc/passwd"), u, 3);
  return { uid, gid: gid ?? uid };
}

/** The digests an image is known by in the registries it came from, as `<repository>@<digest>` */
export async function imageDigests(id: string): Promise<string[]> {
  try {
    return (await api<{ RepoDigests?: string[] | null }>(`/images/${id}/json`)).RepoDigests ?? [];
  } catch {
    return [];
  }
}

/**
 * The digest a tag has in its registry right now. Docker asks the registry itself, as for a pull, and
 * downloads nothing; `auth` is the `X-Registry-Auth` header of a private registry.
 */
export async function registryDigest(name: string, auth = ""): Promise<string> {
  const path = name.split("/").map(encodeURIComponent).join("/");
  const answer = await api<{ Descriptor?: { digest?: string } }>(`/distribution/${path}/json`, { headers: auth ? { "X-Registry-Auth": auth } : {}, signal: AbortSignal.timeout(30_000) });
  if (!answer?.Descriptor?.digest) throw new DockerError("The registry gave no digest");
  return answer.Descriptor.digest;
}

const post = (path: string) => api<null>(path, { method: "POST" });

/** What `docker system df` tells: images and volumes with their sizes and how many containers use them */
export interface DiskUsage {
  Images: { Id: string; RepoTags: string[] | null; RepoDigests: string[] | null; Created: number; Size: number; Containers: number; Labels: Record<string, string> | null }[] | null;
  Volumes: { Name: string; Driver: string; Mountpoint: string; CreatedAt?: string; Labels: Record<string, string> | null; UsageData?: { Size: number; RefCount: number } | null }[] | null;
  BuildCache: { Size: number; InUse: boolean }[] | null;
}

/** Sizes of volumes are counted by walking them: on a large server this takes a while */
export const diskUsage = () => api<DiskUsage>("/system/df");
export const removeImage = (id: string) => api<unknown>(`/images/${encodeURIComponent(id)}?force=1`, { method: "DELETE" });
/** Takes away a name of an image — or the image, when it was its last name or an id; refused while a container is made from it */
export const untagImage = (ref: string) => api<unknown>(`/images/${encodeURIComponent(ref)}`, { method: "DELETE" });
/** The images there are, with their names and sizes — quicker than `diskUsage`, which walks the volumes */
export const listImages = () => api<{ Id: string; RepoTags: string[] | null; Size: number; Created: number }[]>("/images/json?all=0");
export const removeVolume = (name: string) => api<null>(`/volumes/${encodeURIComponent(name)}`, { method: "DELETE" });
/** Every image no container was made from, named or not */
export const pruneImages = () => api<{ ImagesDeleted: unknown[] | null; SpaceReclaimed: number }>(`/images/prune?filters=${encodeURIComponent(JSON.stringify({ dangling: ["false"] }))}`, { method: "POST" });
/** Every volume no container uses — named ones too (without `all` Docker takes only the anonymous) */
export const pruneVolumes = () => api<{ VolumesDeleted: string[] | null; SpaceReclaimed: number }>(`/volumes/prune?filters=${encodeURIComponent(JSON.stringify({ all: ["true"] }))}`, { method: "POST" });
export const pruneBuildCache = () => api<{ SpaceReclaimed: number }>("/build/prune?all=1", { method: "POST" });
/** Waits for the container to stop: Docker gives it its stop timeout, then kills it */
export const stopContainer = (id: string) => post(`/containers/${id}/stop`);
export const startContainer = (id: string) => post(`/containers/${id}/start`);
export const renameContainer = (id: string, name: string) => post(`/containers/${id}/rename?name=${encodeURIComponent(name)}`);
/** Removes a stopped container; its volumes, anonymous ones too, stay */
export const removeContainer = (id: string) => api<null>(`/containers/${id}`, { method: "DELETE" });

export interface ContainerStats {
  /** Share of one core, percent: 250 means two and a half cores busy */
  cpu: number;
  memory: number;
  memoryLimit: number;
}

interface RawStats {
  cpu_stats: { cpu_usage: { total_usage: number }; system_cpu_usage?: number; online_cpus?: number };
  precpu_stats: { cpu_usage: { total_usage: number }; system_cpu_usage?: number };
  memory_stats: { usage?: number; limit?: number; stats?: { inactive_file?: number; total_inactive_file?: number } };
}

/** CPU and memory out of a Docker stats sample, the way `docker stats` computes them */
export function parseStats(raw: RawStats): ContainerStats {
  const cpuDelta = raw.cpu_stats.cpu_usage.total_usage - raw.precpu_stats.cpu_usage.total_usage;
  const systemDelta = (raw.cpu_stats.system_cpu_usage ?? 0) - (raw.precpu_stats.system_cpu_usage ?? 0);
  const cpu = cpuDelta > 0 && systemDelta > 0 ? (cpuDelta / systemDelta) * (raw.cpu_stats.online_cpus ?? 1) * 100 : 0;
  // page cache that can be dropped is not memory the container needs
  const cache = raw.memory_stats.stats?.inactive_file ?? raw.memory_stats.stats?.total_inactive_file ?? 0;
  return { cpu: Math.round(cpu * 10) / 10, memory: Math.max(0, (raw.memory_stats.usage ?? 0) - cache), memoryLimit: raw.memory_stats.limit ?? 0 };
}

/** One stats sample of a running container; Docker takes about a second to produce it */
export async function containerStats(id: string): Promise<ContainerStats | null> {
  try {
    return parseStats(await api<RawStats>(`/containers/${id}/stats?stream=false`));
  } catch {
    return null;
  }
}

/**
 * Follows Docker's container events and announces `apps` on the bus (debounced: one `up` produces
 * a burst of events). Reconnects forever: Docker may be restarted or installed later.
 */
export async function watchEvents(): Promise<never> {
  let timer: Timer | null = null;
  const announce = () => {
    timer ??= setTimeout(() => {
      timer = null;
      bus.publish("apps");
    }, 300);
  };
  const filters = encodeURIComponent(JSON.stringify({ type: ["container"] }));
  for (;;) {
    try {
      const res = await fetch(`http://docker/events?filters=${filters}`, { unix: DOCKER_SOCK } as RequestInit);
      if (!res.ok || !res.body) throw new Error(`status ${res.status}`);
      announce();
      for await (const _ of res.body) announce();
    } catch {
      // not reachable right now — try again below
    }
    await Bun.sleep(5000);
  }
}

// --- CLI --------------------------------------------------------------------------------------------

export interface RunResult {
  code: number;
  output: string;
}

async function pump(stream: ReadableStream<Uint8Array>, onLine: (line: string) => void): Promise<void> {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of stream) {
    rest += decoder.decode(chunk, { stream: true });
    // progress output redraws a line with \r — each redraw is a line of its own for us
    const lines = rest.split(/\r\n|\n|\r/);
    rest = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) onLine(line);
  }
  if (rest.trim()) onLine(rest);
}

/** Runs a command, calling `onLine` for every line of stdout and stderr */
export async function run(cmd: string[], opts: { cwd?: string; onLine?: (line: string) => void; stdin?: string; signal?: AbortSignal } = {}): Promise<RunResult> {
  const lines: string[] = [];
  const onLine = (line: string) => {
    lines.push(line);
    opts.onLine?.(line);
  };
  let proc;
  try {
    proc = Bun.spawn({
      cmd,
      cwd: opts.cwd,
      stdin: opts.stdin === undefined ? "ignore" : new Blob([opts.stdin]),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, NO_COLOR: "1" },
      signal: opts.signal,
    });
  } catch (e) {
    return { code: 127, output: e instanceof Error ? e.message : String(e) };
  }
  await Promise.all([pump(proc.stdout, onLine), pump(proc.stderr, onLine)]);
  return { code: await proc.exited, output: lines.join("\n") };
}

/** The `docker compose` command line for a project directory holding `compose.yml` */
export function composeCmd(project: string, dir: string, args: string[]): string[] {
  // with explicit -f, compose no longer looks for the override file on its own
  const override = existsSync(`${dir}/compose.override.yml`) ? ["-f", `${dir}/compose.override.yml`] : [];
  return ["docker", "compose", "--ansi", "never", "--progress", "plain", "-p", project, "--project-directory", dir, "-f", `${dir}/compose.yml`, ...override, ...args];
}

export function compose(project: string, dir: string, args: string[], onLine?: (line: string) => void, signal?: AbortSignal): Promise<RunResult> {
  return run(composeCmd(project, dir, args), { cwd: dir, onLine, signal });
}
