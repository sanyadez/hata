import { expect, test } from "bun:test";
import { appText } from "./uiparts";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import en from "../src/lang/en.json";

const dir = join(import.meta.dir, "../src/lang");
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

for (const file of readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "en.json")) {
  test(`${file} has the same keys and placeholders as en.json`, async () => {
    const dict: Record<string, string> = await Bun.file(join(dir, file)).json();
    expect(Object.keys(dict).sort()).toEqual(Object.keys(en).sort());
    for (const [key, text] of Object.entries(en)) expect([key, placeholders(dict[key]!)]).toEqual([key, placeholders(text)]);
  });
}

test("every string the UI asks for exists", async () => {
  const js = appText();
  const used = [...js.matchAll(/\bt\("([a-zA-Z.]+)"/g)].map((m) => m[1]!);
  // a key ending with a dot is a prefix completed at run time: at least one such string must exist
  const missing = used.filter((key) => (key.endsWith(".") ? !Object.keys(en).some((k) => k.startsWith(key)) : !(key in en)));
  expect(missing).toEqual([]);
});

test("strings chosen at run time exist for every value the server can send", () => {
  const need = [
    ...["running", "partial", "restarting", "stopped", "unknown", "busy"].map((s) => `status.${s}`),
    ...["install", "update", "start", "stop", "restart", "remove", "apply", "backup", "restore", "import"].flatMap((k) => [`job.${k}`, `activity.app.${k}.done`, `activity.app.${k}.failed`]),
    ...["update", "docker", "docker.missing", "docker.stopped", "disk.new", "disk.usb", "disk.filling", "restarting", "partial", "disk", "memory", "temperature", "failed.install", "failed.update", "failed.apply", "failed.start", "failed.backup", "failed.restore", "internet.main", "internet.spare", "internet.none", "array.errors", "array.diskEmpty", "array.parityLost", "array.held", "array.failed"].flatMap((c) => [`attention.${c}.title`, `attention.${c}.text`]),
    ...["home", "store", "files", "backups", "users", "settings"].map((v) => `nav.${v}`),
    ...["badPath", "virtual", "protected", "notFound", "notDir", "notFile", "exists", "badName", "samePlace", "intoItself", "noSpace", "denied", "failed", "badUpload", "uploadOrder", "tooLargeToEdit", "notText", "changed", "archiveTooLarge", "tooManyPinned"].map((v) => `error.files.${v}`),
    ...["list", "grid"].map((v) => `files.view.${v}`),
    ...["name", "modified", "size"].map((v) => `files.sort.${v}`),
    ...["admin", "member", "guest"].map((v) => `user.role.${v}`),
    ...["ok", "wrongPassword", "wrongCode", "wrongPasskey", "locked"].map((v) => `signins.${v}`),
    ...["noPort", "hostNetwork"].map((v) => `access.cannot.${v}`),
    ...["off", "proxy", "acme"].flatMap((v) => [`https.mode.${v}`, `https.explain.${v}`]),
    ...["manual", "schedule", "pre-update"].map((v) => `backup.reason.${v}`),
    ...["account", "general", "appearance", "apps", "stores", "storage", "https", "notifications", "about"].map((v) => `settings.${v}`),
    ...["failing", "critical", "spare", "test", "attribute", "programFails", "eraseFails", "reallocated", "pending", "uncorrectable", "reported", "media", "worn", "hot"].flatMap((c) => [`disks.finding.${c}`, `attention.smart.${c}.title`, `attention.smart.${c}.text`]),
    ...["ok", "warn", "danger", "unknown"].map((v) => `disks.health.${v}`),
    ...["reallocated", "pending", "uncorrectable", "media", "crc", "programFails", "eraseFails", "reported", "errorLog"].flatMap((v) => [`disks.value.${v}`, `disks.value.${v}Hint`]),
    ...["unknown", "noTool", "noSmart", "testFailed", "installFailed"].map((v) => `error.disk.${v}`),
    ...["missing", "denied"].map((v) => `disks.tool.${v}Hint`),
    ...["overview", "logs", "compose", "backups"].map((v) => `app.tab.${v}`),
    ...["download", "restart"].map((v) => `update.stage.${v}`),
    ...["links", "volumesFrom", "sharedNetwork"].map((v) => `import.warn.${v}`),
    ...["file", "resolved", "containers"].map((v) => `import.source.${v}`),
    ...["badName", "exists", "autoRemove"].map((v) => `import.problem.${v}`),
    ...["ready", "badName", "badCompose"].map((v) => `import.casaos.status.${v}`),
  ];
  expect(need.filter((key) => !(key in en))).toEqual([]);
});
