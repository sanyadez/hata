/**
 * What Docker keeps on the disk besides the apps' own folders: images and volumes, which of them a
 * container uses, and taking away what nothing uses. Docker leaves behind an older image after every
 * update and the volumes of a project removed without them; this is where they are seen and cleared.
 */
import { join } from "node:path";
import { record } from "./activity";
import { AppError, installedNames, onAfterUpdate, viewOf, viewOfFiles, type AppFiles, type Log } from "./apps";
import type { Compose } from "./appform";
import { bus } from "./bus";
import { DATA_DIR, settings } from "./config";
import { isPlainObject, readJsonFile, writeJsonAtomic } from "./fsutil";
import { call, machine } from "./machines";
import { diskUsage, listContainers, listImages, PROJECT_LABEL, pruneBuildCache, pruneImages, pruneVolumes, removeImage, removeVolume, untagImage, type ContainerSummary, type DiskUsage } from "./docker";

/** Who uses an image or a volume: a container, and the app it belongs to when it is a compose project */
export interface User {
  container: string;
  app: string;
  running: boolean;
}

export interface ImageReport {
  id: string;
  /** `name:tag`; "" for an image without a name — an older version left by an update */
  name: string;
  /** Its other names */
  more: string[];
  size: number;
  created: number;
  used: User[];
  /** Installed apps whose compose file names it though no container of theirs is there: they would download it again */
  wanted: string[];
}

export interface VolumeReport {
  name: string;
  /** -1 — not known */
  size: number;
  created: string;
  /** The compose project it was made for; "" when made by hand */
  project: string;
  /** Made for a container's own use, without a name in a compose file */
  anonymous: boolean;
  used: User[];
}

export interface SpaceReport {
  images: ImageReport[];
  volumes: VolumeReport[];
  /** What builds left behind */
  cache: number;
}

