/**
 * Images built on this server from a folder with a Dockerfile, rather than taken from a registry. Which
 * service is built from which folder is what the person said (`settings.builds`), or what the compose
 * file itself says (`build:`). Pure and tested.
 */
import { resolve } from "node:path";
import type { Compose } from "./appform";

/** The folder an app's service is built from; it holds only while the service runs the same image */
export interface Build {
  dir: string;
  image: string;
}

export interface Buildable {
  service: string;
  image: string;
  /** The folder it is built from, as far as known; "" — not known */
  dir: string;
  /** The folder is the one the compose file names, so compose builds it, with the arguments given there */
  declared: boolean;
}

const isObject = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The folder of a service's `build:`; null — it has none, "" — one, but not a plain folder (an address, a variable) */
function contextOf(service: Compose, appDir: string): string | null {
  const build = service.build;
  const context = typeof build === "string" ? build : isObject(build) ? (build.context ?? ".") : null;
  if (context === null) return null;
  return typeof context !== "string" || /^[a-z+]+:\/\/|^git@|\$/.test(context) ? "" : resolve(appDir, context);
}

/** The services of an app with what each is built from */
export function buildables(name: string, compose: Compose, appDir: string, kept: Record<string, Build> = {}): Buildable[] {
  return Object.entries((compose.services ?? {}) as Record<string, Compose>).flatMap(([service, s]) => {
    const context = contextOf(s ?? {}, appDir);
    const image = typeof s?.image === "string" && s.image ? s.image : context === null ? "" : `${name}-${service}`;
    if (!image) return [];
    const mine = kept[service];
    if (mine && mine.image === image) return [{ service, image, dir: mine.dir, declared: false }];
    return [{ service, image, dir: context ?? "", declared: context !== null }];
  });
}

export interface BuildOffer {
  services: Buildable[];
  /** The service the window opens on; "" — the person has to say which */
  chosen: string;
  near: string;
}

/**
 * What the window offers. A folder found next to the data is given to a service only when the app has no
 * other: with a database beside it, nobody but the person knows whose the Dockerfile is, and a wrong guess
 * would put the app's image under the database's name.
 */
export function offerBuild(all: Buildable[], near: string, there: (b: Buildable) => boolean): BuildOffer {
  const services = all.length === 1 && near && !(all[0]!.dir && there(all[0]!)) ? [{ ...all[0]!, dir: near, declared: false }] : all;
  // one the person built before, or the only one whose `build:` says so
  const kept = services.filter((b) => b.dir && !b.declared);
  const known = kept.length ? kept : services.filter((b) => b.declared);
  return { services, chosen: services.length === 1 ? services[0]!.service : known.length === 1 ? known[0]!.service : "", near };
}

/** What was kept of the builds, with anything malformed left out */
export function cleanBuilds(value: unknown): Record<string, Record<string, Build>> {
  if (!isObject(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([app, services]) => {
      if (!isObject(services)) return [];
      const good = Object.entries(services).filter(([, b]) => isObject(b) && typeof b.dir === "string" && b.dir.startsWith("/") && typeof b.image === "string");
      return good.length ? [[app, Object.fromEntries(good.map(([s, b]) => [s, { dir: b.dir, image: b.image }]))]] : [];
    }),
  );
}

/** Where the Dockerfile may lie: the folders the app's data is in, and the two above each — never a whole disk's top or the shared folders in `not` */
export function likelyFolders(sources: string[], not: string[]): string[] {
  const out: string[] = [];
  for (const source of sources) {
    const parts = source.split("/").filter(Boolean);
    for (let n = parts.length; n >= 2 && n > parts.length - 3; n--) out.push("/" + parts.slice(0, n).join("/"));
  }
  return [...new Set(out)].filter((dir) => !not.includes(dir));
}

/** Whether a failed pull says the registry has no such image for us: one built here, a private one, or a mistyped name */
export const notInRegistry = (text: string): boolean => /pull access denied|repository does not exist|manifest unknown|manifest for .* not found/i.test(text);
