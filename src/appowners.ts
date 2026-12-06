/**
 * Folders an app is given must be ones it can write to. A folder made in Files, or by anything run as root,
 * is root's, and an app that runs as another user (PUID 1000 for most images of the store) then cannot save
 * a single file there — qBittorrent "errored" on every torrent (2026-12-06). Before an app starts, the
 * folders it writes to that it cannot are given to the user it runs as.
 *
 * Pure: which user a service writes as, which folders may be given away at all, whether a folder is
 * writable for a user. The giving itself is in apps.ts.
 */

import { interpolate } from "./appform";

type Compose = Record<string, any>;

export interface Who {
  uid: number;
  gid: number;
}

const NUMBER_RE = /^\d+$/;

/** The variables a service is given, whichever of the two forms it uses, with the app's `.env` filled in */
function envOf(service: Compose, env: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = service.environment;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) if (v != null) out[k] = interpolate(String(v), env);
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      const text = String(item);
      const eq = text.indexOf("=");
      if (eq > 0) out[text.slice(0, eq)] = interpolate(text.slice(eq + 1), env);
    }
  }
  return out;
}

/**
 * The user a service writes its files as, by what the compose file says: `user:` with numbers, else
 * PUID / PGID (the images of linuxserver.io, hotio and most of the store drop to them). `"image"` — the file
 * says nothing, the image's own user decides; null — root, which may write anywhere.
 */
export function writerOf(service: Compose, env: Record<string, string>): Who | "image" | null {
  if (service.user != null && String(service.user).trim() !== "") {
    const [u = "", g = ""] = interpolate(String(service.user), env).split(":");
    if (NUMBER_RE.test(u)) {
      const uid = Number(u);
      if (uid === 0) return null;
      return { uid, gid: NUMBER_RE.test(g) ? Number(g) : uid };
    }
    // a name: only the image knows its number
    return "image";
  }
  const vars = envOf(service, env);
  if (NUMBER_RE.test(vars.PUID ?? "")) {
    const uid = Number(vars.PUID);
    if (uid === 0) return null;
    return { uid, gid: NUMBER_RE.test(vars.PGID ?? "") ? Number(vars.PGID) : uid };
  }
  return "image";
}

/** The folders a service has written into: binds that are not read-only */
export function writtenFolders(service: Compose): string[] {
  const out: string[] = [];
  for (const v of Array.isArray(service.volumes) ? service.volumes : []) {
    if (!v || typeof v !== "object" || v.type !== "bind" || typeof v.source !== "string") continue;
    if (v.read_only === true || v.read_only === "true") continue;
    if (!v.source.startsWith("/") || v.source.includes("$")) continue;
    out.push(v.source.replace(/\/+$/, "") || "/");
  }
  return out;
}

export interface Places {
  dataRoot: string;
  /** The app the folders are for: its own AppData folder may be given, another app's never */
  app: string;
  /** Mount points of disks (not `/`): a folder inside one may be given, the disk's top itself not */
  mounts: string[];
  /** Hata's own folders: never given away, nor anything holding them */
  own: string[];
}

const inside = (path: string, dir: string): boolean => dir === "/" ? path !== "/" : path.startsWith(dir + "/");
const atOrInside = (path: string, dir: string): boolean => path === dir || inside(path, dir);

/**
 * Whether a folder may be given to an app's user: one inside the data folder or inside a disk connected
 * under /mnt, /media or /srv — never such a top itself, never AppData itself or another app's folder in it,
 * never a place of the system or of Hata, never a folder that holds the data folder's AppData.
 */
export function mayGive(path: string, places: Places): boolean {
  if (!path.startsWith("/") || path.split("/").includes("..")) return false;
  const root = places.dataRoot.replace(/\/+$/, "") || "/";
  const appData = root === "/" ? "/AppData" : root + "/AppData";
  if (places.own.some((dir) => atOrInside(path, dir) || inside(dir, path))) return false;
  if (atOrInside(appData, path)) return false;
  if (inside(path, appData)) {
    const app = path.slice(appData.length + 1).split("/")[0];
    return app === places.app;
  }
  if (path.split("/").some((part) => part === ".hata-trash")) return false;
  if (root !== "/" && inside(path, root)) return true;
  return places.mounts.some((m) => /^\/(mnt|media|srv)\//.test(m + "/") && inside(path, m));
}

export interface Owner {
  uid: number;
  gid: number;
  /** Permission bits */
  mode: number;
}

/** Whether a user may make files in a folder of this owner and mode (groups beyond its own are not known: not counted) */
export function canWrite(folder: Owner, who: Who): boolean {
  if (folder.uid === who.uid) return (folder.mode & 0o300) === 0o300;
  if (folder.gid === who.gid) return (folder.mode & 0o030) === 0o030;
  return (folder.mode & 0o003) === 0o003;
}

/**
 * Who a file or folder made in the data folder belongs to: its folder's owner, except where that is root —
 * inside the data folder (not AppData itself) it is the apps' user, so that an app given the folder can
 * write there. A folder made in Files at the top of /DATA was root's, and qBittorrent could not save into
 * it (2026-12-06).
 */
export function ownerForNew(path: string, parent: Who, dataRoot: string, apps: Who): Who {
  if (parent.uid !== 0) return parent;
  const root = dataRoot.replace(/\/+$/, "") || "/";
  if (root === "/" || !inside(path, root)) return parent;
  const appData = root + "/AppData";
  if (atOrInside(path, appData) && dirnameOf(path) === appData) return parent;
  if (path.split("/").includes(".hata-trash")) return parent;
  return apps;
}

const dirnameOf = (path: string): string => path.slice(0, path.lastIndexOf("/")) || "/";

/** The first-level entries of the data folder that are never given away at once: AppData, trash, lost+found */
export const KEPT_AT_TOP = ["AppData", ".hata-trash", "lost+found"];