const containerName = (c: ContainerSummary): string => (c.Names[0] ?? c.Id.slice(0, 12)).replace(/^\//, "");
const userOf = (c: ContainerSummary): User => ({ container: containerName(c), app: c.Labels[PROJECT_LABEL] ?? "", running: c.State === "running" });

/** The reference without its registry's default parts, as people write it: `nginx:latest`, not `docker.io/library/nginx:latest` */
const shortName = (ref: string): string => ref.replace(/^docker\.io\//, "").replace(/^library\//, "");
/** A reference as a compose file has it, with the tag Docker takes when none is written */
const tagged = (ref: string): string => {
  const name = shortName(ref);
  return name.includes("@") || /:[^/]*$/.test(name) ? name : `${name}:latest`;
};
/** An amount for the activity log, which shows details as they are */
export const amount = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.round(bytes / 1e3)} KB`);

/**
 * The report from what Docker said. Pure. `named` — installed app → the image references its compose
 * file names; an image they name is "wanted" even with no container.
 */
export function describeSpace(df: DiskUsage, containers: ContainerSummary[], named: Record<string, string[]>): SpaceReport {
  const images = (df.Images ?? []).map((image): ImageReport => {
    const tags = (image.RepoTags ?? []).filter((tag) => tag !== "<none>:<none>").map(shortName);
    const used = containers.filter((c) => c.ImageID === image.Id).map(userOf);
    const wanted = used.length ? [] : Object.entries(named).filter(([, refs]) => refs.some((ref) => tags.includes(tagged(ref)))).map(([app]) => app);
    return { id: image.Id, name: tags[0] ?? "", more: tags.slice(1), size: image.Size, created: image.Created, used, wanted };
  });
  const volumes = (df.Volumes ?? []).map((volume): VolumeReport => {
    const labels = volume.Labels ?? {};
    return {
      name: volume.Name,
      size: volume.UsageData?.Size ?? -1,
      created: volume.CreatedAt ?? "",
      project: labels[PROJECT_LABEL] ?? "",
      anonymous: "com.docker.volume.anonymous" in labels || (/^[0-9a-f]{64}$/.test(volume.Name) && !labels[PROJECT_LABEL]),
      used: containers.filter((c) => c.Mounts?.some((m) => m.Type === "volume" && m.Name === volume.Name)).map(userOf),
    };
  });
  // the largest first, the unused before the used: what is worth taking away is on top
  const order = <T extends { used: User[]; size: number }>(a: T, b: T) => Number(a.used.length > 0) - Number(b.used.length > 0) || b.size - a.size;
  return { images: images.sort(order), volumes: volumes.sort(order), cache: (df.BuildCache ?? []).filter((c) => !c.InUse).reduce((n, c) => n + c.Size, 0) };
}

/** Docker where it runs: on this server, or on a machine through its client */
interface Engine {
  usage(): Promise<{ df: DiskUsage; containers: ContainerSummary[] }>;
  /** Installed app → the image references its compose file names */
  named(): Promise<Record<string, string[]>>;
  removeImage(id: string): Promise<unknown>;
  removeVolume(name: string): Promise<unknown>;
  prune(kind: "images" | "volumes" | "cache"): Promise<{ SpaceReclaimed: number; VolumesDeleted?: string[] | null }>;
  /** The machine's name for the activity log; "" here */
  machine: string;
}

const imagesOf = (compose: Compose | null): string[] => Object.values((compose?.services ?? {}) as Record<string, Compose | null>).map((service) => (typeof service?.image === "string" ? service.image : "")).filter(Boolean);

const here: Engine = {
  usage: async () => {
    const [df, containers] = await Promise.all([diskUsage(), listContainers()]);
    return { df, containers };
  },
  named: async () => Object.fromEntries(installedNames().map((name) => [name, imagesOf(viewOf(name))])),
  removeImage,
  removeVolume: (name) =>
    removeVolume(name).catch((e) => {
      throw e?.status === 404 ? new AppError("docker.notFound", 404) : e?.status === 409 ? new AppError("docker.volumeInUse", 409) : e;
    }),
  prune: (kind) => (kind === "images" ? pruneImages() : kind === "volumes" ? pruneVolumes() : pruneBuildCache()),
  machine: "",
};

function onMachine(id: string): Engine {
  const { name } = machine(id);
  // a client older than these calls does not know them: it is to be brought to Hata's version
  const ask = <T>(op: string, args: unknown = {}): Promise<T> =>
    call<T>(id, op, args).catch((e) => {
      throw e instanceof AppError && e.code === "machine.unknownOperation" ? new AppError("machine.clientOutdated", 409, { name }) : e;
    });
  return {
    usage: () => ask("docker.space"),
    named: async () => Object.fromEntries((await ask<(AppFiles & { name: string })[]>("apps.list")).map((files) => [files.name, imagesOf(viewOfFiles(files))])),
    removeImage: (image) => ask("docker.image.remove", { id: image }),
    removeVolume: (volume) => ask("docker.volume.remove", { name: volume }),
    prune: (kind) => ask("docker.prune", { kind }),
    machine: name,
  };
}

const engine = (machineId?: string): Engine => (machineId ? onMachine(machineId) : here);

/** Images and volumes of this server, or of a machine */
export async function dockerSpace(machineId?: string): Promise<SpaceReport> {
  const docker = engine(machineId);
  const [{ df, containers }, named] = await Promise.all([docker.usage(), docker.named()]);
  return describeSpace(df, containers, named);
}

const short = (id: string) => id.replace(/^sha256:/, "").slice(0, 12);
const said = (docker: Engine) => (docker.machine ? { machine: docker.machine } : {});

/** Takes away one image no container uses */
export async function dropImage(id: string, user: string, machineId?: string): Promise<void> {
  const docker = engine(machineId);
  const { df, containers } = await docker.usage();
  if (containers.some((c) => c.ImageID === id)) throw new AppError("docker.imageInUse", 409);
  const image = df.Images?.find((one) => one.Id === id);
  if (!image) throw new AppError("docker.notFound", 404);
  await docker.removeImage(id);
  record("system.docker.image", { user, ...said(docker), detail: (image.RepoTags ?? []).filter((t) => t !== "<none>:<none>").map(shortName)[0] ?? short(id) });
}

/** Takes away one volume no container uses — and the data in it */
export async function dropVolume(name: string, user: string, machineId?: string): Promise<void> {
  const docker = engine(machineId);
  const { containers } = await docker.usage();
  if (containers.some((c) => c.Mounts?.some((m) => m.Type === "volume" && m.Name === name))) throw new AppError("docker.volumeInUse", 409);
  await docker.removeVolume(name);
  record("system.docker.volume", { user, ...said(docker), detail: name });
}

/** Takes away everything of a kind nothing uses; answers how much room it gave back (and how many volumes) */
export async function prune(kind: "images" | "volumes" | "cache", user: string, machineId?: string): Promise<{ count: number; freed: number }> {
  const docker = engine(machineId);
  // Docker answers 0 for the room volumes gave back: their sizes are taken from before
  const before = kind === "volumes" ? new Map((await docker.usage()).df.Volumes?.map((v) => [v.Name, Math.max(0, v.UsageData?.Size ?? 0)]) ?? []) : new Map<string, number>();
  const done = await docker.prune(kind);
  const gone = done.VolumesDeleted ?? [];
  const freed = done.SpaceReclaimed || gone.reduce((n, name) => n + (before.get(name) ?? 0), 0);
  record(`system.docker.prune.${kind}`, { user, ...said(docker), detail: kind === "volumes" ? `${gone.length}, ${amount(freed)}` : amount(freed) });
  return { count: gone.length, freed };
}

// --- What is left behind, taken away by itself -----------------------------------------------------------

/**
 * Which of these images may go: no container is made from it and no installed app's compose file names
 * it (that app would download it again). Pure. `images` — id → its names; `containers` — the image ids
 * containers are made from; `named` — installed app → the references its compose file names.
 */
export function leftBehind(ids: string[], images: Map<string, string[]>, containers: string[], named: Record<string, string[]>): { gone: string[]; kept: { id: string; apps: string[] }[] } {
  const gone: string[] = [];
  const kept: { id: string; apps: string[] }[] = [];
  for (const id of new Set(ids)) {
    if (!images.has(id) || containers.includes(id)) continue;
    const tags = images.get(id)!.filter((tag) => tag !== "<none>:<none>").map(shortName);
    const apps = Object.entries(named).filter(([, refs]) => refs.some((ref) => tags.includes(tagged(ref)))).map(([app]) => app);
    if (apps.length) kept.push({ id, apps });
    else gone.push(id);
  }
  return { gone, kept };
}

/** Takes one image away by its names (none of them forced), or by its id when it has none */
async function takeAway(id: string, names: string[]): Promise<void> {
  for (const name of names.filter((tag) => tag !== "<none>:<none>")) await untagImage(name);
  // the last name took the image with it; an image without names goes by its id
  if (!names.some((tag) => tag !== "<none>:<none>")) await untagImage(id);
}

/** After an update: the images the app ran before, now used by nothing */
async function dropPrevious(_name: string, before: string[], log: Log): Promise<void> {
  if (!settings.docker.dropOld) return;
  const [images, containers, named] = await Promise.all([listImages(), listContainers(), here.named()]);
  const byId = new Map(images.map((i) => [i.Id, i.RepoTags ?? []]));
  const { gone, kept } = leftBehind(before, byId, containers.map((c) => c.ImageID), named);
  for (const { id, apps } of kept) log(`Kept the previous image ${byId.get(id)?.[0] ?? short(id)}: ${apps.join(", ")} name it`);
  let freed = 0;
  for (const id of gone) {
    const image = images.find((i) => i.Id === id)!;
    const shown = (image.RepoTags ?? []).filter((tag) => tag !== "<none>:<none>").map(shortName)[0] ?? short(id);
    try {
      await takeAway(id, image.RepoTags ?? []);
      freed += image.Size;
      log(`Took away the previous image ${shown} (${amount(image.Size)})`);
    } catch (e) {
      log(`Could not take away the previous image ${shown}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (gone.length > 1 && freed) log(`Room given back: ${amount(freed)}`);
}
onAfterUpdate(dropPrevious);

