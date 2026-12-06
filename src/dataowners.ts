/**
 * What lies in the data folder belongs to the apps' user (PUID:PGID). A folder made in Files was root's until
 * 0.35, and an app that runs as PUID could not write into it (qBittorrent, 2026-12-06): once, what of root's
 * lies in the data folder is given to the apps' user — never AppData, the trash, lost+found, Hata's own
 * folders or the backups, never what another user owns, never across into another disk or a network place.
 */

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { record } from "./activity";
import { KEPT_AT_TOP } from "./appowners";
import { DATA_DIR, saveSettings, SECRETS_DIR, settings } from "./config";
import { networkMounts } from "./netroom";

const inside = (path: string, dir: string): boolean => path === dir || path.startsWith(dir + "/");

export async function giveDataFolder(): Promise<void> {
  if (settings.ownersGiven || process.getuid?.() !== 0) return;
  const root = settings.dataRoot;
  if (!root || root === "/" || !existsSync(root)) return;
  const kept = [DATA_DIR, SECRETS_DIR, settings.backup.dir || join(root, "Backups")].filter((d) => !!d && inside(d, root));
  const away = networkMounts();
  const names = readdirSync(root).filter((name) => !KEPT_AT_TOP.includes(name));
  // nothing there (its disk may not be up yet): looked at again at the next start
  if (!names.length) return;
  let given = 0;
  for (const name of names) {
    const top = join(root, name);
    if (away.some((m) => inside(m, top) || inside(top, m)) || kept.some((d) => inside(top, d))) continue;
    const prune = kept.filter((d) => inside(d, top)).flatMap((d) => ["-path", d, "-prune", "-o"]);
    const proc = Bun.spawn(["nice", "-n", "19", "find", top, "-xdev", ...prune, "-user", "0", "-exec", "chown", "-h", `${settings.puid}:${settings.pgid}`, "{}", "+"], { stdout: "ignore", stderr: "ignore" });
    if ((await proc.exited) === 0) given++;
  }
  settings.ownersGiven = true;
  saveSettings();
  if (given) record("system.owners.given", { detail: `${settings.puid}:${settings.pgid}` });
}
