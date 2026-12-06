/**
 * What lies in the data folder belongs to the apps' user (PUID:PGID). A folder made in Files was root's until
 * 0.35, and an app that runs as PUID could not write into it (qBittorrent, 2026-12-06): once, what of root's
 * lies in the data folder is given to the apps' user — never AppData, the trash, lost+found, Hata's own
 * folders, the backups or Docker's and containerd's own folders, never what another user owns, never into
 * another disk mounted there (only the data folder's own file system) or a network place.
 */

import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { record } from "./activity";
import { KEPT_AT_TOP } from "./appowners";
import { DATA_DIR, saveSettings, SECRETS_DIR, settings } from "./config";
import { dockerInfo, dockerRoot } from "./docker";
import { networkMounts } from "./netroom";

const inside = (path: string, dir: string): boolean => path === dir || path.startsWith(dir + "/");

/** Mount points of /proc/mounts, `\040` and the like read back */
function mountPoints(): string[] {
  try {
    return readFileSync("/proc/mounts", "utf8").split("\n").map((line) => (line.split(" ")[1] ?? "").replace(/\\(\d{3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8)))).filter((m) => m && m !== "/");
  } catch {
    return [];
  }
}

/** containerd's own folder (`root` of its config), where images' layers lie as root's files */
function containerdRoot(): string {
  try {
    const line = readFileSync("/etc/containerd/config.toml", "utf8").split("\n").find((l) => /^\s*root\s*=/.test(l));
    const value = line?.split("=")[1]?.trim().replace(/^["']|["']$/g, "");
    if (value?.startsWith("/")) return value.replace(/\/+$/, "");
  } catch {}
  return "/var/lib/containerd";
}

export async function giveDataFolder(): Promise<void> {
  if (settings.ownersGiven || process.getuid?.() !== 0) return;
  const root = settings.dataRoot;
  if (!root || root === "/" || !existsSync(root)) return;
  // Docker's and containerd's own folders hold image layers as root's files: given away they break every container
  await dockerInfo().catch(() => null);
  const kept = [DATA_DIR, SECRETS_DIR, settings.backup.dir || join(root, "Backups"), dockerRoot, containerdRoot()].filter((d) => !!d && inside(d, root));
  const away = networkMounts();
  // another disk mounted inside the data folder is never walked: only the data folder's own file system
  const disks = mountPoints().filter((m) => inside(m, root) && m !== root);
  const rootDev = statSync(root).dev;
  const names = readdirSync(root).filter((name) => !KEPT_AT_TOP.includes(name));
  // nothing there (its disk may not be up yet): looked at again at the next start
  if (!names.length) return;
  let given = 0;
  for (const name of names) {
    const top = join(root, name);
    if (away.some((m) => inside(m, top) || inside(top, m)) || kept.some((d) => inside(top, d))) continue;
    if (disks.some((m) => inside(top, m))) continue;
    try {
      if (lstatSync(top).dev !== rootDev) continue;
    } catch {
      continue;
    }
    const prune = [...kept, ...disks].filter((d) => inside(d, top) && d !== top).flatMap((d) => ["-path", d, "-prune", "-o"]);
    const proc = Bun.spawn(["nice", "-n", "19", "find", top, "-xdev", ...prune, "-user", "0", "-exec", "chown", "-h", `${settings.puid}:${settings.pgid}`, "{}", "+"], { stdout: "ignore", stderr: "ignore" });
    if ((await proc.exited) === 0) given++;
  }
  settings.ownersGiven = true;
  saveSettings();
  if (given) record("system.owners.given", { detail: `${settings.puid}:${settings.pgid}` });
}