interface CleanState {
  /** When it last ran (by the clock or by hand) */
  at: number;
  ok: boolean;
  count: number;
  freed: number;
}

const CLEAN_FILE = join(DATA_DIR, "docker-clean.json");
let cleanState: CleanState | null = readJsonFile<CleanState | null>(CLEAN_FILE, null, isPlainObject);
let cleaning: Promise<{ count: number; freed: number }> | null = null;

export const lastClean = (): CleanState | null => cleanState;

/**
 * Takes away the images no container uses and no installed app names, and the build cache: what is
 * safe to lose — everything of it can be downloaded again. Volumes are never touched: they hold data.
 */
export function cleanDocker(user: string): Promise<{ count: number; freed: number }> {
  cleaning ??= (async () => {
    try {
      const [images, containers, named] = await Promise.all([listImages(), listContainers(), here.named()]);
      const byId = new Map(images.map((i) => [i.Id, i.RepoTags ?? []]));
      const { gone } = leftBehind([...byId.keys()], byId, containers.map((c) => c.ImageID), named);
      let count = 0;
      let freed = 0;
      for (const id of gone) {
        try {
          await takeAway(id, byId.get(id)!);
          count++;
          freed += images.find((i) => i.Id === id)!.Size;
        } catch (e) {
          // an image another one is built on goes with it, or it is used by now: left for the next time
          console.error(`Could not take away image ${short(id)}:`, e instanceof Error ? e.message : e);
        }
      }
      freed += (await pruneBuildCache().catch(() => ({ SpaceReclaimed: 0 }))).SpaceReclaimed;
      cleanState = { at: Date.now(), ok: true, count, freed };
      record("system.docker.cleaned", { user, detail: `${count}, ${amount(freed)}` });
      return { count, freed };
    } catch (e) {
      cleanState = { at: Date.now(), ok: false, count: 0, freed: 0 };
      throw e;
    } finally {
      writeJsonAtomic(CLEAN_FILE, cleanState);
      cleaning = null;
      bus.publish("apps");
    }
  })();
  return cleaning;
}

/** Runs the clean-up at its time: every day, or on Sundays */
export function startDockerClean(): void {
  let lastDay = "";
  setInterval(() => {
    const d = settings.docker;
    if (!d.clean) return;
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    if (time !== d.time || lastDay === now.toDateString() || (d.weekly && now.getDay() !== 0)) return;
    lastDay = now.toDateString();
    void cleanDocker("schedule").catch((e) => console.error("Could not clean Docker up:", e instanceof Error ? e.message : e));
  }, 20_000);
}
