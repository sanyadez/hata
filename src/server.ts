/**
 * The HTTP server: the web UI's files and the JSON API behind it.
 *
 * Access rules, in one place:
 * - the UI shell (HTML, CSS, JS, translations) is public — it holds no data;
 * - `/api/state`, `/api/setup` and `/api/login` are public by necessity;
 * - everything else under `/api/` needs a session cookie;
 * - a request that changes something must come from this origin (CSRF) and carry JSON.
 */
import { existsSync, rmSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { homedir, networkInterfaces } from "node:os";
import type { Server, ServerWebSocket } from "bun";
import { recent, record, history } from "./activity";
import { agentUser, allows, cannotGrant, cleanName, createKey, grantKey, keyOf, listKeys, removeKey, renameKey, renewTokens, setConfirm } from "./agents";
import type { Level } from "./agents";
import { Desk } from "./approvals";
import { answerCall, assistantConfig, configured as assistantReady, findChat, listChats, ModelError, modelsFor, removeChat, retry as retryAssistant, say as sayToAssistant, shownChat, shownConfig as shownAssistant, stopChat, updateAssistant } from "./assistant";
import { giveDataFolder } from "./dataowners";
import { AppError, folderFit, keepOwnersChoice, appAction, appBuilds, rebuildImage, startAfterDisk, startJob, stoppable, stopJob, jobToTell, type Job, installedNames, jobFinished, appEnv, appDetail, appLogs, appIcon, appSettings, appStats, applyCompose, ICON_MIME, MAX_ICON, removeAppIcon, setAppIcon, applySettings, installFromSettings, applyStoreUpdate, composeText, revealLogin, getJob, installCustom, installFromStore, listApps, listJobs, onAppRemoved, planStoreUpdate, refreshAppUrls, removeApp, storeAppDetail, updateChanges, updateNotes, viewOf } from "./apps";
import { certificateStates, challengeResponse, ensureCertificates, isWildcard, loadCertificates, type StoredCertificate } from "./acme";
import { manualDone, setWildcard, wildcardReport, wildcardTrouble } from "./wildcard";
import { attention } from "./attention";
import { folderSize, restoreFromSnapshot, snapshotFile, snapshotFiles } from "./snapshot";
import { appFolders, backupDir, onScheduledRun, extraAllowed, backupApp, backupOverview, deleteSnapshot, listSnapshots, mirror, restoreSnapshot, resumeRestore, runBackups, scheduleBackups, takeServerSnapshot } from "./backup";
import { allowed as oauthAllowed, declined as oauthDeclined, findClient, holdQuestion, question as oauthQuestion, readAuthorize, register as oauthRegister, resourceMetadata, serverMetadata, spendCode } from "./oauth";
import { checkOffsite, forgetHost, offsiteFailure, saveOffsite } from "./offsite";
import { hidden, hiddenCount, notSnoozed, snooze, wake as unsnooze } from "./snooze";
import { APP_NAME_RE, dumpCompose } from "./appform";
import { findInTrash, trashSizeOn } from "./trash";
import { discover as discoverPlaces, installFor as installPlaceTools, listPlaces, placesDown, removePlace, retryPlace, savePlace, shares as placeShares } from "./netplaces";
import { answers, networkMountOf } from "./netroom";
import { stayingVersion, updateWords } from "./updatewords";
import { addShare, changeShare, installSamba, listShares, refreshShares, removeShare, shareTrouble, writingNow } from "./shares";
import { checkDisks, diskHealth, forgetHistory, installTool, listDisks, startDisks, startSelfTest } from "./disks";
import { mayReadSurface, readSurface } from "./surface";
import { imageAt, neededBytes, restoreImage, takeImage } from "./diskimage";
import { lookAtPools, noteTypes, poolCheck, poolClear, PoolError, poolsReport, poolsTrouble } from "./raid";
import { fills, measureFills, startFills } from "./fills";
import { cleanBuilds } from "./localimages";
import { checkImages, imagesStatus, startImages } from "./images";
import { afterPackage, closeOutside, exposedNics, giveBack, internetTrouble, setSide, startNetwork, setCheck, setRole, startHotspot, stopHotspot, wifiQrText, changeNic, confirmChange, handOver, makeBridge, takeBridgeApart, NETWORK_PACKAGES, networkReport, NetworkError, revertChange, wifiConnect, wifiForget, wifiNetworks } from "./network";
import { DOCKER_INSTALL_COMMAND, installDocker, startDocker } from "./dockerinstall";
import { installOne, removeOne, toolsReport } from "./tools";
import { checkUpdates, packageUpdates, startSysUpdates, sysUpdatesTrouble, upgrade as upgradeSystem } from "./sysupdates";
import { checkPlan, readPlan, runPlan } from "./diskplan";
import { ArrayError, arrayReport, arrayTrouble, bringBack, bringBackFile, goneList, lookAgain, rebuild as rebuildParity, repair as repairArray, scrub as scrubArray, setUp as setUpArray, stop as stopArray, sync as syncArray, turnOff as turnOffArray } from "./snapraid";
import { cleanDocker, dockerSpace, dropImage, dropVolume, lastClean, prune as pruneDocker, startDockerClean } from "./dockerspace";
import { dockerPlace, moveDocker, resumeDockerMove } from "./dockermove";
import { bestWay, eraseWays, isEraseHow, type EraseHow } from "./flash";
import { enableTrim, flashFacts, trimState } from "./flashcare";
import { writeTestDisk, ignoreDisk, unusedDisks, absent, onDiskBack, connectVolume, disconnect, whyKept, checkVolume, wipeDisk, formatDisk, mergeFolders, mountingReport, relabel, startMounting, partsOf, resizePart, deletePart, type Outcome } from "./mounting";
import { moveData } from "./movedata";
import { installPackage } from "./packages";
import {
  acceptInvite,
  addPasskey,
  checkOwnPassword,
  findPasskey,
  listPasskeys,
  passkeyUsed,
  removePasskey,
  beginTotp,
  createInvite,
  inviteInfo,
  listInvites,
  listSignIns,
  recordSignIn,
  revokeInvite,
  revokeSessions,
  trimSessions,
  type Role,
  type User,
  changePassword,
  checkPassword,
  checkSecondFactor,
  clearSessionCookie,
  completeSetup,
  createSession,
  createUser,
  deleteUser,
  destroySession,
  disableTotp,
  enableTotp,
  findUser,
  listSessions,
  listUsers,
  recoveryCodesLeft,
  revokeSession,
  updateUser,
  loginBlockedFor,
  needsSetup,
  publicUser,
  registerLoginFailure,
  registerLoginSuccess,
  sessionCookie,
  sessionUser,
  setupToken,
  avatarPath,
  dropAvatar,
  MAX_AVATAR,
  setAvatar,
} from "./auth";
import { bus, type BusEvent } from "./bus";
import { DATA_DIR, dropOldSecrets, listenAddress, saveSettings, settings, timezone, updateSettings } from "./config";
import { arrange, cleanLayout, dropBlock, dropServer, GRID, haTiles, layoutText, parseLayoutText } from "./dashboard";
import { lanAddress } from "./integration";
import { act, changeConnection, connect as connectService, connectionView, connections, disconnect as disconnectService, integrationKinds, integrationsFound, integrationsOfApps, integrationTrouble, kindView, pictureOf, offerSpecs, rowsNow, specsInUse, streamOf, takeNewerSpec, webrtcAnswer, widgetData } from "./integrations";
import { act as haAct, addServer as addHa, allowProxy as haAllowProxy, changeServer as changeHa, discover as discoverHa, entities as haEntities, forgetUser as haForgetUser, homeAssistantTrouble, installUpdate as haInstallUpdate, makeBackup as haMakeBackup, removeServer as removeHa, renameEntity as haRename, server as haServer, servers as haServers, tileStates as haTileStates, visibleTo as haVisibleTo } from "./homeassistant";
import { sees as haSees } from "./ha";
import { atHome } from "./guestentry";
import { dockerInfo, type DockerInfo, listContainers, watchEvents } from "./docker";
import { onPathMoved, abortUpload, fileAccessOf, setFileAccess, copyIn, sizeOf, resumeCopies, locate, validName, archivePlan, dropFavorites, emptyTrash, favoritesOf, setFavorite, extract as extractArchive, find as findFiles, list as listFiles, makeFile, makeFolder, pinFolder, pinnedFolders, readable, readText, remove as removeFiles, rename as renameFile, restore as restoreFiles, setTrashDays, startTrash, summary as filesSummary, transfer, trash, upload, writeText } from "./files";
import { adoptProject, casaosState, containerDraft, importCount, importList, moveInCasaos, projectDraft, rebuildContainer } from "./import";
import { accessOf, dropAccess, dropUser, gateTarget, guard, guardsOf, mayOpen, otherPorts, MAX_APP_BODY, page, passToApp, setAccess, startGates, tunnelHandlers } from "./gate";
import { addName, changeName, domainsReport, nameOf as domainName, onNamesChanged, removeName, upstream as domainUpstream } from "./domains";
import type { DomainName } from "./names";
import { addRecord, applyImport, dnsClients, DnsError, dnsReport, dnsTrouble, removeRecord, setDns } from "./dnsserver";
import { addList, BlockError, blockLog, blockReport, blockSummary, blockTrouble, changeList, checkName, importableApps, pauseBlock, planFromApp, planFromFile, refreshLists, removeList, ruleForName, setBlock, setDevice, setRules } from "./dnsblocker";
import { addForward, changeForward, forwardsReport, onForwardsChanged, removeForward } from "./forwards";
import { parseDockerRun } from "./dockerrun";
import { cannotMove, finishMove, moveState } from "./relocate";
import { isPlainObject } from "./fsutil";
import { mcpResponse } from "./mcp";
import { instructions as mcpInstructions, tellHttps, TOOLS } from "./mcptools";
import { moduleOn, modulesOn, modulesReport, setModule, settleModules, startModules } from "./moduleruns";
import { findForModules } from "./modulefinds";
import { bluetoothReport, connectDevice as connectBluetooth, disconnectDevice as disconnectBluetooth, endPairing as endBluetoothPairing, forgetDevice as forgetBluetooth, lookAround as lookForBluetooth, pair as pairBluetooth, setPower as setBluetoothPower, startService as startBluetoothService } from "./bluetooth";
import { diskUses, letGo } from "./diskuses";
import { renameServer } from "./servername";
import { musicDo, musicNow, musicReport, playMusic, setMusicOutput, setSpeaker } from "./music";
import { installTv, playOnTv, remote as tvRemote, keepPicture as keepTvPicture, mediaInfo as tvMediaInfo, streamsHere as tvStreamsHere, mediaStream as tvMediaStream, mediaSubs as tvMediaSubs, setLanguage as setTvLanguage, setPref as setTvPref, setAudio as setTvAudio, setOffset as setTvOffset, setHomeAssistant as setTvHa, setFolders as setTvFolders, setPicture as setTvPicture, switchTv, tvNow, tvReport } from "./kodi";
import { browserDo, installBrowser, leaveBrowser, openPage, screenNow, screenStream, screenShot, setBookmarks, setScreen } from "./television";
import { moduleOfPath, moduleOfTool } from "./modules";
import { serverTree } from "./servertree";
import { homeLinks, localNamesStatus, refreshLocalNames } from "./mdns";
import { addDevice, CHANNELS, listDevices, notifyStatus, pushKey, removeDevice, renewDevice, sendAsk, sendBackupRun, sendTest, startNotifications, telegramChats, updateNotify } from "./notify";
import { appHost, appLabel, classifyHost, coveredBy, clientIp, cookieDomain, domainOf, localDomain, requestHost, requestPort, requestProto, siteDomain } from "./site";
import { newChallenge, PASSKEY_ALGORITHMS, spendChallenge, verifyAssertion, verifyRegistration, type AssertionInput } from "./passkey";
import { qrMatrix } from "./qr";
import { connect as connectTailscale, disconnect as disconnectTailscale, install as installTailscale, offerNetworks, report as tailscaleReport, signOut as signOutTailscale, start as startTailscale } from "./tailscale";
import { addDevice as addWireguardDevice, changeDevice as changeWireguardDevice, deviceFile as wireguardDeviceFile, forgetClient as forgetWireguardClient, removeDevice as removeWireguardDevice, report as wireguardReport, setClient as setWireguardClient, setServer as setWireguardServer } from "./wireguard";
import { IMAGE_MIME, imageType, wallpaperSvg, WALLPAPERS } from "./wallpapers";
import { containerCommand, MAX_BUFFERED_BYTES, shellCommand, TerminalError, TerminalManager, terminalEnv, WS_SLOW_CLIENT, type TerminalClient, type TerminalStart } from "./terminal";
import { MuxError, type Channel } from "./mux";
import { crossTransfer } from "./machinefiles";
import { rightsOf } from "./memberfiles";
import { hardware } from "./hardware";
import { letMachine, machineRights, machineShares, sharedOnMachines, shareOnMachine } from "./machineusers";
import { moveApp, moveCheck } from "./moveapp";
import { backupMachineApp, restoreMachineApp } from "./machinebackup";
import { backupInstance, restoreInstance } from "./incusbackup";
import { machineAccessRows, setMachineAccess } from "./machinegate";
import { applyMachineCompose, installComposeOnMachine, machineTiles, installOnMachine, machineAppAction, machineAppLogs, machineApps, machineCompose, removeMachineApp, revealMachineLogin, storeAppFor } from "./machineapps";
import { addStore, ARCH, catalogue, removeStore, scheduleStoreSync, StoreError, storeIntegrations, syncStore } from "./store";
import { startSampler, systemStatus } from "./system";
import { loadReport, loadTrouble, startLoad } from "./load";
import { addDisc as addContainerDisc, receiveDisc as receiveContainerDisc, removeDisc as removeContainerDisc, ejectDisc as ejectContainerDisc, askScreen as containerAskScreen, openScreen as containerOpenScreen, isContainerScreen, screenOn as containerScreenOn, act as containerAct, cloneInstance as cloneContainer, renameInstance as renameContainer, addPlace as addContainerPlace, moveInstance as moveContainer, removePlace as removeContainerPlace, setStandardPlace, containerOfMachine, vmOfMachine, instanceOfMachine, containersTrouble, create as createContainer, install as installIncus, installVms as installIncusVms, removeContainer, removeSnapshot as removeContainerSnapshot, report as containersReport, restoreSnapshot as restoreContainerSnapshot, setLimits as setContainerLimits, setNetwork as setContainerNetwork, setUpNow as setUpContainers, shellCommand as containerShell, shellReady as containerShellReady, takeSnapshot as takeContainerSnapshot } from "./containers";
import { askScreen as pveAskScreen, openScreen as pveOpenScreen, storageContent as pveStorageContent, removeVolume as pveRemoveVolume, cloneOptions as pveCloneOptions, cloneGuest as pveCloneGuest, makeTemplate as pveMakeTemplate, load as pveLoad, templates as pveTemplates, downloadTemplate as pveDownloadTemplate, removeTemplate as pveRemoveTemplate, setSchedule as pveSetSchedule, runScheduleNow as pveRunSchedule, restoreBackup as pveRestoreBackup, restoreOptions as pveRestoreOptions, changeGuest as pveChangeGuest, guestSettings as pveGuestSettings, installByConsole as pveInstallByConsole, openConsole as pveOpenConsole, type Console as PveConsole, addBySignIn as addPveBySignIn, removeGuest as pveRemoveGuest, addHost as addPve, createGuest as pveCreateGuest, createVm as pveCreateVm, sendFile as pveSendFile, receiveFile as pveReceiveFile, newOptions as pveNewOptions, backupJobs as pveBackupJobs, backups as pveBackups, changeHost as changePve, guestOfMachine, host as pveHost, hosts as pveHosts, power as pvePower, proxmoxTrouble, refresh as refreshPve, removeHost as removePve, snapshotAction as pveSnapshotAction, snapshots as pveSnapshots, takeBackup as pveTakeBackup, takeSnapshot as pveTakeSnapshot, taskLog as pveTaskLog } from "./proxmox";
import { call as machineCall, clientBinary, containersOf, installScript, invite as machineInvite, INVITE_MS, linkData, linkHandlers, machine as machineView, MACHINE_ID_RE, machines as machineList, machinesAway, open as machineOpen, remove as removeMachine, rename as renameMachine, updateClient, wake as wakeMachine, power as powerMachine, type LinkSocket } from "./machines";
import { availableUpdate, cancelUpdate, checkForUpdate, confirmUpdate, scheduleUpdateChecks, startRollback, startUpdate, updateStatus } from "./update";
import { VERSION } from "./version";
import { zipStream } from "./zip";
import { moveTime, scheduleView } from "./schedule";
import { powerReport, setPowerSchedule, setSleep, sleepReport, startPower, tryWake } from "./powering";
import { aboutLink, changeLink, dropLinksOf, entriesOf, grantCookie, inside as insideLink, linkOf, listLinks, makeLink, mayTake, opened as linkOpened, removeLink, took, unlock as unlockLink, unlocked } from "./sharelinks";
import { GRANT_MS } from "./sharelink";

import appCss from "./ui/app.css" with { type: "text" };
import app01 from "./ui/app/01-core.js" with { type: "text" };
import app02 from "./ui/app/02-home.js" with { type: "text" };
import app03 from "./ui/app/03-app.js" with { type: "text" };
import app04 from "./ui/app/04-machines.js" with { type: "text" };
import app05 from "./ui/app/05-house.js" with { type: "text" };
import app06 from "./ui/app/06-proxmox.js" with { type: "text" };
import app07 from "./ui/app/07-machine.js" with { type: "text" };
import app08 from "./ui/app/08-work.js" with { type: "text" };
import app09 from "./ui/app/09-backups.js" with { type: "text" };
import app10 from "./ui/app/10-files.js" with { type: "text" };
import app11 from "./ui/app/11-settings.js" with { type: "text" };
import app12 from "./ui/app/12-tv.js" with { type: "text" };
import app13 from "./ui/app/13-network.js" with { type: "text" };
import app14 from "./ui/app/14-domains.js" with { type: "text" };
import app15 from "./ui/app/15-storage.js" with { type: "text" };
import app16 from "./ui/app/16-people.js" with { type: "text" };
import app17 from "./ui/app/17-start.js" with { type: "text" };
import indexHtml from "./ui/index.html" with { type: "text" };
import terminalHtml from "./ui/terminal.html" with { type: "text" };
import screenHtml from "./ui/screen.html" with { type: "text" };
import screenJs from "./ui/screen.js" with { type: "text" };
import linkHtml from "./ui/link.html" with { type: "text" };
import linkJs from "./ui/link.js" with { type: "text" };
import novncJs from "./ui/vendor/novnc.js" with { type: "text" };
import terminalJs from "./ui/terminal.js" with { type: "text" };
import xtermFit from "./ui/vendor/xterm-addon-fit.js" with { type: "text" };
import xtermCss from "./ui/vendor/xterm.css" with { type: "text" };
import xtermJs from "./ui/vendor/xterm.js" with { type: "text" };
import logoSvg from "./ui/logo.svg" with { type: "text" };
import interCyrillic from "./ui/fonts/inter-cyrillic.woff2" with { type: "file" };
import interLatinExt from "./ui/fonts/inter-latin-ext.woff2" with { type: "file" };
import interLatin from "./ui/fonts/inter-latin.woff2" with { type: "file" };
import manropeCyrillic from "./ui/fonts/manrope-cyrillic.woff2" with { type: "file" };
import manropeLatinExt from "./ui/fonts/manrope-latin-ext.woff2" with { type: "file" };
import manropeLatin from "./ui/fonts/manrope-latin.woff2" with { type: "file" };
import swJs from "./ui/sw.js" with { type: "text" };
import badgePng from "./ui/badge.png" with { type: "file" };
import icon192 from "./ui/icon-192.png" with { type: "file" };
import icon512 from "./ui/icon-512.png" with { type: "file" };
import en from "./lang/en.json";
import uk from "./lang/uk.json";

onAppRemoved(dropAccess);
// a folder an image is built from is followed when the file manager moves it
onPathMoved((from, to) => {
  if (to === null) return;
  const move = (dir: string) => (dir === from || dir.startsWith(from + "/") ? to + dir.slice(from.length) : dir);
  const next = cleanBuilds(Object.fromEntries(Object.entries(settings.builds).map(([app, services]) => [app, Object.fromEntries(Object.entries(services).map(([s, b]) => [s, { ...b, dir: move(b.dir) }]))])));
  if (JSON.stringify(next) === JSON.stringify(settings.builds)) return;
  settings.builds = next;
  saveSettings();
});

// --- Static files -----------------------------------------------------------------------------------

const LANGUAGES: Record<string, Record<string, string>> = { en, uk };

/** The name of the system this server runs */
const systemName = (): string => {
  try {
    return /^PRETTY_NAME="?([^"\n]*)"?/m.exec(readFileSync("/etc/os-release", "utf8"))?.[1] ?? "Linux";
  } catch {
    return "Linux";
  }
};

/** What can bring a machine back: its guest started in Proxmox, its container of this server started, or a wake-up signal */
function wayBack(m: ReturnType<typeof machineList>[number] | undefined) {
  const macs = (m?.info?.macs ?? []).map((c) => c.mac);
  const here = m ? instanceOfMachine(macs, m.info?.hostname ?? m.name) : null;
  const guest = m && guestOfMachine(m.id, macs, m.ip.replace(/^::ffff:/, ""));
  const pve = guest?.power && guest.status !== "running" ? { host: guest.host, hostName: guest.hostName, guest: guest.id, status: guest.status } : undefined;
  return { here, pve, wake: !pve && !here && m?.info?.macs?.length ? "lan" : "" };
}

/** Machines that are away, with what can bring each back */
function awayMachines() {
  const all = machineList();
  return machinesAway().flatMap((away) => {
    const { here, pve, wake } = wayBack(all.find((x) => x.id === away.id));
    // a stopped container or virtual machine of this server: the containers' own item says so (and starts
    // it) when it should run; one stopped through Hata is no news
    if (here && !here.running) return [];
    return [{ ...away, wake, pve }];
  });
}

const MANIFEST = JSON.stringify({
  name: "Hata",
  short_name: "Hata",
  start_url: "/",
  display: "standalone",
  background_color: "#131110",
  theme_color: "#131110",
  icons: [
    { src: "/logo.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
  ],
});

const STATIC: Record<string, { body: string; type: string; headers?: Record<string, string> }> = {
  "/": { body: indexHtml as unknown as string, type: "text/html; charset=utf-8" },
  "/app.css": { body: appCss, type: "text/css; charset=utf-8" },
  // the page's script, in parts loaded in order by index.html
  "/app/01-core.js": { body: app01, type: "text/javascript; charset=utf-8" },
  "/app/02-home.js": { body: app02, type: "text/javascript; charset=utf-8" },
  "/app/03-app.js": { body: app03, type: "text/javascript; charset=utf-8" },
  "/app/04-machines.js": { body: app04, type: "text/javascript; charset=utf-8" },
  "/app/05-house.js": { body: app05, type: "text/javascript; charset=utf-8" },
  "/app/06-proxmox.js": { body: app06, type: "text/javascript; charset=utf-8" },
  "/app/07-machine.js": { body: app07, type: "text/javascript; charset=utf-8" },
  "/app/08-work.js": { body: app08, type: "text/javascript; charset=utf-8" },
  "/app/09-backups.js": { body: app09, type: "text/javascript; charset=utf-8" },
  "/app/10-files.js": { body: app10, type: "text/javascript; charset=utf-8" },
  "/app/11-settings.js": { body: app11, type: "text/javascript; charset=utf-8" },
  "/app/12-tv.js": { body: app12, type: "text/javascript; charset=utf-8" },
  "/app/13-network.js": { body: app13, type: "text/javascript; charset=utf-8" },
  "/app/14-domains.js": { body: app14, type: "text/javascript; charset=utf-8" },
  "/app/15-storage.js": { body: app15, type: "text/javascript; charset=utf-8" },
  "/app/16-people.js": { body: app16, type: "text/javascript; charset=utf-8" },
  "/app/17-start.js": { body: app17, type: "text/javascript; charset=utf-8" },
  // the terminal is a page of its own, shown in a frame: its emulator writes styles into the page, which
  // the UI's policy forbids — here it is allowed, and nothing but the emulator lives there
  "/terminal.html": {
    body: terminalHtml as unknown as string,
    type: "text/html; charset=utf-8",
    headers: {
      "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'",
      "x-frame-options": "SAMEORIGIN",
    },
  },
  "/sw.js": { body: swJs, type: "text/javascript; charset=utf-8" },
  "/terminal.js": { body: terminalJs, type: "text/javascript; charset=utf-8" },
  // a virtual machine's screen: a page of its own too, so the VNC library lives apart from the UI
  "/screen.html": {
    body: screenHtml as unknown as string,
    type: "text/html; charset=utf-8",
    headers: {
      "content-security-policy": "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'",
      "x-frame-options": "SAMEORIGIN",
    },
  },
  "/screen.js": { body: screenJs, type: "text/javascript; charset=utf-8" },
  // the page a link opens for somebody without an account (`/s/<token>`)
  "/link.html": { body: linkHtml as unknown as string, type: "text/html; charset=utf-8" },
  "/link.js": { body: linkJs, type: "text/javascript; charset=utf-8" },
  "/vendor/novnc.js": { body: novncJs, type: "text/javascript; charset=utf-8" },
  "/vendor/xterm.js": { body: xtermJs, type: "text/javascript; charset=utf-8" },
  "/vendor/xterm-addon-fit.js": { body: xtermFit, type: "text/javascript; charset=utf-8" },
  "/vendor/xterm.css": { body: xtermCss, type: "text/css; charset=utf-8" },
  ...Object.fromEntries(WALLPAPERS.map((id) => [`/wallpapers/${id}.svg`, { body: wallpaperSvg(id)!, type: "image/svg+xml" }])),
  "/logo.svg": { body: logoSvg, type: "image/svg+xml" },
  "/favicon.ico": { body: logoSvg, type: "image/svg+xml" },
  "/manifest.webmanifest": { body: MANIFEST, type: "application/manifest+json; charset=utf-8" },
  ...Object.fromEntries(Object.entries(LANGUAGES).map(([code, dict]) => [`/lang/${code}.json`, { body: JSON.stringify(dict), type: "application/json; charset=utf-8" }])),
};

/** Pictures of the app for systems that take no SVG: notifications, the home screen of a phone */
const ICONS: Record<string, string> = { "/icon-192.png": icon192, "/icon-512.png": icon512, "/badge.png": badgePng };

/** Binary files of the UI: embedded in the binary, read from it on request */
const FONTS: Record<string, string> = {
  "/fonts/inter-latin.woff2": interLatin,
  "/fonts/inter-latin-ext.woff2": interLatinExt,
  "/fonts/inter-cyrillic.woff2": interCyrillic,
  "/fonts/manrope-latin.woff2": manropeLatin,
  "/fonts/manrope-latin-ext.woff2": manropeLatinExt,
  "/fonts/manrope-cyrillic.woff2": manropeCyrillic,
};

const ETAGS = new Map(Object.entries(STATIC).map(([path, file]) => [path, `"${Bun.hash(file.body).toString(36)}"`]));

/** Scripts and styles only from this server; images also from anywhere over HTTPS (store icons) */
const SECURITY_HEADERS = {
  "content-security-policy": "default-src 'self'; img-src 'self' https: http: data:; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
};

function serveStatic(req: Request, path: string): Response | null {
  if (Object.hasOwn(ICONS, path)) {
    return new Response(Bun.file(ICONS[path]!), { headers: { ...SECURITY_HEADERS, "content-type": "image/png", "cache-control": "public, max-age=86400" } });
  }
  if (Object.hasOwn(FONTS, path)) {
    return new Response(Bun.file(FONTS[path]!), { headers: { ...SECURITY_HEADERS, "content-type": "font/woff2", "cache-control": "public, max-age=604800" } });
  }
  if (!Object.hasOwn(STATIC, path)) return null;
  const file = STATIC[path]!;
  const etag = ETAGS.get(path)!;
  // always revalidate: after an update the browser must not keep running the old UI
  const headers = { ...SECURITY_HEADERS, ...file.headers, "content-type": file.type, "cache-control": "no-cache", etag };
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(file.body, { headers });
}

// --- Helpers ----------------------------------------------------------------------------------------

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...SECURITY_HEADERS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

/** When the disk with the data folder will be full, for the "needs attention" list; null — not known or not growing */
function fillingUp(): { path: string; days: number; percent: number } | null {
  const now = fills();
  return now && now.fullIn !== null && now.total > 0 ? { path: now.root, days: now.fullIn, percent: Math.round((now.used / now.total) * 100) } : null;
}

/**
 * What an unexpected failure tells the caller. Its text may name folders and addresses of the server, so
 * only an administrator is told it; everybody else gets plain words, and the log keeps it all.
 */
export function unexpected(e: unknown, administrator: boolean): { code: string; detail: Record<string, string> } {
  return administrator ? { code: "request.failed", detail: { message: e instanceof Error ? e.message : String(e) } } : { code: "request.internal", detail: {} };
}

/** What the home page tells about Docker: its version and why it fails are the administrators' business */
export function dockerShown(docker: DockerInfo, administrator: boolean): DockerInfo {
  return administrator ? docker : { available: docker.available };
}

/** `code` is translated by the UI; `detail` fills the placeholders of its message */
function fail(status: number, code: string, detail: Record<string, string | number> = {}): Response {
  return json({ error: { code, detail } }, status);
}

async function body(req: Request): Promise<Record<string, unknown>> {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) throw new AppError("request.notJson", 415);
  const data: unknown = await req.json().catch(() => null);
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new AppError("request.notJson", 400);
  return data as Record<string, unknown>;
}

/**
 * The folders a file request names — in its address and in its body — that lie on a network place:
 * every look there is a call this process waits in, and while its server is silent that would stop the
 * whole server, so each is asked first (a few seconds at most) and a silent one is refused in words.
 */
async function silentPlace(req: Request, url: URL): Promise<string> {
  const named: string[] = [];
  const collect = (value: unknown, depth: number): void => {
    if (named.length > 200) return;
    if (typeof value === "string") value.startsWith("/") && named.push(value);
    else if (depth < 3 && Array.isArray(value)) value.forEach((one) => collect(one, depth + 1));
    else if (depth < 3 && typeof value === "object" && value !== null) Object.values(value).forEach((one) => collect(one, depth + 1));
  };
  for (const [key, value] of url.searchParams) if (key === "path" || key === "dir") collect(value || settings.dataRoot, 0);
  if (!url.searchParams.has("path") && (url.pathname === "/api/files" || url.pathname === "/api/files/find")) named.push(settings.dataRoot);
  if ((req.headers.get("content-type") ?? "").startsWith("application/json")) collect(await req.clone().json().catch(() => null), 0);
  const mounts = [...new Set(named.map(networkMountOf).filter(Boolean))];
  for (const mount of mounts) if (!(await answers(mount))) return mount;
  return "";
}

/** A cross-site page can make the browser send our cookie; it cannot fake the Origin header */
function sameOrigin(req: Request, url: URL): boolean {
  const origin = req.headers.get("origin");
  if (origin === null) return req.headers.get("sec-fetch-site") !== "cross-site";
  try {
    return new URL(origin).host === (req.headers.get("host") ?? url.host);
  } catch {
    return false;
  }
}


function language(url: URL): string {
  const lang = url.searchParams.get("lang") ?? "";
  return /^[a-z]{2}$/.test(lang) ? lang : settings.language;
}

/**
 * The domain passkeys belong to, when this request can use them: browsers offer WebAuthn only over HTTPS,
 * and a passkey is tied to the name it was made for — so only on Hata's own domain. "" — not here.
 */
function passkeyDomain(req: Request): string {
  const domain = siteDomain();
  return domain && requestProto(req) === "https" && requestHost(req) === domain ? domain : "";
}

/** The rules ask this administrator for two-factor sign-in, and it is not on yet */
const mustSetUpTwoFactor = (user: User): boolean => user.role === "admin" && settings.security.adminTwoFactor && !user.totp;
/** The user the page is told it is signed in as */
// `files` — folders are shared with one who is not an administrator, so Files is there for them
const signedIn = (user: User) => ({ ...publicUser(user), mustTwoFactor: mustSetUpTwoFactor(user), files: user.role !== "admin" || mustSetUpTwoFactor(user) ? rightsOf(user).shares.length > 0 || sharedOnMachines(user).length > 0 : true });

const publicSettings = () => ({ ...settings, systemTimezone: timezone(), languages: Object.keys(LANGUAGES), stateDir: DATA_DIR, stateMovable: cannotMove() === null });

// --- Events -----------------------------------------------------------------------------------------

/** What a member may do: look at the apps and manage their own account. Everything else is an administrator's. */
export function memberMay(method: string, path: string, role: Role = "member"): boolean {
  if (path === "/api/logout" || path === "/api/account") return true;
  // a guest is a shared account: whoever holds it must not be able to lock the others out of it
  if (path.startsWith("/api/account/")) return role !== "guest";
  // the folders shared with them; what they may do inside is `memberFiles`'s to say
  if (path === "/api/files" || path.startsWith("/api/files/") || /^\/api\/machines\/[a-f0-9]{8}\/files(\/|$)/.test(path)) return true;
  // a press on a tile of Home Assistant: whether this one may is `haAllowed`'s to say
  if (method === "POST" && /^\/api\/ha\/[a-f0-9]{8}\/act$/.test(path)) return true;
  if (method !== "GET") return false;
  // the pictures of the people: the head of every page shows one's own
  if (/^\/api\/avatars\/[0-9a-f-]{36}$/.test(path)) return true;
  if (["/api/events", "/api/overview", "/api/apps"].includes(path) || /^\/api\/apps\/[a-z0-9_-]+(\/(stats|icon))?$/.test(path)) return true;
  return role === "member" && (path === "/api/store" || /^\/api\/store\/[a-z0-9-]+\/apps\/[a-z0-9_-]+$/.test(path));
}

/** Events a member's page receives: job output and the activity log are not for them */
const MEMBER_EVENTS = new Set(["system", "apps", "store", "modules"]);

/** Who somebody is to Home Assistant's tiles when they are not (yet) an administrator */
const asSeen = (user: User) => ({ id: user.id, role: user.role === "guest" ? "guest" : "member" });

/**
 * What of an event of Home Assistant a member's page is told: the states of the tiles on the home page,
 * of the servers they see; null — nothing.
 */
function haEventFor(user: User, event: BusEvent): BusEvent | null {
  const server = haServers().find((s) => s.id === event.id);
  if (!server || !haSees(server.people, asSeen(user)) || !event.states) return null;
  const tiled = new Set(haTiles(settings.dashboard).filter((key) => key.startsWith(server.id + "/")).map((key) => key.slice(9)));
  const states = Object.fromEntries(Object.entries(event.states as Record<string, unknown>).filter(([entity]) => tiled.has(entity)));
  return Object.keys(states).length ? { type: "ha", ts: event.ts, id: event.id, states } : null;
}

function events(req: Request, server: Server<unknown>, admin: boolean, user: User): Response {
  // an event stream is silent for long stretches; the default idle timeout would cut it
  server.timeout(req, 0);
  const encoder = new TextEncoder();
  let unsubscribe = () => {};
  let heartbeat: Timer | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          close();
        }
      };
      const close = () => {
        unsubscribe();
        clearInterval(heartbeat);
      };
      unsubscribe = bus.subscribe((event) => {
        if (admin || MEMBER_EVENTS.has(event.type)) send(`data: ${JSON.stringify(event)}\n\n`);
        else if (event.type === "ha") {
          const own = haEventFor(user, event);
          if (own) send(`data: ${JSON.stringify(own)}\n\n`);
        }
      });
      heartbeat = setInterval(() => send(": ping\n\n"), 25_000);
      req.signal.addEventListener("abort", close, { once: true });
      send("retry: 2000\n\n");
    },
    cancel() {
      unsubscribe();
      clearInterval(heartbeat);
    },
  });
  return new Response(stream, {
    headers: { ...SECURITY_HEADERS, "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}

/** The background picture an administrator uploaded */
const WALLPAPER_FILE = join(DATA_DIR, "wallpaper");
const MAX_WALLPAPER = 12 * 1024 * 1024;

// --- Terminals --------------------------------------------------------------------------------------

const terminals = new TerminalManager();

interface TerminalSocket {
  kind: "terminal";
  key: string;
  cols: string | null;
  rows: string | null;
  start: () => TerminalStart;
  /** Written to the activity log when a shell is really started */
  opened: () => void;
}

/** The largest input message: a paste arrives in parts of this size at most */
const MAX_TERMINAL_INPUT = 128 * 1024;

/**
 * Opens the WebSocket of a terminal: the server's own shell, or (with `app` and `container`) a shell
 * inside a running container of that app. Administrators only — the caller has checked.
 */
async function openTerminal(req: Request, url: URL, server: Server<unknown>, user: string): Promise<Response> {
  const upgrade = req.headers.get("upgrade")?.toLowerCase() === "websocket";
  // a page of another site can open a WebSocket here with our cookie; it cannot fake where it comes from
  if (upgrade && (req.headers.get("origin") === null || !sameOrigin(req, url))) return fail(403, "request.crossSite");
  // a virtual machine's screen on a Proxmox server: asked for a minute ago by the page, once
  const screen = url.searchParams.get("screen");
  if (screen !== null) {
    if (!upgrade || !/^[a-f0-9]{32}$/.test(screen)) return fail(400, "request.notFound");
    const data: PveScreenSocket = { kind: "pveScreen", key: screen, user, socket: null, name: "" };
    if (server.upgrade(req, { data })) return undefined as never;
    return fail(400, "request.notFound");
  }
  // a container's console on a Proxmox server
  const pveId = url.searchParams.get("pve");
  if (pveId !== null) {
    const guest = url.searchParams.get("guest") ?? "";
    const g = pveHost(pveId).guests.find((x) => x.id === guest);
    if (!g) return fail(404, "pve.noGuest");
    if (g.type !== "lxc") return fail(409, "pve.noConsole");
    if (g.status !== "running") return fail(409, "pve.notRunning", { name: g.name });
    if (!g.may.console) return fail(403, "pve.denied", { name: pveHost(pveId).name, message: "VM.Console" });
    if (!upgrade) return json({ ok: true });
    const data: PveTerminalSocket = { kind: "pveTerminal", host: pveId, guest, name: g.name, user, cols: url.searchParams.get("cols"), rows: url.searchParams.get("rows"), console: null };
    if (server.upgrade(req, { data })) return undefined as never;
    return fail(400, "request.notFound");
  }
  const machineId = url.searchParams.get("machine");
  if (machineId !== null) {
    if (!MACHINE_ID_RE.test(machineId)) return fail(404, "machine.notFound");
    const m = machineView(machineId);
    if (!m.online) return fail(409, "machine.offline", { name: m.name });
    const container = url.searchParams.get("container");
    if (container !== null && !/^[a-f0-9]{12,64}$/.test(container)) return fail(404, "machine.noContainer");
    if (!upgrade) return json({ ok: true });
    const data: MachineTerminalSocket = { kind: "machineTerminal", machine: machineId, name: m.name, user, key: container ? `c:${container}` : "host", cols: url.searchParams.get("cols"), rows: url.searchParams.get("rows"), channel: null };
    if (server.upgrade(req, { data })) return undefined as never;
    return fail(400, "request.notFound");
  }
  // a container of this server's Incus
  const incusName = url.searchParams.get("incus");
  if (incusName !== null) {
    const ready = await containerShellReady(incusName);
    if (ready !== "ok") return fail(ready === "notFound" ? 404 : 409, ready === "notFound" ? "containers.notFound" : "terminal.notRunning", { name: incusName });
    if (!terminals.supported()) return fail(501, "terminal.unsupported");
    if (!upgrade) return json({ ok: true });
    const data: TerminalSocket = { kind: "terminal", key: `incus:${incusName}`, cols: url.searchParams.get("cols"), rows: url.searchParams.get("rows"), start: () => ({ cmd: containerShell(incusName), cwd: "/", env: terminalEnv() }), opened: () => record("system.terminal.container", { user, detail: incusName }) };
    if (server.upgrade(req, { data })) return undefined as never;
    return fail(400, "request.notFound");
  }
  const app = url.searchParams.get("app");
  let key = "host";
  let start = (): TerminalStart => ({ cmd: shellCommand(), cwd: existsSync(homedir()) ? homedir() : "/", env: terminalEnv() });
  if (app !== null) {
    if (!APP_NAME_RE.test(app)) return fail(404, "app.notFound");
    const found = (await listApps("en")).find((a) => a.name === app);
    if (!found) return fail(404, "app.notFound");
    const container = found.containers.find((c) => c.name === url.searchParams.get("container")) ?? found.containers.find((c) => c.state === "running");
    if (!container || container.state !== "running") return fail(409, "terminal.notRunning");
    key = `app:${app}:${container.name}`;
    start = () => ({ cmd: containerCommand(container.id), cwd: "/", env: terminalEnv() });
  }
  if (!terminals.supported()) return fail(501, "terminal.unsupported");
  // a plain request is the page asking why its connection was refused: nothing stands in the way
  if (!upgrade) return json({ ok: true });
  const data: TerminalSocket = {
    kind: "terminal",
    key,
    cols: url.searchParams.get("cols"),
    rows: url.searchParams.get("rows"),
    start,
    opened: () => record(app === null ? "system.terminal.host" : "system.terminal.app", { user, app: app ?? undefined }),
  };
  if (server.upgrade(req, { data })) return undefined as never;
  return fail(400, "request.notFound");
}

/** A terminal of another machine: the browser's socket joined to a channel of the machine's client */
interface MachineTerminalSocket {
  kind: "machineTerminal";
  machine: string;
  name: string;
  user: string;
  /** `host`, or `c:<container id>` */
  key: string;
  cols: string | null;
  rows: string | null;
  channel: Channel | null;
}

function machineTerminalOpen(ws: ServerWebSocket<MachineTerminalSocket>): void {
  const d = ws.data;
  const failed = (e: unknown) => {
    const code = e instanceof MuxError || e instanceof AppError ? e.code : "terminal.spawn";
    ws.send(JSON.stringify({ type: "error", code: code.startsWith("terminal.") ? code : "error." + code, message: e instanceof Error ? e.message : String(e) }));
    ws.close(1011, "failed");
  };
  try {
    d.channel = machineOpen(d.machine, "terminal", { key: d.key, cols: d.cols, rows: d.rows });
  } catch (e) {
    return failed(e);
  }
  const channel = d.channel;
  channel.onControl((m) => {
    if (typeof m.json !== "string") return;
    // a shell really started there: that is worth a line in the activity log
    if (m.json.startsWith('{"type":"ready","created":true')) record("machine.terminal", { user: d.user, detail: d.key === "host" ? d.name : `${d.name}: ${d.key.slice(2, 14)}` });
    ws.send(m.json);
  });
  void (async () => {
    try {
      for (let chunk = await channel.read(); chunk; chunk = await channel.read()) {
        if (ws.getBufferedAmount() > MAX_BUFFERED_BYTES) {
          // a slow window: the page connects again and gets the tail
          channel.cancel();
          return ws.close(WS_SLOW_CLIENT, "slow");
        }
        ws.send(chunk);
      }
    } catch {
      // the channel failed: its result says why
    }
  })();
  channel.result.then(
    () => ws.close(1000, "ended"),
    (e) => failed(e),
  );
}

function machineTerminalMessage(ws: ServerWebSocket<MachineTerminalSocket>, message: string | Buffer): void {
  const channel = ws.data.channel;
  if (!channel) return;
  if (typeof message !== "string") {
    if (message.length <= MAX_TERMINAL_INPUT) channel.send(new Uint8Array(message)).catch(() => {});
    return;
  }
  try {
    const data = JSON.parse(message) as { type?: string; cols?: unknown; rows?: unknown };
    if (data.type === "resize") channel.control({ type: "resize", cols: data.cols, rows: data.rows });
  } catch {
    // not ours to understand
  }
}

/** A container's console on a Proxmox server: the browser's socket joined to Proxmox's */
interface PveTerminalSocket {
  kind: "pveTerminal";
  host: string;
  guest: string;
  name: string;
  user: string;
  cols: string | null;
  rows: string | null;
  console: PveConsole | null;
}

const size = (v: unknown, fallback: number) => (typeof v === "number" || typeof v === "string") && Number(v) >= 2 && Number(v) <= 1000 ? Math.floor(Number(v)) : fallback;

function pveTerminalOpen(ws: ServerWebSocket<PveTerminalSocket>): void {
  const d = ws.data;
  const cols = size(d.cols, 80);
  const rows = size(d.rows, 24);
  pveOpenConsole(d.host, d.guest, cols, rows).then(
    (con) => {
      if (ws.readyState !== 1) return con.close();
      d.console = con;
      record("pve.console", { user: d.user, detail: d.name });
      // a console of Proxmox keeps no tail to replay: the page starts clean
      ws.send(JSON.stringify({ type: "ready", key: `pve:${d.host}:${d.guest}`, cols, rows, created: true }));
      con.onData = (bytes) => {
        if (ws.getBufferedAmount() > MAX_BUFFERED_BYTES) return con.close();
        ws.send(bytes);
      };
      // a container's console prints nothing until a key is pressed: Enter brings its prompt
      con.send(new Uint8Array([13]));
      con.onClose = () => {
        ws.send(JSON.stringify({ type: "exit", code: 0 }));
        ws.close(1000, "ended");
      };
    },
    (e) => {
      const code = e instanceof AppError ? e.code : "pve.unreachable";
      ws.send(JSON.stringify({ type: "error", code: "error." + code, message: e instanceof AppError ? String(e.detail.message ?? e.code) : String(e) }));
      ws.close(1011, "failed");
    },
  );
}

function pveTerminalMessage(ws: ServerWebSocket<PveTerminalSocket>, message: string | Buffer): void {
  const con = ws.data.console;
  if (!con) return;
  if (typeof message !== "string") {
    if (message.length <= MAX_TERMINAL_INPUT) con.send(new Uint8Array(message));
    return;
  }
  try {
    const data = JSON.parse(message) as { type?: string; cols?: unknown; rows?: unknown };
    if (data.type === "resize") con.resize(size(data.cols, 80), size(data.rows, 24));
  } catch {
    // not ours to understand
  }
}

/** A virtual machine's screen: the browser's VNC joined to Proxmox's, byte for byte */
interface PveScreenSocket {
  kind: "pveScreen";
  key: string;
  user: string;
  name: string;
  socket: Awaited<ReturnType<typeof pveOpenScreen>>["socket"] | null;
}

/** What waits to reach a slow browser before the screen is closed: a frame of a big screen is megabytes */
const MAX_SCREEN_BUFFER = 64 * 1024 * 1024;

function pveScreenOpen(ws: ServerWebSocket<PveScreenSocket>): void {
  // the same page shows a virtual machine of this server: QEMU's VNC socket instead of Proxmox's
  const here = isContainerScreen(ws.data.key);
  (here ? containerOpenScreen(ws.data.key) : pveOpenScreen(ws.data.key)).then(
    ({ socket, name }) => {
      if (ws.readyState !== 1) return socket.close();
      ws.data.socket = socket;
      ws.data.name = name;
      record(here ? "containers.screen" : "pve.console", { user: ws.data.user, detail: name });
      socket.onData = (bytes) => {
        if (ws.getBufferedAmount() > MAX_SCREEN_BUFFER) return socket.close();
        ws.send(bytes);
      };
      socket.onClose = () => ws.close(1000, "ended");
    },
    (e) => ws.close(1011, e instanceof AppError ? e.code : "pve.unreachable"),
  );
}

type AnySocket = ServerWebSocket<TerminalSocket | MachineTerminalSocket | PveTerminalSocket | PveScreenSocket | LinkSocket | Parameters<typeof tunnelHandlers.open>[0]["data"]>;
const isPveScreen = (ws: AnySocket): ws is ServerWebSocket<PveScreenSocket> => (ws.data as { kind?: string }).kind === "pveScreen";
const isTerminal = (ws: AnySocket): ws is ServerWebSocket<TerminalSocket> => (ws.data as { kind?: string }).kind === "terminal";
const isLink = (ws: AnySocket): ws is ServerWebSocket<LinkSocket> => (ws.data as { kind?: string }).kind === "machine";
const isMachineTerminal = (ws: AnySocket): ws is ServerWebSocket<MachineTerminalSocket> => (ws.data as { kind?: string }).kind === "machineTerminal";
const isPveTerminal = (ws: AnySocket): ws is ServerWebSocket<PveTerminalSocket> => (ws.data as { kind?: string }).kind === "pveTerminal";

/** The sockets of Hata's own listeners: terminals, and connections passed on to apps */
const sockets = {
  open(ws: AnySocket) {
    if (isLink(ws)) return linkHandlers.open(ws);
    if (isMachineTerminal(ws)) return machineTerminalOpen(ws);
    if (isPveTerminal(ws)) return pveTerminalOpen(ws);
    if (isPveScreen(ws)) return pveScreenOpen(ws);
    if (!isTerminal(ws)) return tunnelHandlers.open(ws as never);
    const client = ws as unknown as TerminalClient;
    try {
      if (terminals.attach(client, ws.data.key, ws.data.cols, ws.data.rows, ws.data.start)) ws.data.opened();
    } catch (e) {
      const kind = e instanceof TerminalError ? e.kind : "spawn";
      ws.send(JSON.stringify({ type: "error", code: "terminal." + kind, message: e instanceof Error ? e.message : String(e) }));
      ws.close(1011, kind);
    }
  },
  message(ws: AnySocket, message: string | Buffer) {
    if (isLink(ws)) return linkHandlers.message(ws, message);
    if (isMachineTerminal(ws)) return machineTerminalMessage(ws, message);
    if (isPveTerminal(ws)) return pveTerminalMessage(ws, message);
    if (isPveScreen(ws)) return void (typeof message !== "string" && ws.data.socket?.send(new Uint8Array(message)));
    if (!isTerminal(ws)) return tunnelHandlers.message(ws as never, message);
    const client = ws as unknown as TerminalClient;
    if (typeof message !== "string") {
      if (message.length <= MAX_TERMINAL_INPUT) terminals.input(client, new Uint8Array(message));
      return;
    }
    try {
      const data = JSON.parse(message) as { type?: string; cols?: unknown; rows?: unknown };
      if (data.type === "resize") terminals.resize(client, data.cols, data.rows);
    } catch {
      // not ours to understand
    }
  },
  close(ws: AnySocket, code: number, reason: string) {
    if (isLink(ws)) return linkHandlers.close(ws);
    if (isMachineTerminal(ws)) return ws.data.channel?.cancel();
    if (isPveTerminal(ws)) return ws.data.console?.close();
    if (isPveScreen(ws)) return ws.data.socket?.close();
    if (!isTerminal(ws)) return tunnelHandlers.close(ws as never, code, reason);
    terminals.detach(ws as unknown as TerminalClient);
  },
};

// --- Entering as a guest ---

/** The guest account anyone at home enters without a password; null — that is off */
function openGuest(): User | null {
  const user = settings.security.guest ? findUser(settings.security.guest) : null;
  return user?.role === "guest" ? user : null;
}

function askerAtHome(req: Request, server: Server<unknown>): boolean {
  const host = requestHost(req);
  const networks = Object.entries(networkInterfaces()).flatMap(([name, list]) => (settings.network.outside.includes(name) ? [] : (list ?? []).flatMap((a) => (a.cidr && !a.internal ? [a.cidr] : []))));
  const domain = siteDomain();
  const byDomain = domain !== "" && (host === domain || host.endsWith("." + domain));
  return atHome({ direct: server.requestIP(req)?.address ?? "", headers: req.headers, host, ours: domainOf(host) !== "", mustTell: settings.https.mode === "proxy" && byDomain, networks });
}

/** An account many enter: how many devices it keeps signed in, and how often one address is logged */
const GUEST_SESSIONS = 15;
const GUEST_LOG_MS = 10 * 60_000;
const guestLogged = new Map<string, number>();

/** The account is gone or is a guest no more: nobody enters it without a password, also if it becomes one again */
function closeGuestEntry(): void {
  if (settings.security.guest && !openGuest()) updateSettings({ security: { guest: "" } });
}

// --- API --------------------------------------------------------------------------------------------

async function api(req: Request, url: URL, server: Server<unknown>): Promise<Response> {
  const path = url.pathname;
  const method = req.method;
  const write = method !== "GET" && method !== "HEAD";
  if (write && !sameOrigin(req, url)) return fail(403, "request.crossSite");
  const ip = clientIp(req, server);
  // the API takes small JSON bodies; the server's own limit is the apps' (they upload files through it)
  if (write && path !== "/api/files/upload" && !/^\/api\/(machines|proxmox)\/[a-f0-9]{8}\/files\/upload$/.test(path) && path !== "/api/containers/discs/upload" && path !== "/api/dns/block/import/file" && path !== "/api/appearance/wallpaper" && Number(req.headers.get("content-length") ?? 0) > MAX_API_BODY) return fail(413, "request.tooLarge");
  const cookie = (token: string) => sessionCookie(token, requestProto(req) === "https", cookieDomain(requestHost(req)));
  const client = { ip, userAgent: req.headers.get("user-agent") ?? "" };

  if (path === "/api/state" && method === "GET") {
    const user = sessionUser(req);
    return json({
      version: VERSION,
      setup: needsSetup(),
      user: user ? signedIn(user) : null,
      // which modules are on: the page shows only their parts
      modules: user ? modulesOn() : null,
      language: settings.language,
      languages: Object.keys(LANGUAGES),
      passkeys: passkeyDomain(req) !== "",
      // the sign-in page offers to enter without a password: to whoever is at home, when that is on
      guest: !user && openGuest() !== null && askerAtHome(req, server),
      // a new server: its administrator is walked through the first choices
      welcome: settings.welcome && user?.role === "admin",
      // the sign-in page looks like the rest
      appearance: settings.appearance,
      wallpapers: WALLPAPERS,
    });
  }

  // the uploaded background: part of the look, shown before sign-in as well
  if (path === "/api/wallpaper" && method === "GET") {
    const kind = settings.appearance.custom;
    const file = kind ? Bun.file(WALLPAPER_FILE) : null;
    if (!kind || !file || !(await file.exists())) return fail(404, "request.notFound");
    return new Response(file, { headers: { ...SECURITY_HEADERS, "content-type": IMAGE_MIME[kind], "cache-control": "public, max-age=31536000, immutable" } });
  }

  if (path === "/api/setup" && method === "POST") {
    const data = await body(req);
    const blocked = loginBlockedFor(ip);
    if (blocked > 0) return fail(429, "auth.locked", { seconds: Math.ceil(blocked / 1000) });
    const result = await completeSetup(data.token, data.name, data.password);
    if (typeof result === "string") {
      if (result === "setup.badToken") registerLoginFailure(ip);
      return fail(result === "setup.done" ? 409 : 400, result);
    }
    console.log(`Administrator "${result.name}" created from ${ip}`);
    record("auth.setup", { user: result.name, detail: ip });
    updateSettings({ welcome: true });
    return json({ user: signedIn(result) }, 200, { "set-cookie": cookie(createSession(result, client)) });
  }

  if (path === "/api/login" && method === "POST") {
    const data = await body(req);
    const blocked = loginBlockedFor(ip);
    if (blocked > 0) {
      recordSignIn(data.name, ip, "locked");
      return fail(429, "auth.locked", { seconds: Math.ceil(blocked / 1000) });
    }
    const user = await checkPassword(data.name, data.password);
    if (!user) {
      registerLoginFailure(ip);
      recordSignIn(data.name, ip, "wrongPassword");
      return fail(401, "auth.wrong");
    }
    if (user.totp) {
      // the password was right: now the code from the app, or a recovery code
      if (data.code === undefined || data.code === "") return fail(401, "auth.codeRequired");
      if (!checkSecondFactor(user, data.code)) {
        registerLoginFailure(ip);
        recordSignIn(data.name, ip, "wrongCode");
        return fail(401, "auth.wrongCode");
      }
    }
    registerLoginSuccess(ip);
    recordSignIn(user.name, ip, "ok");
    record("auth.signin", { user: user.name, detail: ip });
    return json({ user: signedIn(user) }, 200, { "set-cookie": cookie(createSession(user, client)) });
  }

  // entering as a guest: no password, from the home network only
  if (path === "/api/login/guest" && method === "POST") {
    const user = openGuest();
    if (!user) return fail(403, "auth.guestOff");
    if (!askerAtHome(req, server)) return fail(403, "auth.guestAway");
    if (Date.now() - (guestLogged.get(ip) ?? 0) > GUEST_LOG_MS) {
      if (guestLogged.size > 500) guestLogged.clear();
      guestLogged.set(ip, Date.now());
      recordSignIn(user.name, ip, "ok");
      record("auth.signin", { user: user.name, detail: ip });
    }
    trimSessions(user, GUEST_SESSIONS);
    return json({ user: signedIn(user) }, 200, { "set-cookie": cookie(createSession(user, client)) });
  }

  // signing in with a passkey: the browser signs our challenge with a key only that device holds
  if (path === "/api/login/passkey/begin" && method === "POST") {
    const rpId = passkeyDomain(req);
    return rpId ? json({ challenge: newChallenge("signin"), rpId }) : fail(400, "passkey.unavailable");
  }
  if (path === "/api/login/passkey" && method === "POST") {
    const data = await body(req);
    const rpId = passkeyDomain(req);
    if (!rpId) return fail(400, "passkey.unavailable");
    const blocked = loginBlockedFor(ip);
    if (blocked > 0) return fail(429, "auth.locked", { seconds: Math.ceil(blocked / 1000) });
    const challenge = spendChallenge(data.clientDataJSON, "signin");
    const found = findPasskey(data.id);
    const verified = challenge && found ? await verifyAssertion(data as unknown as AssertionInput, found.key, { challenge, rpId }) : null;
    if (!found || !verified) {
      registerLoginFailure(ip);
      recordSignIn(found?.user.name ?? "", ip, "wrongPasskey");
      return fail(401, "passkey.rejected");
    }
    passkeyUsed(found.key, verified.counter);
    registerLoginSuccess(ip);
    recordSignIn(found.user.name, ip, "ok");
    record("auth.signin", { user: found.user.name, detail: ip });
    return json({ user: signedIn(found.user) }, 200, { "set-cookie": cookie(createSession(found.user, client)) });
  }

  // an invitation link: the page asks what it is for, then creates the account
  if (path === "/api/invite" && method === "GET") {
    const info = inviteInfo(url.searchParams.get("token"));
    return info ? json(info) : fail(404, "invite.invalid");
  }
  if (path === "/api/invite" && method === "POST") {
    const data = await body(req);
    const blocked = loginBlockedFor(ip);
    if (blocked > 0) return fail(429, "auth.locked", { seconds: Math.ceil(blocked / 1000) });
    const result = await acceptInvite(data.token, data.name, data.password);
    if (typeof result === "string") {
      if (result === "invite.invalid") registerLoginFailure(ip);
      return fail(result === "users.nameTaken" ? 409 : 400, result);
    }
    record("users.joined", { user: result.name, detail: ip });
    return json({ user: signedIn(result) }, 200, { "set-cookie": cookie(createSession(result, client)) });
  }

  // ---- everything below needs a session ----
  const user = sessionUser(req);
  if (!user) return fail(401, "auth.required");
  // an administrator the rules ask for two-factor sign-in is a member until it is set up
  const admin = user.role === "admin" && !mustSetUpTwoFactor(user);
  if (!admin && !memberMay(method, path, user.role === "admin" ? "member" : user.role)) return fail(403, user.role === "admin" ? "auth.twoFactorRequired" : "auth.forbidden");
  // a module that is off answers nothing: its pages are not there either
  const part = moduleOfPath(path);
  if (part && !moduleOn(part)) return fail(404, "modules.off", { module: part });
  if (path === "/api/modules" && method === "GET") return json({ modules: await modulesReport() });
  // what is here already that a module is for: the first run offers those ticked
  if (path === "/api/modules/found" && method === "GET") return json({ found: await findForModules() });
  const oneModule = /^\/api\/modules\/([a-z]+)$/.exec(path);
  if (oneModule && method === "PUT") {
    const data = await body(req);
    return json({ modules: await setModule(oneModule[1], data.on === true, user.name, data.withNeeds === true) });
  }
  if (path.startsWith("/api/files")) {
    const silent = await silentPlace(req, url);
    if (silent) return fail(503, "files.placeSilent", { path: silent });
  }
  // a member's Files: the shared folders, with the rights given there
  if (!admin && path.startsWith("/api/files")) return memberFiles(req, url, server, user);
  const onMachine = /^\/api\/machines\/([a-f0-9]{8})\/files(\/.*)?$/.exec(path);
  if (!admin && onMachine) return memberMachineFiles(req, url, server, user, onMachine[1]!, onMachine[2] ?? "");

  // ---- the signed-in user's own account ----
  if (path === "/api/account" && method === "GET") {
    return json({ user: publicUser(user), sessions: listSessions(user, req), recoveryCodes: recoveryCodesLeft(user), passkeys: listPasskeys(user), passkeysHere: passkeyDomain(req) !== "" });
  }
  if (path === "/api/account/password" && method === "POST") {
    const data = await body(req);
    const error = await changePassword(user, data.current, data.password, req);
    if (error) return fail(400, error);
    record("auth.password", { user: user.name });
    return json({ ok: true });
  }
  const avatar = /^\/api\/avatars\/([0-9a-f-]{36})$/.exec(path);
  if (avatar && method === "GET") {
    const who = findUser(avatar[1]!);
    const file = who?.avatar ? Bun.file(avatarPath(who.id)) : null;
    if (!who?.avatar || !file || !(await file.exists())) return fail(404, "request.notFound");
    return new Response(file, { headers: { ...SECURITY_HEADERS, "content-security-policy": "default-src 'none'; sandbox", "content-type": IMAGE_MIME[who.avatar.kind], "cache-control": "private, max-age=31536000, immutable" } });
  }
  // the person's own picture: the page sends a small square it made; the kind is told by the bytes, not the name
  if (path === "/api/account/avatar" && method === "PUT") {
    if (!(Number(req.headers.get("content-length")) <= MAX_AVATAR)) return fail(413, "account.avatarTooLarge", { max: MAX_AVATAR / 1024 });
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > MAX_AVATAR) return fail(413, "account.avatarTooLarge", { max: MAX_AVATAR / 1024 });
    const kind = imageType(bytes.subarray(0, 16));
    if (kind !== "jpg" && kind !== "png" && kind !== "webp") return fail(400, "account.avatarNotImage");
    await setAvatar(user, kind, bytes);
    return json({ user: signedIn(user) });
  }
  if (path === "/api/account/avatar" && method === "DELETE") {
    dropAvatar(user);
    return json({ user: signedIn(user) });
  }
  if (path === "/api/account/sessions/others" && method === "DELETE") {
    revokeSessions(user, req);
    return json({ ok: true });
  }
  const session = /^\/api\/account\/sessions\/([0-9a-f-]{36})$/.exec(path);
  if (session && method === "DELETE") return revokeSession(user, session[1]!) ? json({ ok: true }) : fail(404, "auth.noSession");
  if (path === "/api/account/totp/begin" && method === "POST") {
    if (user.totp) return fail(409, "totp.alreadyOn");
    const { secret, uri } = beginTotp(user);
    return json({ secret, uri, qr: qrMatrix(uri).map((row) => row.map((dark) => (dark ? "1" : "0")).join("")) });
  }
  if (path === "/api/account/totp/enable" && method === "POST") {
    const result = enableTotp(user, (await body(req)).code);
    if (typeof result === "string") return fail(400, result);
    record("auth.twoFactorOn", { user: user.name });
    return json({ recovery: result });
  }
  if (path === "/api/account/totp/disable" && method === "POST") {
    if (user.role === "admin" && settings.security.adminTwoFactor) return fail(400, "totp.required");
    const error = await disableTotp(user, (await body(req)).password);
    if (error) return fail(400, error);
    record("auth.twoFactorOff", { user: user.name });
    return json({ ok: true });
  }

  // a new passkey is as good as the password, so adding one asks for the password
  if (path === "/api/account/passkeys/begin" && method === "POST") {
    const rpId = passkeyDomain(req);
    if (!rpId) return fail(400, "passkey.unavailable");
    if (!(await checkOwnPassword(user, (await body(req)).password))) return fail(400, "auth.wrongPassword");
    return json({ challenge: newChallenge(`add:${user.id}`), rpId, user: { id: user.id, name: user.name }, algorithms: PASSKEY_ALGORITHMS, exclude: listPasskeys(user).map((k) => k.id) });
  }
  if (path === "/api/account/passkeys" && method === "POST") {
    const data = await body(req);
    const rpId = passkeyDomain(req);
    const challenge = rpId && spendChallenge(data.clientDataJSON, `add:${user.id}`);
    const key = challenge ? await verifyRegistration(data as never, { challenge, rpId }) : null;
    if (!key) return fail(400, "passkey.rejected");
    const error = addPasskey(user, key, data.name);
    if (error) return fail(409, error);
    record("auth.passkeyAdded", { user: user.name });
    return json({ ok: true }, 201);
  }
  const passkey = /^\/api\/account\/passkeys\/([A-Za-z0-9_-]{1,1400})$/.exec(path);
  if (passkey && method === "DELETE") {
    if (!removePasskey(user, passkey[1]!)) return fail(404, "passkey.notFound");
    record("auth.passkeyRemoved", { user: user.name });
    return json({ ok: true });
  }

  // ---- users (administrators only: members were turned away above) ----
  if (path === "/api/users") {
    if (method === "GET") return json(listUsers());
    if (method === "POST") {
      const data = await body(req);
      const created = await createUser(data.name, data.password, data.role);
      if (typeof created === "string") return fail(created === "users.nameTaken" ? 409 : 400, created);
      record("users.create", { user: user.name, detail: created.name });
      return json(publicUser(created), 201);
    }
  }
  const target = /^\/api\/users\/([0-9a-f-]{36})$/.exec(path);
  if (target && method === "PUT") {
    const error = await updateUser(target[1]!, await body(req));
    closeGuestEntry();
    return error ? fail(error === "users.notFound" ? 404 : 400, error) : json({ ok: true });
  }
  if (target && method === "DELETE") {
    const name = findUser(target[1]!)?.name ?? "";
    const error = deleteUser(target[1]!, user);
    if (error) return fail(error === "users.notFound" ? 404 : 400, error);
    dropUser(target[1]!);
    dropFavorites(target[1]!);
    dropLinksOf(target[1]!);
    haForgetUser(target[1]!);
    closeGuestEntry();
    record("users.remove", { user: user.name, detail: name });
    return json({ ok: true });
  }

  if (path === "/api/logout" && method === "POST") {
    destroySession(req);
    return json({ ok: true }, 200, { "set-cookie": clearSessionCookie(cookieDomain(requestHost(req))) });
  }

  if (path === "/api/invites") {
    if (method === "GET") return json(listInvites());
    if (method === "POST") {
      const data = await body(req);
      const invite = createInvite(data.role, data.note, user);
      return typeof invite === "string" ? fail(400, invite) : json(invite, 201);
    }
  }
  const invite = /^\/api\/invites\/([0-9a-f-]{36})$/.exec(path);
  if (invite && method === "DELETE") return revokeInvite(invite[1]!) ? json({ ok: true }) : fail(404, "invite.invalid");
  if (path === "/api/signins" && method === "GET") return json(listSignIns());

  // ---- access keys of agents (the MCP server) ----
  if (path === "/api/agents") {
    if (method === "GET") return json(listKeys());
    if (method === "POST") {
      const data = await body(req);
      const made = createKey(data.name, data.level, user.name, data.confirm === true);
      if (typeof made === "string") return fail(made === "agents.nameTaken" ? 409 : 400, made);
      record("agents.create", { user: user.name, detail: made.info.name });
      return json(made, 201);
    }
  }
  const agent = /^\/api\/agents\/([0-9a-f-]{36})$/.exec(path);
  if (agent && method === "DELETE") {
    const gone = removeKey(agent[1]!);
    if (!gone) return fail(404, "agents.notFound");
    desk.forget(gone.name);
    record("agents.remove", { user: user.name, detail: gone.name });
    return json({ ok: true });
  }
  if (agent && method === "PATCH") {
    const data = await body(req);
    if ("name" in data) {
      const renamed = renameKey(agent[1]!, data.name);
      if (typeof renamed === "string") return fail(renamed === "agents.notFound" ? 404 : renamed === "agents.nameTaken" ? 409 : 400, renamed);
      if (renamed.was !== renamed.key.name) {
        // a word asked under the old name would not match the calls made under the new one
        desk.forget(renamed.was);
        record("agents.rename", { user: user.name, detail: `${renamed.was} → ${renamed.key.name}` });
      }
    }
    if ("confirm" in data) {
      const key = setConfirm(agent[1]!, data.confirm === true);
      if (!key) return fail(404, "agents.notFound");
      record(key.confirm ? "agents.asks" : "agents.asksNot", { user: user.name, detail: key.name });
    }
    return json({ ok: true });
  }

  // ---- the assistant: a chat with a model that works with the tools of the MCP server (`assistant.ts`) ----
  if (path === "/api/assistant" && method === "GET") return json({ config: shownAssistant(), chats: listChats(user.id) });
  if (path === "/api/assistant/config" && method === "PUT") {
    const error = updateAssistant(await body(req));
    if (error) return fail(400, error);
    record("assistant.config", { user: user.name });
    return json({ config: shownAssistant() });
  }
  if (path === "/api/assistant/models" && method === "POST") {
    try {
      return json({ models: await modelsFor(await body(req)) });
    } catch (e) {
      if (e instanceof ModelError) return fail(502, "assistant." + e.code, { message: e.message });
      throw e;
    }
  }
  // where the person has Hata open: the assistant gives the addresses of apps with that host
  const assistantHost = { tools: toolsNow(), instructions: mcpInstructions, origin: `${requestProto(req)}://${req.headers.get("host") ?? new URL(req.url).host}` };
  if (path === "/api/assistant/chats" && method === "POST") {
    const chat = sayToAssistant(user, null, (await body(req)).text, assistantHost);
    return typeof chat === "string" ? fail(400, chat) : json(shownChat(chat), 201);
  }
  const talk = /^\/api\/assistant\/chats\/([0-9a-f-]{36})(?:\/(stop|calls\/([\w-]{1,120})))?$/.exec(path);
  if (talk) {
    const [, chatId, sub, callId] = talk;
    if (!sub && method === "GET") {
      const chat = findChat(user.id, chatId!);
      return chat ? json(shownChat(chat)) : fail(404, "assistant.noChat");
    }
    if (!sub && method === "DELETE") return removeChat(user.id, chatId!) ? json({ ok: true }) : fail(404, "assistant.noChat");
    if (method === "POST") {
      if (sub === "stop") return stopChat(user.id, chatId!) ? json({ ok: true }) : fail(404, "assistant.noChat");
      const data = await body(req);
      const chat = callId ? answerCall(user.id, chatId!, callId, data.run === true, assistantHost) : data.retry === true ? retryAssistant(user.id, chatId!, assistantHost) : sayToAssistant(user, chatId!, data.text, assistantHost);
      return typeof chat === "string" ? fail(chat === "assistant.noChat" ? 404 : 409, chat) : json(shownChat(chat));
    }
  }

  // ---- a connector that signs in: the question put to the administrator (`oauth.ts`) ----
  const connect = /^\/api\/oauth\/requests\/([0-9a-f-]{36})$/.exec(path);
  if (connect) {
    const q = oauthQuestion(connect[1]!);
    if (!q) return fail(404, "oauth.gone");
    if (method === "GET") return json({ name: q.name, redirect: q.redirect, level: q.level });
    if (method === "POST") {
      const data = await body(req);
      if (data.allow !== true) return json({ redirect: oauthDeclined(q.id) });
      // a link is enough to put this question on the screen: only the person who knows the password answers it
      if (!(await checkOwnPassword(user, data.password))) return fail(400, "auth.wrongPassword");
      const refused = cannotGrant(data.level);
      if (refused) return fail(400, refused);
      // the connector's own name says little ("MCP CLI Proxy"): the administrator may give the access another
      const typed = typeof data.name === "string" && data.name.trim() !== "";
      const name = typed ? cleanName(data.name) : "";
      if (typed && !name) return fail(400, "agents.badName");
      record("agents.connect", { user: user.name, detail: name && name !== q.name ? `${name} (${q.name})` : q.name });
      return json({ redirect: oauthAllowed(q.id, { level: data.level as Level, confirm: data.confirm === true, by: user.name, ...(name ? { name } : {}) }) });
    }
  }

  // ---- calls of agents that wait for an administrator's word ----
  if (path === "/api/approvals" && method === "GET") return json(desk.waiting().map(({ print: _, ...ask }) => ask));
  const asked = /^\/api\/approvals\/([0-9a-f-]{36})$/.exec(path);
  if (asked && method === "POST") {
    const ask = desk.decide(asked[1]!, (await body(req)).allow === true, user.name);
    if (!ask) return fail(404, "approvals.gone");
    record(ask.state === "allowed" ? "agents.allowed" : "agents.declined", { user: user.name, detail: `${ask.agent}: ${ask.tool}${typeof ask.args.app === "string" ? " " + ask.args.app : ""}` });
    return json({ ok: true });
  }

  // ---- who may open what ----
  if (path === "/api/access" && method === "GET") {
    const apps = (await listApps(language(url))).map((app) => {
      const compose = viewOf(app.name);
      const env = appEnv(app.name);
      const gate = compose ? gateTarget(compose, settings.dataRoot, env) : "noPort";
      const access = accessOf(app.name);
      // the app's other published ports: sign-in in front of the web port does not close them
      const others = compose ? otherPorts(compose, settings.dataRoot, env).map((p) => ({ port: p.port, guarded: guardsOf(access).some((g) => g.port === p.port) })) : [];
      return { name: app.name, title: app.title, icon: app.icon, allowed: access.allowed, protect: access.protect, cannotProtect: typeof gate === "string" ? gate : null, others };
    });
    return json({ apps: [...apps, ...(await machineAccessRows(language(url)).catch(() => []))], users: listUsers().map(({ id, name, role }) => ({ id, name, role })) });
  }

  if (path === "/api/events" && method === "GET") return events(req, server, admin, user);

  if (path === "/api/overview" && method === "GET") {
    const [docker, all, containers, everywhere] = await Promise.all([dockerInfo(), listApps(language(url)), admin ? listContainers().catch(() => []) : [], user.role === "guest" && !Object.keys(settings.access).some((k) => k.includes("@")) ? [] : machineTiles(machineList(), language(url))]);
    // the apps of other machines a member or guest may open, as those of this server
    const onMachines = everywhere.filter((app) => mayOpen(user, app.key));
    const apps = all.filter((app) => mayOpen(user, app.name));
    const system = systemStatus();
    const haSeen = haVisibleTo(admin ? user : asSeen(user));
    let dashboard;
    return json({
      system,
      docker: dockerShown(docker, admin),
      apps,
      arch: ARCH,
      adblock: admin ? blockSummary() : null,
      // with a domain, apps are opened at <label>.<domain> when Hata itself is opened by that domain
      site: { domain: siteDomain(), mode: settings.https.mode, local: localDomain(), port: listenAddress().port, address: lanAddress() },
      // whether the assistant can be asked: the pages offer it next to what is wrong
      assistant: admin && assistantReady(assistantConfig()),
      // what plays on the server's own screen, for the chip every page shows
      tv: admin && moduleOn("tv") ? tvNow() : null,
      music: admin && moduleOn("music") ? await musicNow().catch(() => null) : null,
      // ffmpeg is here: videos of this server are played in the browser by Hata's own player, the TV module on or off
      media: admin && tvStreamsHere(),
      attention: admin ? notSnoozed(attention({ system, docker, apps, activity: recent(100), update: availableUpdate(), offsite: offsiteFailure(), disks: diskHealth(), trash: trashSizeOn, absent: absent(), internet: internetTrouble(), exposed: exposedNics(), array: arrayTrouble(), shares: shareTrouble(), places: placesDown(), machines: awayMachines(), machineApps: onMachines, unused: unusedDisks(), filling: fillingUp(), pve: proxmoxTrouble(), ha: [...homeAssistantTrouble(), ...integrationTrouble(language(url))], raid: poolsTrouble(), containers: containersTrouble(), dns: [...dnsTrouble(), ...blockTrouble(), ...wildcardTrouble()], load: loadTrouble(), sysupdates: sysUpdatesTrouble() })) : [],
      // how many items are put off: the list says so and leads to them
      attentionHidden: admin ? hiddenCount() : 0,
      // who signed in from where, and what was installed by whom, is the administrators' business
      activity: admin ? recent(40) : [],
      // containers and compose projects on this machine that are not apps here yet
      importable: admin ? importCount(containers) : 0,
      // folders an administrator put on the dashboard from the file manager
      folders: admin ? pinnedFolders() : [],
      // apps of the other machines, for administrators: their tiles are `<name>@<machine>`
      machineApps: admin ? onMachines : onMachines.map(({ tips: _, login: __, ...app }) => app),
      // the other machines and their numbers, for their blocks on the dashboard
      machines: admin
        ? machineList().map((m) => {
            const back = m.online ? null : wayBack(m);
            return { id: m.id, name: m.name, online: m.online, seen: m.seen, os: [m.info?.os, m.info?.arch].filter(Boolean).join(" · "), status: m.status, ...(back && { wake: back.wake, pve: back.pve, instance: back.here?.name }) };
          })
        : [],
      dashboard: (dashboard = arrange(settings.dashboard, { apps: [...apps.map((app) => app.name), ...onMachines.map((app) => app.key)], folders: admin ? settings.folders : [], builtins: admin ? ["store", "add"] : user.role === "guest" ? [] : ["store"], servers: haSeen.map((s) => s.id), widgetServers: admin ? widgetServers() : [], admin })),
      grid: GRID,
      // Home Assistant: the servers this user sees, and the states of the tiles on the page
      ha: { servers: haSeen, states: haTileStates(haTiles(dashboard)) },
      // qBittorrent: how many are connected, and what the tiles of the apps that run it say
      // integrations: each connection with its values and its widgets' rows, the app each one is, the kinds there are
      integrations: admin ? { connections: widgetData(), apps: integrationsOfApps(apps), kinds: integrationKinds(language(url)), specs: specsInUse() } : null,
      jobs: admin ? listJobs().filter(jobToTell).map(({ log: _, ...job }) => job) : [],
    });
  }

  if (path === "/api/terminal/ws" && method === "GET") return openTerminal(req, url, server, user.name);
  if (path === "/api/terminal" && method === "GET") return json({ supported: terminals.supported(), terminals: terminals.list().map(({ key, startedAt, clients }) => ({ key, startedAt, clients })) });
  if (path === "/api/terminal" && method === "DELETE") {
    const key = url.searchParams.get("key") ?? "";
    return json({ closed: terminals.kill(key) });
  }

  if (path === "/api/appearance/wallpaper" && method === "PUT") {
    // without a stated length there is no telling how much is coming
    if (!(Number(req.headers.get("content-length")) <= MAX_WALLPAPER)) return fail(413, "appearance.tooLarge", { max: MAX_WALLPAPER / 1024 / 1024 });
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > MAX_WALLPAPER) return fail(413, "appearance.tooLarge", { max: MAX_WALLPAPER / 1024 / 1024 });
    const kind = imageType(bytes.subarray(0, 16));
    if (!kind) return fail(400, "appearance.notImage");
    await Bun.write(WALLPAPER_FILE, bytes);
    settings.appearance = { ...settings.appearance, custom: kind, stamp: Date.now(), wallpaper: "custom" };
    saveSettings();
    return json(publicSettings());
  }

  if (path === "/api/appearance/wallpaper" && method === "DELETE") {
    rmSync(WALLPAPER_FILE, { force: true });
    const look = settings.appearance;
    settings.appearance = { ...look, custom: "", stamp: 0, wallpaper: look.wallpaper === "custom" ? "" : look.wallpaper };
    saveSettings();
    return json(publicSettings());
  }

  // the layout as text: everything that is on the dashboard, for an editor instead of a mouse
  if (path === "/api/dashboard/text" && method === "GET") {
    const apps = await listApps("en");
    const onMachines = await machineTiles(machineList(), "en");
    // the tiles of every Home Assistant server stay in the text: what is not written there is gone on saving
    return json({ text: layoutText(arrange(settings.dashboard, { apps: [...apps.map((app) => app.name), ...onMachines.map((app) => app.key)], folders: settings.folders, builtins: ["store", "add"], servers: haVisibleTo(user).map((s) => s.id), widgetServers: widgetServers(), admin: true })) });
  }
  if (path === "/api/dashboard/text" && method === "PUT") {
    const data = await body(req);
    try {
      settings.dashboard = parseLayoutText(typeof data.text === "string" ? data.text : "");
    } catch (e) {
      return fail(400, "dashboard.badText", { message: e instanceof Error ? e.message.split("\n")[0]! : String(e) });
    }
    saveSettings();
    bus.publish("apps");
    return json({ ok: true });
  }

  if (path === "/api/dashboard" && method === "PUT") {
    settings.dashboard = cleanLayout(await body(req));
    saveSettings();
    bus.publish("apps");
    return json({ ok: true });
  }

  if (path === "/api/system/name" && method === "PUT") {
    const asked = await body(req);
    // Samba takes a new name only at a start, and a start cuts whatever is being copied to the folders
    const writing = asked.anyway === true ? [] : await writingNow();
    if (writing.length) return fail(409, "system.renameCopying", { file: basename(writing[0]!), count: writing.length });
    const name = await renameServer(asked.name, user.name);
    refreshLocalNames();
    // the network folders are announced under the same name
    refreshShares();
    return json({ ...name, settings: publicSettings() });
  }

  if (path === "/api/activity" && method === "GET") {
    const app = url.searchParams.get("app") ?? undefined;
    // the page of the whole history asks for it in parts
    if (url.searchParams.has("before")) return json(history(Number(url.searchParams.get("before")), 200));
    return json(recent(app ? 20 : 100, app));
  }

  if (path === "/api/schedule" && method === "GET") return json(await scheduleView());
  if (path === "/api/power" && method === "GET") return json({ ...powerReport(), sleep: await sleepReport() });
  if (path === "/api/power/schedule" && method === "PUT") return json(setPowerSchedule(await body(req), user.name));
  if (path === "/api/power/try" && method === "POST") return json(await tryWake((await body(req)).minutes, user.name));
  if (path === "/api/power/sleep" && method === "PUT") {
    const asked = await body(req);
    await setSleep(asked.serial, asked.minutes, user.name);
    return json({ sleep: await sleepReport() });
  }
  const scheduled = /^\/api\/schedule\/(backups|update|images|snapraid|pve:[a-f0-9]{8})$/.exec(path);
  if (scheduled && method === "PUT") {
    moveTime(scheduled[1]!, (await body(req)).time, user.name);
    return json(await scheduleView());
  }
  if (path === "/api/settings") {
    if (method === "GET") return json(publicSettings());
    if (method === "PUT") {
      const patch = await body(req);
      // whoever turns the rule on must not be the first one it locks out
      if (isPlainObject(patch.security) && patch.security.adminTwoFactor === true && !user.totp) return fail(400, "security.ownFirst");
      const opened = openGuest();
      if (isPlainObject(patch.security) && patch.security.guest && findUser(String(patch.security.guest))?.role !== "guest") return fail(400, "security.notGuest");
      const error = updateSettings(patch);
      if (error) return fail(400, error);
      if (settings.security.guest !== (opened?.id ?? "")) {
        // whoever entered without a password does not stay in once that is off
        if (opened) revokeSessions(opened);
        record(settings.security.guest ? "auth.guestOn" : "auth.guestOff", { user: user.name, detail: openGuest()?.name ?? opened?.name ?? "" });
      }
      // certificates take a while: the page asks for their state
      if ("https" in patch) {
        void refreshHttps(true);
        // apps of Hata's format are told their new address
        void refreshAppUrls(user.name).catch(() => {});
      }
      if ("local" in patch) {
        refreshLocalNames();
        // the shared folders are announced under the same name
        refreshShares();
      }
      return json(publicSettings());
    }
  }

  if (path === "/api/network" && method === "GET") return json(await networkReport());
  if (path.startsWith("/api/network")) {
    try {
      if (path === "/api/network/package" && method === "POST") {
        const name = (await body(req)).package ?? "network-manager";
        if (typeof name !== "string" || !NETWORK_PACKAGES.includes(name)) return fail(400, "network.failed", { message: "not a package Hata installs" });
        server.timeout(req, 0);
        const message = await installPackage(name);
        if (message) return fail(500, "network.failed", { message });
        await afterPackage(name);
        return json(await networkReport());
      }
      if (path === "/api/network/check" && method === "PUT") {
        server.timeout(req, 0);
        await setCheck((await body(req)).on, user.name);
        return json(await networkReport());
      }
      if (path === "/api/network/confirm" && method === "POST") return (await confirmChange()) ? json(await networkReport()) : fail(409, "network.nothingPending");
      if (path === "/api/network/revert" && method === "POST") {
        await revertChange();
        return json(await networkReport());
      }
      const wifi = /^\/api\/network\/([A-Za-z0-9_.-]{1,15})\/wifi$/.exec(path);
      if (wifi) {
        // looking around and joining a network take their time
        server.timeout(req, 0);
        if (method === "GET") return json({ networks: await wifiNetworks(wifi[1]!) });
        if (method === "POST") await wifiConnect(wifi[1]!, await body(req), user.name);
        else if (method === "DELETE") await wifiForget(wifi[1]!, user.name);
        else return fail(404, "network.noNic");
        return json(await networkReport());
      }
      const hotspot = /^\/api\/network\/([A-Za-z0-9_.-]{1,15})\/hotspot$/.exec(path);
      if (hotspot && (method === "PUT" || method === "DELETE")) {
        server.timeout(req, 0);
        if (method === "PUT") await startHotspot(hotspot[1]!, await body(req), user.name);
        else await stopHotspot(hotspot[1]!, user.name);
        return json(await networkReport());
      }
      // the code a phone's camera reads to join the access point
      if (hotspot && method === "GET") {
        const spot = (await networkReport()).nics.find((n) => n.name === hotspot[1])?.wifi?.hotspot;
        if (!spot) return fail(404, "network.noNic");
        return json({ qr: qrMatrix(wifiQrText(spot.ssid, spot.password)).map((row) => row.map((dark) => (dark ? "1" : "0")).join("")) });
      }
      const side = /^\/api\/network\/([A-Za-z0-9_.-]{1,15})\/side$/.exec(path);
      if (side && method === "PUT") {
        // the address the packets come from, a proxy's included: that is what the rules would stop
        await setSide(side[1]!, (await body(req)).side, server.requestIP(req)?.address ?? "", user.name);
        // the server stops announcing itself there, and the network folders follow
        refreshShares();
        return json(await networkReport());
      }
      const role = /^\/api\/network\/([A-Za-z0-9_.-]{1,15})\/role$/.exec(path);
      if (role && method === "PUT") {
        await setRole(role[1]!, (await body(req)).role, user.name);
        return json(await networkReport());
      }
      if (path === "/api/network/bridge" && method === "DELETE") return json(await takeBridgeApart(user.name));
      const bridge = /^\/api\/network\/([A-Za-z0-9_.-]{1,15})\/bridge$/.exec(path);
      if (bridge && method === "POST") return json(await makeBridge(bridge[1]!, user.name));
      const nic = /^\/api\/network\/([A-Za-z0-9_.-]{1,15})(\/handover|\/handback)?$/.exec(path);
      if (nic && method === "POST" && nic[2] === "/handover") return json(await handOver(nic[1]!, user.name));
      if (nic && method === "POST" && nic[2] === "/handback") return json(await giveBack(nic[1]!, user.name));
      if (nic && method === "PUT" && !nic[2]) return json(await changeNic(nic[1]!, await body(req), user.name));
    } catch (e) {
      if (e instanceof NetworkError) return fail(e.code === "network.noNic" ? 404 : 400, e.code, e.detail);
      throw e;
    }
  }

  if (path === "/api/images" && method === "GET") return json(await imagesStatus());
  // the answer does not wait for the registries: the page asks again while it runs
  if (path === "/api/images/check" && method === "POST") {
    void checkImages();
    return json(await imagesStatus());
  }

  if (path === "/api/notify") {
    if (method === "GET") return json(notifyStatus());
    if (method === "PUT") {
      const error = updateNotify(await body(req));
      return error ? fail(400, error) : json(notifyStatus());
    }
  }
  if (path === "/api/notify/test" && method === "POST") {
    const data = await body(req);
    const channel = CHANNELS.find((c) => c === data.channel);
    if (!channel) return fail(400, "notify.bad");
    const message = await sendTest(channel, user.id, typeof data.device === "string" ? data.device : undefined);
    return message ? fail(502, "notify.failed", { message }) : json(notifyStatus());
  }
  if (path === "/api/notify/telegram/chats" && method === "POST") {
    const chats = await telegramChats((await body(req)).token);
    return typeof chats === "string" ? fail(400, chats) : json(chats);
  }
  // sent by the service worker when the browser has replaced the subscription by itself
  if (path === "/api/notify/push/renew" && method === "POST") {
    const data = await body(req);
    return renewDevice(user.id, data.old, data.subscription) ? json({ ok: true }) : fail(404, "notify.noDevice");
  }
  if (path === "/api/notify/push") {
    if (method === "GET") return json({ key: await pushKey(), devices: listDevices(user.id) });
    if (method === "POST") {
      const data = await body(req);
      // a push service wants to know who is sending: the address this device reaches Hata by
      const error = addDevice(user.id, { subscription: data.subscription, label: data.label, lang: language(url), origin: `https://${requestHost(req)}` });
      return error ? fail(400, error) : json({ devices: listDevices(user.id) }, 201);
    }
    if (method === "DELETE") {
      removeDevice(user.id, url.searchParams.get("id") ?? "");
      return json({ devices: listDevices(user.id) });
    }
  }

  // the data folder moves as a job: the apps are stopped, the files copied, the apps pointed at them
  if (path === "/api/data-root/move" && method === "POST") {
    const job = moveData((await body(req)).path, user.name);
    return job ? json({ job: job.id, app: job.app }, 202) : json({ path: settings.dataRoot });
  }

  // the configuration folder moves as a whole, and the service restarts in the new place
  if (path === "/api/state-dir" && method === "POST") {
    const from = DATA_DIR;
    const failed = moveState((await body(req)).path);
    if (failed) return fail(failed.error === "state.busy" ? 409 : 400, failed.error, failed.detail);
    console.log(`The configuration folder is moved from ${from} by ${user.name}; restarting`);
    return json({ restarting: true }, 202);
  }

  if (path === "/api/local" && method === "GET") return json({ ...(await localNamesStatus()), port: listenAddress().port });

  if (path.startsWith("/api/dns/block")) {
    const report = () => json(blockReport(dnsClients()));
    try {
      if (path === "/api/dns/block" && method === "GET") return report();
      if (path === "/api/dns/block" && method === "PUT") {
        await setBlock(await body(req), user.name);
        return report();
      }
      if (path === "/api/dns/block/pause" && method === "POST") {
        pauseBlock((await body(req)).minutes, user.name);
        return report();
      }
      if (path === "/api/dns/block/refresh" && method === "POST") {
        refreshLists();
        return report();
      }
      if (path === "/api/dns/block/lists" && method === "POST") {
        addList(await body(req), user.name);
        return report();
      }
      const list = /^\/api\/dns\/block\/lists\/([a-z0-9]{1,16})(\/refresh)?$/.exec(path);
      if (list && list[2] && method === "POST") {
        refreshLists(list[1]!);
        return report();
      }
      if (list && !list[2] && method === "PATCH") {
        changeList(list[1]!, await body(req), user.name);
        return report();
      }
      if (list && !list[2] && method === "DELETE") {
        removeList(list[1]!, user.name);
        return report();
      }
      if (path === "/api/dns/block/rules" && method === "PUT") {
        setRules((await body(req)).text, user.name);
        return report();
      }
      if (path === "/api/dns/block/name" && method === "POST") {
        const b = await body(req);
        ruleForName(b.name, b.allow === true, user.name);
        return report();
      }
      if (path === "/api/dns/block/device" && method === "PUT") {
        setDevice(await body(req), user.name);
        return report();
      }
      if (path === "/api/dns/block/log" && method === "GET") return json(blockLog({ q: url.searchParams.get("q") ?? "", outcome: url.searchParams.get("outcome") ?? "", client: url.searchParams.get("client") ?? "", limit: Number(url.searchParams.get("limit") ?? 100) }));
      if (path === "/api/dns/block/check" && method === "GET") return json(checkName(url.searchParams.get("name"), url.searchParams.get("client"), Number(url.searchParams.get("type") ?? 1)));
      if (path === "/api/dns/block/import/apps" && method === "GET") return json(await importableApps());
      if (path === "/api/dns/block/import/file" && method === "POST") {
        if (Number(req.headers.get("content-length") ?? 0) > 1024 * 1024 * 1024) return fail(413, "request.tooLarge");
        server.timeout(req, 0);
        return json(await planFromFile(new Uint8Array(await req.arrayBuffer())));
      }
      if (path === "/api/dns/block/import/app" && method === "POST") return json(planFromApp((await body(req)).name));
      if (path === "/api/dns/block/import/apply" && method === "POST") {
        const b = await body(req);
        await applyImport(String(b.id ?? ""), (b.parts ?? {}) as Record<string, boolean>, user.name);
        return report();
      }
    } catch (e) {
      if (e instanceof BlockError) return fail(400, e.code, e.detail);
      if (e instanceof DnsError) return fail(400, e.code, e.detail);
      throw e;
    }
  }
  if (path.startsWith("/api/dns")) {
    try {
      if (path === "/api/dns" && method === "GET") return json(dnsReport(clientIp(req, server)));
      if (path === "/api/dns" && method === "PUT") {
        await setDns(await body(req), user.name);
        return json(dnsReport(clientIp(req, server)));
      }
      if (path === "/api/dns/records" && method === "POST") {
        addRecord(await body(req), user.name);
        return json(dnsReport(clientIp(req, server)));
      }
      const rec = /^\/api\/dns\/records\/(A|AAAA)\/([a-z0-9._-]{1,253})$/.exec(path);
      if (rec && method === "DELETE") {
        removeRecord(rec[2]!, rec[1]!, user.name);
        return json(dnsReport(clientIp(req, server)));
      }
    } catch (e) {
      if (e instanceof DnsError) return fail(400, e.code, e.detail);
      throw e;
    }
  }
  if (path === "/api/servers" && method === "GET") {
    const system = systemStatus();
    // only what the modules that are on have: the tree shows nothing of the others
    const instances = moduleOn("containers") ? await containersReport().then((r) => r.containers, () => []) : [];
    const machines = (moduleOn("machines") ? machineList() : []).map((m) => {
      const macs = (m.info?.macs ?? []).map((c) => c.mac);
      const guest = guestOfMachine(m.id, macs, m.ip.replace(/^::ffff:/, ""));
      return { ...m, instance: instanceOfMachine(macs, m.info?.hostname ?? m.name)?.name ?? "", guest: guest ? { host: guest.host, id: guest.id } : null };
    });
    return json(serverTree({ here: { name: system.hostname, os: systemName(), address: homeLinks()[0]?.address ?? "", cpu: system.cpu, memory: system.memory, uptime: system.uptime, hardware: hardware() }, instances, hosts: moduleOn("proxmox") ? pveHosts().map((x) => pveHost(x.id)) : [], machines, version: VERSION }));
  }
  // music on the server's own speakers
  if (path === "/api/music" && method === "GET") return json(await musicReport());
  if (path === "/api/music" && method === "PUT") {
    const data = await body(req);
    return json("speaker" in data ? await setSpeaker(data.speaker, user.name) : await setMusicOutput(data.output, user.name));
  }
  if (path === "/api/music/play" && method === "POST") {
    server.timeout(req, 0);
    return json(await playMusic(await body(req), user.name));
  }
  if (path === "/api/music/do" && method === "POST") {
    const data = await body(req);
    return json(await musicDo(data.action, data.value));
  }
  // Bluetooth devices of this server
  if (path === "/api/bluetooth" && method === "GET") return json(await bluetoothReport());
  if (path === "/api/bluetooth" && method === "PUT") {
    await setBluetoothPower((await body(req)).on === true, user.name);
    return json(await bluetoothReport());
  }
  if (path === "/api/bluetooth/start" && method === "POST") {
    server.timeout(req, 0);
    await startBluetoothService();
    return json(await bluetoothReport());
  }
  if (path === "/api/bluetooth/look" && method === "POST") {
    await lookForBluetooth((await body(req)).on !== false);
    return json(await bluetoothReport());
  }
  if (path === "/api/bluetooth/pairing" && method === "DELETE") {
    endBluetoothPairing();
    return json(await bluetoothReport());
  }
  const bluetoothDevice = /^\/api\/bluetooth\/devices\/([0-9A-Fa-f:]{17})(?:\/(pair|connect|disconnect))?$/.exec(path);
  if (bluetoothDevice) {
    const [, address, action] = bluetoothDevice;
    // a device that sleeps takes its time to answer
    server.timeout(req, 0);
    if (action === "pair" && method === "POST") pairBluetooth(address, user.name);
    else if (action === "connect" && method === "POST") await connectBluetooth(address);
    else if (action === "disconnect" && method === "POST") await disconnectBluetooth(address);
    else if (!action && method === "DELETE") await forgetBluetooth(address, user.name);
    else return fail(405, "request.notFound");
    return json(await bluetoothReport());
  }
  // the media player on the server's own screen
  if (path === "/api/tv" && method === "GET") return json(await tvReport());
  if (path === "/api/tv/install" && method === "POST") return json({ job: installTv(user.name).id }, 202);
  if (path === "/api/tv" && method === "PUT") {
    const data = await body(req);
    if ("on" in data) return json(await switchTv(data.on === true, user.name));
    if ("screen" in data) return json(await setScreen(data.screen, user.name));
    if ("bookmarks" in data) return json(await setBookmarks(data.bookmarks, user.name));
    if ("folders" in data) return json(await setTvFolders(data.folders, user.name));
    if ("audio" in data) return json(await setTvAudio(data.audio));
    if ("offset" in data) return json(await setTvOffset(data.offset));
    if ("ha" in data) return json(await setTvHa(data.ha === true, user.name));
    if ("resolution" in data || "rate" in data || "match" in data) return json(await setTvPicture(data, user.name));
    if ("language" in data) return json(await setTvLanguage(data.language, user.name));
    if ("setting" in data) return json(await setTvPref(data.setting, data.value, user.name));
    return fail(400, "tv.badAction");
  }
  // the browser's own player (not the TV module's: Files plays with it whether the TV is on or not): what the file holds, the file as a browser plays it, a subtitle of it
  if (path === "/api/media" && method === "GET") return json(await tvMediaInfo(url.searchParams.get("path"), Number(url.searchParams.get("at")) || 0, url.searchParams.get("subs")));
  if ((path === "/api/media/stream" || path === "/api/media/subs") && method === "GET") {
    server.timeout(req, 0);
    const [file, start, n] = [url.searchParams.get("path"), url.searchParams.get("start"), Number(url.searchParams.get("n") ?? "0")];
    return path.endsWith("stream") ? await tvMediaStream(file, start, n, req.signal) : await tvMediaSubs(file, start, n, req.signal, url.searchParams.get("subs"));
  }
  if (path === "/api/tv/keep" && method === "POST") return json(await keepTvPicture((await body(req)).keep === true));
  if (path === "/api/tv/now" && method === "GET") return json(await screenNow());
  if (path === "/api/tv/stream" && method === "GET") {
    server.timeout(req, 0);
    return screenStream(req.signal);
  }
  if (path === "/api/tv/shot" && method === "GET") return new Response((await screenShot(url.searchParams.get("big") === "1")) as BufferSource as BodyInit, { headers: { "content-type": "image/jpeg", "cache-control": "no-store" } });
  if (path === "/api/tv/browser/install" && method === "POST") return json({ job: installBrowser(user.name).id }, 202);
  if (path === "/api/tv/browser" && method === "POST") {
    const data = await body(req);
    await browserDo(data.action, data.value, user.name);
    return json({ ok: true });
  }
  const shown = method === "POST" ? await tvAct(path, () => body(req), user.name) : null;
  if (shown) return json(shown);
  if (path === "/api/domains" && method === "GET") return json(await domainsReport(language(url), await forwardsReport()));
  if (path === "/api/ports" && method === "POST") return json(await addForward(await body(req), user.name));
  const forwarded = /^\/api\/ports\/(\d{1,5})$/.exec(path);
  if (forwarded && method === "PUT") return json(await changeForward(Number(forwarded[1]), await body(req), user.name));
  if (forwarded && method === "DELETE") {
    await removeForward(Number(forwarded[1]), user.name);
    return json({ ok: true });
  }
  if (path === "/api/domains" && method === "POST") return json(addName(await body(req), user.name));
  const named = /^\/api\/domains\/([a-z0-9-]{1,63})$/.exec(path);
  if (named && method === "PUT") return json(changeName(named[1]!, await body(req), user.name));
  if (named && method === "DELETE") {
    removeName(named[1]!, user.name);
    return json({ ok: true });
  }
  if (path === "/api/https" && method === "GET") {
    return json({ mode: settings.https.mode, listening: !!httpsServer, error: httpsError, httpPort: listenAddress().port, certificates: certificateStates(await httpsNames()), wildcard: wildcardReport() });
  }
  if (path === "/api/https/wildcard" && method === "PUT") {
    server.timeout(req, 60);
    await setWildcard(await body(req), user.name);
    void closeOutside().catch(() => {});
    void refreshHttps(true);
    return json({ ok: true });
  }
  if (path === "/api/https/wildcard/done" && method === "POST") {
    manualDone();
    return json({ ok: true });
  }
  if (path === "/api/https/retry" && method === "POST") {
    void refreshHttps(true);
    return json({ started: true }, 202);
  }
  if (path === "/api/https/check" && method === "POST") {
    const domain = siteDomain();
    if (!domain) return fail(400, "settings.needDomain");
    return json(await Promise.all([checkDomain(domain), checkDomain(`hata-check.${domain}`)]));
  }

  // ---- disks and their health ----
  const storage = async (more: Record<string, unknown> = {}) => {
    const listed = await listDisks();
    // long work on a disk, so a page opened meanwhile can follow it and stop it
    const work = listJobs().find((j) => j.app === "" && j.status === "running" && ["format", "fsck", "wipe", "pool", "resize", "surface", "writetest", "image", "restoreimage"].includes(j.kind));
    const working = work ? { id: work.id, kind: work.kind, target: work.target ?? "", stoppable: !!work.stoppable, line: work.log.at(-1) ?? "" } : null;
    noteTypes([...new Set(listed.disks.flatMap((d) => d.volumes.map((v) => v.fstype)))]);
    // which apps use a folder of the data folder: their folders outside AppData
    const folders = installedNames().map((name) => ({ name, folders: appFolders(name).other }));
    return json({ ...listed, fills: fills(folders), mounting: mountingReport(listed.disks), array: arrayReport(), raids: poolsReport(), working, ...more });
  };
  // what erases a disk or a partition needs its name typed, here and not only on the page: a password alone let a
  // request erase a disk full of a person's files (2026-11-30)
  const typedName = (data: Record<string, unknown>, name: string) => String(data.confirm ?? "").trim() === name;
  const refused = (failure: Extract<Outcome, { error: string }>) => fail(400, failure.error, { message: failure.message ?? "", ...(failure.needs ?? {}) });
  // a long piece of work on a disk: answered at once with the job the page then follows
  // `canStop` — the page offers "Stop"; `work` gets the signal
  const diskJob = (kind: "format" | "fsck" | "wipe" | "pool" | "resize" | "surface" | "writetest" | "image" | "restoreimage", target: string, by: string, work: (log: (line: string) => void, stop?: AbortSignal) => Promise<void>, started: (job: Job) => void = () => {}, canStop = false) => {
    try {
      const stopper = new AbortController();
      const job = startJob("", kind, by, (log) => work(log, canStop ? stopper.signal : undefined), true);
      job.target = target;
      if (canStop) stoppable(job, stopper);
      started(job);
      return json({ job: job.id }, 202);
    } catch (e) {
      if (e instanceof AppError && e.code === "app.busy") return fail(409, "disk.working");
      throw e;
    }
  };
  const failureWords = (failure: Extract<Outcome, { error: string }>) => `${({ "disk.busy": "Something is still using the folder.", "disk.mountFailed": "The disk could not be connected.", "disk.formatFailed": "The disk could not be formatted.", "disk.wipeFailed": "The disk could not be erased.", "disk.resizeFailed": "The size could not be changed.", "disk.inUse": "The disk is in use.", "disk.stopped": "Stopped.", "erase.failed": "The disk could not be erased this way.", "erase.cut": "The disk's own erase did not answer.", "erase.cannot": "This way of erasing cannot be used on the disk now.", "erase.needsTool": "This way of erasing needs a program that is not installed.", "image.failed": "The image could not be made or put back.", "image.damaged": "A file of the image is not as it was written:" } as Record<string, string>)[failure.error] ?? failure.error} ${failure.message ?? ""}`.trim();
  const changed = (outcome: Outcome) => ("error" in outcome ? refused(outcome) : storage());
  if (path === "/api/disks" && method === "GET") {
    await lookAtPools();
    return storage();
  }
  // arrays and pools the system has (md, ZFS, btrfs): their own check started or stopped, error counters cleared
  if ((path === "/api/disks/raid/check" || path === "/api/disks/raid/clear") && method === "POST") {
    const data = await body(req);
    try {
      if (path.endsWith("/check")) await poolCheck(data.id, data.action, user.name);
      else await poolClear(data.id, user.name);
    } catch (e) {
      if (e instanceof PoolError) return fail(400, e.code, { message: e.message });
      throw e;
    }
    return storage();
  }

  // ---- folders of other machines mounted here (never through MCP: passwords) ----
  if (path === "/api/netplaces" && method === "GET") return json(await listPlaces());
  if (path === "/api/netplaces/discover" && method === "GET") return json(await discoverPlaces());
  if (path === "/api/netplaces/shares" && method === "POST") return json(await placeShares(await body(req)));
  if (path === "/api/netplaces/package" && method === "POST") {
    server.timeout(req, 0);
    const failed = await installPlaceTools((await body(req)).kind);
    return failed ? fail(500, "netplace.packageFailed", { message: failed }) : json(await listPlaces());
  }
  if (path === "/api/netplaces" && method === "POST") {
    server.timeout(req, 0);
    const res = await savePlace(await body(req), null, user.name);
    return Array.isArray(res) ? json({ places: res }, 201) : json(res);
  }
  const place = /^\/api\/netplaces\/([a-z0-9-]{1,40})(\/retry)?$/.exec(path);
  if (place && method === "POST" && place[2]) {
    server.timeout(req, 0);
    return json({ places: await retryPlace(place[1]!) });
  }
  if (place && !place[2] && method === "PUT") {
    server.timeout(req, 0);
    const res = await savePlace(await body(req), place[1]!, user.name);
    return Array.isArray(res) ? json({ places: res }) : json(res);
  }
  if (place && !place[2] && method === "DELETE") return json({ places: await removePlace(place[1]!, user.name) });
  if (path === "/api/disks/check" && method === "POST") {
    // a disk that sleeps takes its time to spin up
    server.timeout(req, 0);
    await checkDisks(true);
    return storage();
  }
  if (path === "/api/disks/tool" && method === "POST") {
    server.timeout(req, 0);
    const message = await installTool();
    if (message) return fail(500, "disk.installFailed", { message });
    return storage();
  }
  // what a disk action said it lacks, installed by the button next to the reason and the command
  if (path === "/api/disks/package" && method === "POST") {
    const name = (await body(req)).package;
    if (typeof name !== "string" || !["ntfs-3g", "fdisk", "sfdisk", "util-linux", "e2fsprogs", "dosfstools", "exfatprogs", "mergerfs", "snapraid", "btrfs-progs", "xfsprogs", "hdparm", "partclone", "zstd", "nvme-cli"].includes(name)) return fail(400, "disk.packageFailed", { message: "not a package Hata installs" });
    server.timeout(req, 0);
    const message = await installPackage(name);
    if (message) return fail(500, "disk.packageFailed", { message });
    await lookAtPools();
    return storage();
  }
  // erasing a disk asks for the password, like everything that cannot be undone by a second click
  const diskFormat = /^\/api\/disks\/([A-Za-z0-9_-]+)\/format$/.exec(path);
  if (diskFormat && method === "POST") {
    const data = await body(req);
    // a new partition in free room erases nothing
    if (data.part !== "free" && !(await checkOwnPassword(user, data.password))) return fail(400, "auth.wrongPassword");
    if (data.part !== "free" && !typedName(data, String(data.part ?? "") ? String(data.part).replace(/^\/dev\//, "") : diskFormat[1]!)) return fail(400, "disk.notNamed");
    // a large disk takes its time
    server.timeout(req, 0);
    const ask = { part: String(data.part ?? ""), size: Number(data.bytes) || 0, fs: String(data.fs ?? ""), label: String(data.label ?? ""), connect: data.connect === "keep" || data.connect === "once" ? data.connect : "no", name: String(data.name ?? ""), ...(data.part === "free" && typeof data.at === "number" ? { at: data.at } : {}), ...(data.trim === true && !data.part ? { trim: true } : {}) };
    const seen = { serial: String(data.serial ?? ""), size: Number(data.size) };
    // what can be refused is refused at once, in the dialog; the work itself is a job with a log
    const may = await formatDisk(diskFormat[1]!, seen, ask, user.name, undefined, true);
    if ("error" in may) return refused(may);
    return diskJob("format", diskFormat[1]!, user.name, async (log) => {
      const done = await formatDisk(diskFormat[1]!, seen, ask, user.name, log);
      if ("error" in done) throw new Error(failureWords(done));
      log(done.path ? `Done: connected as ${done.path}` : "Done");
    });
  }
  // the partitions of a disk with what may be done to each one's size; one made larger or smaller, or taken away
  const diskParts = /^\/api\/disks\/([A-Za-z0-9_-]+)\/parts$/.exec(path);
  if (diskParts && method === "GET") {
    const listed = await partsOf(diskParts[1]!);
    return "error" in listed ? refused(listed) : json(listed);
  }
  const partResize = /^\/api\/disks\/([A-Za-z0-9_-]+)\/resize$/.exec(path);
  if (partResize && method === "POST") {
    const data = await body(req);
    if (!(await checkOwnPassword(user, data.password))) return fail(400, "auth.wrongPassword");
    server.timeout(req, 0);
    const seen = { serial: String(data.serial ?? ""), size: Number(data.size) };
    const device = String(data.device ?? "");
    const bytes = Number(data.bytes);
    const may = await resizePart(partResize[1]!, seen, device, bytes, user.name, undefined, true);
    if ("error" in may) return refused(may);
    return diskJob("resize", device, user.name, async (log) => {
      const done = await resizePart(partResize[1]!, seen, device, bytes, user.name, log);
      if ("error" in done) throw new Error(failureWords(done));
      log("Done");
    });
  }
  const partDelete = /^\/api\/disks\/([A-Za-z0-9_-]+)\/delete-part$/.exec(path);
  if (partDelete && method === "POST") {
    const data = await body(req);
    if (!(await checkOwnPassword(user, data.password))) return fail(400, "auth.wrongPassword");
    if (!typedName(data, String(data.device ?? "").replace(/^\/dev\//, ""))) return fail(400, "disk.notNamed");
    server.timeout(req, 0);
    return changed(await deletePart(partDelete[1]!, { serial: String(data.serial ?? ""), size: Number(data.size) }, String(data.device ?? ""), user.name));
  }
  const diskWipe = /^\/api\/disks\/([A-Za-z0-9_-]+)\/wipe$/.exec(path);
  if (diskWipe && method === "POST") {
    const data = await body(req);
    if (!(await checkOwnPassword(user, data.password))) return fail(400, "auth.wrongPassword");
    if (!typedName(data, diskWipe[1]!)) return fail(400, "disk.notNamed");
    const seen = { serial: String(data.serial ?? ""), size: Number(data.size) };
    // `thorough` is how pages before 0.35 asked for the zeros
    const how: EraseHow = isEraseHow(data.how) ? data.how : data.thorough === true ? "zeros" : "quick";
    const may = await wipeDisk(diskWipe[1]!, seen, how, user.name, undefined, true);
    if ("error" in may) return refused(may);
    return diskJob("wipe", diskWipe[1]!, user.name, async (log, stop) => {
      const done = await wipeDisk(diskWipe[1]!, seen, how, user.name, log, false, stop);
      if ("error" in done) throw new Error(failureWords(done));
      log("Done: the disk is empty");
    }, undefined, how === "zeros" || how === "discard");
  }
  // how a disk may be erased by its own controller, and TRIM of its file systems in everyday life
  const diskFlash = /^\/api\/disks\/([A-Za-z0-9_-]+)\/flash$/.exec(path);
  if (diskFlash && method === "GET") {
    const disk = (await listDisks()).disks.find((d) => d.name === diskFlash[1]);
    if (!disk) return fail(404, "disk.unknown");
    // a disk being erased is not asked: its password would be taken off under the erase
    const busy = listJobs().some((j) => j.status === "running" && j.target === disk.name);
    const facts = await flashFacts(disk, !busy);
    const ways = eraseWays(facts);
    return json({ ways, best: bestWay(ways, facts.solid), trim: await trimState(disk), solid: facts.solid, ata: facts.ata, nvme: facts.nvme });
  }
  if (path === "/api/disks/trim" && method === "POST") {
    const failed = await enableTrim();
    if (failed) return fail(500, failed.error, { message: failed.message ?? "" });
    record("system.disk.trimOn", { user: user.name });
    return json({ ok: true });
  }
  // looking a file system over, and mending it: the answer carries what the program said
  if (path === "/api/disks/fsck" && method === "POST") {
    const data = await body(req);
    server.timeout(req, 0);
    const device = String(data.device ?? "");
    const may = await checkVolume(device, data.repair === true, user.name, undefined, true);
    if ("error" in may) return refused(may);
    let job: Job | undefined;
    const answer = diskJob("fsck", device, user.name, async (log, stop) => {
      const checked = await checkVolume(device, data.repair === true, user.name, log, false, stop);
      if ("error" in checked) throw new Error(failureWords(checked));
      if (job) job.result = checked;
    }, (started) => (job = started), data.repair !== true);
    return answer;
  }
  if (path === "/api/disks/label" && method === "POST") {
    const data = await body(req);
    server.timeout(req, 0);
    return changed(await relabel(String(data.device ?? ""), String(data.label ?? ""), user.name));
  }
  if (path === "/api/disks/connect" && method === "POST") {
    const data = await body(req);
    server.timeout(req, 0);
    return changed(await connectVolume(String(data.device ?? ""), String(data.name ?? ""), data.keep === true, user.name));
  }
  if (path === "/api/disks/merge" && method === "POST") {
    const data = await body(req);
    return changed(await mergeFolders(data.folders, String(data.name ?? ""), user.name));
  }
  // several disks at once: formatted, connected, merged, protected — refused as a whole before anything is done
  if (path === "/api/disks/plan" && method === "POST") {
    const data = await body(req);
    const plan = readPlan(data);
    if (typeof plan === "string") return fail(400, plan);
    if (plan.disks.some((d) => d.step === "format") && !(await checkOwnPassword(user, data.password))) return fail(400, "auth.wrongPassword");
    server.timeout(req, 0);
    const may = await checkPlan(plan, user.name);
    if (may) return refused(may);
    return diskJob("pool", plan.goal, user.name, (log) => runPlan(plan, user.name, log, failureWords));
  }
  if (path === "/api/disks/uses" && method === "GET") {
    const folder = url.searchParams.get("path") ?? "";
    return json({ holds: whyKept(folder), uses: await diskUses(folder) });
  }
  if (path === "/api/disks/disconnect" && method === "POST") {
    server.timeout(req, 0);
    const data = await body(req);
    const folder = String(data.path ?? "");
    // what keeps files open there is stopped first — only once nothing of Hata's own forbids the disconnect
    if (data.stop === true && !whyKept(folder)) await letGo(folder, user.name);
    return changed(await disconnect(folder, user.name));
  }
  // every program of the system Hata relies on, in one list
  if (path === "/api/tools" && method === "GET") return json(await toolsReport());
  const tool = /^\/api\/tools\/([a-z0-9-]+)\/install$/.exec(path);
  if (tool && method === "POST") {
    server.timeout(req, 0);
    const done = await installOne(tool[1]!, user.name);
    if ("job" in done) return json({ job: done.job.id }, 202);
    if (done.error) return fail(500, "tools.installFailed", { message: done.error });
    return json(await toolsReport());
  }
  const toolGone = /^\/api\/tools\/([a-z0-9-]+)\/remove$/.exec(path);
  if (toolGone && method === "POST") {
    // without Docker every app is down: asked for the password, like everything that hurts to undo
    if (toolGone[1] === "docker" && !(await checkOwnPassword(user, (await body(req)).password))) return fail(400, "auth.wrongPassword");
    server.timeout(req, 0);
    const failed = await removeOne(toolGone[1]!, user.name);
    if (failed) return fail(failed.message ? 500 : 409, failed.code, { message: failed.message ?? "" });
    return json(await toolsReport());
  }
  // newer versions of the system's packages — of this server, or of a machine (never through MCP)
  const sysUp = /^\/api\/(?:machines\/([a-f0-9]{8})\/)?system\/updates(?:\/(check|upgrade))?$/.exec(path);
  if (sysUp) {
    const at = sysUp[1] ?? "";
    if (!sysUp[2] && method === "GET") return json(packageUpdates(at));
    if (sysUp[2] === "check" && method === "POST") {
      server.timeout(req, 0);
      return json(await checkUpdates(at));
    }
    if (sysUp[2] === "upgrade" && method === "POST") return json({ job: upgradeSystem((await body(req)).packages, user.name, at).id }, 202);
    return fail(404, "request.notFound");
  }
  // remote access: the server in the person's own private network
  if (path === "/api/tailscale" && method === "GET") return json(await tailscaleReport(listenAddress().port));
  if (path.startsWith("/api/tailscale/") && method === "POST") {
    const what = path.slice("/api/tailscale/".length);
    if (what === "install") return json({ job: installTailscale(user.name).id }, 202);
    server.timeout(req, 0);
    const data = await body(req);
    if (what === "start") await startTailscale();
    else if (what === "connect") await connectTailscale(data.server, user.name);
    else if (what === "disconnect") await disconnectTailscale(user.name);
    else if (what === "signout") await signOutTailscale(user.name);
    else if (what === "networks") await offerNetworks(data.on === true, user.name);
    else return fail(404, "request.notFound");
    return json(await tailscaleReport(listenAddress().port));
  }
  // WireGuard: devices let in to this server, and this server joining somebody else's
  if (path === "/api/wireguard" && method === "GET") return json(await wireguardReport(listenAddress().port));
  if (path.startsWith("/api/wireguard/")) {
    server.timeout(req, 0);
    const what = path.slice("/api/wireguard/".length);
    const one = /^devices\/([0-9a-f]{8})$/.exec(what);
    let extra = {};
    if (what === "server" && method === "PUT") await setWireguardServer(await body(req), user.name);
    else if (what === "devices" && method === "POST") extra = { added: await addWireguardDevice(await body(req), user.name) };
    else if (one && method === "GET") {
      const file = wireguardDeviceFile(one[1]!);
      // the file for a computer: saved under the device's name
      if (url.searchParams.has("download")) return new Response(file.conf, { headers: { "x-content-type-options": "nosniff", "content-type": "application/octet-stream", "content-disposition": disposition("attachment", `${file.name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "hata"}.conf`), "cache-control": "no-store" } });
      return json({ ...file, qr: qrMatrix(file.conf).map((row) => row.map((dark) => (dark ? "1" : "0")).join("")) });
    } else if (one && method === "PUT") await changeWireguardDevice(one[1]!, await body(req));
    else if (one && method === "DELETE") await removeWireguardDevice(one[1]!, user.name);
    else if (what === "client" && method === "PUT") extra = await setWireguardClient(await body(req), user.name);
    else if (what === "client" && method === "DELETE") await forgetWireguardClient(user.name);
    else return fail(404, "request.notFound");
    return json({ ...(await wireguardReport(listenAddress().port)), ...extra });
  }
  // Docker itself, for a server that has none: the button on the home page
  if (path === "/api/docker" && method === "GET") return json({ ...(await dockerInfo()), install: DOCKER_INSTALL_COMMAND });
  if (path === "/api/docker/install" && method === "POST") return json({ job: installDocker(user.name).id }, 202);
  // where Docker keeps its data, moving it to another disk, and its regular clean-up — this server only
  if (path === "/api/docker/place" && method === "GET") {
    server.timeout(req, 0);
    return json({ ...(await dockerPlace(url.searchParams.get("count") === "1")), clean: lastClean() });
  }
  if (path === "/api/docker/place" && method === "POST") {
    const b = await body(req);
    if (b.dry === true) return json({ ok: (await moveDocker(b.path, user.name, true)) === null });
    // every app stops while Docker's folders are copied: asked like erasing a disk
    if (!(await checkOwnPassword(user, b.password))) return fail(400, "auth.wrongPassword");
    return json({ job: (await moveDocker(b.path, user.name))!.id }, 202);
  }
  if (path === "/api/docker/clean" && method === "POST") {
    server.timeout(req, 0);
    return json(await cleanDocker(user.name));
  }
  // images and volumes — of this server, or of a machine (`/api/machines/<id>/docker/…`): what uses
  // them, and taking away what nothing uses (never through MCP)
  const dockerOf = /^\/api\/(?:machines\/([a-f0-9]{8})\/)?docker\/(.+)$/.exec(path);
  if (dockerOf && dockerOf[2] !== "install" && dockerOf[2] !== "start") {
    const at = dockerOf[1];
    const rest = dockerOf[2]!;
    if (rest === "space" && method === "GET") {
      // the sizes of volumes are counted by walking them
      server.timeout(req, 0);
      return json(await dockerSpace(at));
    }
    const image = /^images\/(sha256:[0-9a-f]{64})$/.exec(rest);
    if (image && method === "DELETE") {
      await dropImage(image[1]!, user.name, at);
      return json({ ok: true });
    }
    const volume = /^volumes\/([A-Za-z0-9][A-Za-z0-9_.-]{0,254})$/.exec(rest);
    if (volume && method === "DELETE") {
      await dropVolume(volume[1]!, user.name, at);
      return json({ ok: true });
    }
    const pruned = /^(images|volumes|cache)\/prune$/.exec(rest);
    if (pruned && method === "POST") {
      // every volume nothing uses goes with its data: asked like erasing a disk
      if (pruned[1] === "volumes" && !(await checkOwnPassword(user, (await body(req)).password))) return fail(400, "auth.wrongPassword");
      server.timeout(req, 0);
      return json(await pruneDocker(pruned[1] as "images" | "volumes" | "cache", user.name, at));
    }
    return fail(404, "request.notFound");
  }
  if (path === "/api/docker/start" && method === "POST") {
    await startDocker();
    return json(await dockerInfo());
  }
  // the answer goes out first, then the server goes down
  if (path === "/api/load" && method === "GET") return json(loadReport());
  if (path === "/api/system/power" && method === "POST") {
    const { action } = await body(req);
    if (action !== "reboot" && action !== "poweroff") return fail(404, "request.notFound");
    if (process.getuid?.() !== 0) return fail(403, "system.powerDenied");
    record(`system.power.${action}`, { user: user.name });
    setTimeout(() => Bun.spawn(["systemctl", action], { stdout: "ignore", stderr: "ignore" }), 500);
    return json({ ok: true });
  }
  // protection from a disk failure; the long runs answer at once and the page follows them
  // the files gone since the last sync, to bring one back by its name
  if (path === "/api/disks/array/gone" && method === "GET") {
    server.timeout(req, 0);
    // the window looks once as it opens; typing a name searches what that look found
    if (url.searchParams.get("look") === "1") await lookAgain();
    return json(goneList(url.searchParams.get("q")));
  }
  if (path.startsWith("/api/disks/array")) {
    try {
      const what = path.slice("/api/disks/array".length);
      if (what === "" && method === "PUT") setUpArray(await body(req), user.name);
      else if (what === "" && method === "DELETE") turnOffArray(url.searchParams.get("wipe") === "1", user.name);
      else if (method !== "POST") return fail(404, "notFound");
      else if (what === "/sync") {
        const asked = await body(req);
        syncArray(asked.force === true, user.name, asked.empty === true);
      }
      else if (what === "/scrub") scrubArray((await body(req)).whole === true, user.name);
      else if (what === "/repair") repairArray(user.name);
      else if (what === "/fix") bringBack((await body(req)).disk, user.name);
      else if (what === "/fix-file") {
        const asked = await body(req);
        bringBackFile(asked.disk, asked.path, user.name);
      }
      else if (what === "/rebuild") rebuildParity(user.name);
      else if (what === "/stop") stopArray();
      else return fail(404, "notFound");
      return storage();
    } catch (e) {
      if (e instanceof ArrayError) return fail(400, e.code, e.detail);
      throw e;
    }
  }
  if (path === "/api/disks/ignore" && method === "POST") {
    ignoreDisk((await body(req)).id);
    return storage();
  }
  // the answer does not wait for the measuring: the page asks again while it runs
  if (path === "/api/disks/fills" && method === "POST") {
    void measureFills();
    return storage();
  }
  // the whole surface read, nothing written: a job the page follows and may stop
  const diskSurface = /^\/api\/disks\/([A-Za-z0-9_-]+)\/surface$/.exec(path);
  if (diskSurface && method === "POST") {
    const data = await body(req);
    const may = await mayReadSurface(diskSurface[1]!, { serial: String(data.serial ?? ""), size: Number(data.size) });
    if ("error" in may) return fail(may.error === "disk.unknown" ? 404 : 400, may.error);
    return diskJob("surface", diskSurface[1]!, user.name, async (log, stop) => {
      const found = await readSurface(may.disk, user.name, log, stop);
      const job = listJobs().find((j) => j.kind === "surface" && j.status === "running" && j.target === diskSurface[1]);
      if (job) job.result = found;
    }, (job) => void (job.title = may.disk.model || may.disk.name), true);
  }
  // the whole disk written over with a pattern and read back: erases it, so the password and the same guards as erasing
  const diskWriteTest = /^\/api\/disks\/([A-Za-z0-9_-]+)\/writetest$/.exec(path);
  if (diskWriteTest && method === "POST") {
    const data = await body(req);
    if (!(await checkOwnPassword(user, data.password))) return fail(400, "auth.wrongPassword");
    if (!typedName(data, diskWriteTest[1]!)) return fail(400, "disk.notNamed");
    const seen = { serial: String(data.serial ?? ""), size: Number(data.size) };
    const erase = isEraseHow(data.erase) ? data.erase : undefined;
    const may = await writeTestDisk(diskWriteTest[1]!, seen, user.name, undefined, true, undefined, erase);
    if ("error" in may) return refused(may);
    const model = (await listDisks()).disks.find((d) => d.name === diskWriteTest[1])?.model;
    return diskJob("writetest", diskWriteTest[1]!, user.name, async (log, stop) => {
      const done = await writeTestDisk(diskWriteTest[1]!, seen, user.name, log, false, stop, erase);
      if ("error" in done) throw new Error(failureWords(done));
      const job = listJobs().find((j) => j.kind === "writetest" && j.status === "running" && j.target === diskWriteTest[1]);
      if (job) job.result = done.result;
    }, (job) => void (job.title = model || diskWriteTest[1]), true);
  }
  // an image of a disk or a partition into a folder, read only; and a disk or a partition put back from one
  if (path === "/api/disks/image" && method === "GET") {
    const found = imageAt(url.searchParams.get("path") ?? "");
    if ("error" in found) return refused(found);
    return json({ folder: found.folder, manifest: found.manifest, needed: neededBytes(found.manifest) });
  }
  const diskImage = /^\/api\/disks\/([A-Za-z0-9_-]+)\/image$/.exec(path);
  if (diskImage && method === "POST") {
    const data = await body(req);
    const seen = { serial: String(data.serial ?? ""), size: Number(data.size) };
    const ask = { part: typeof data.part === "string" ? data.part : "", dir: String(data.dir ?? ""), name: String(data.name ?? "").trim(), rescue: data.rescue === true };
    const may = await takeImage(diskImage[1]!, seen, ask, user.name, undefined, true);
    if ("error" in may) return refused(may);
    const model = (await listDisks()).disks.find((d) => d.name === diskImage[1])?.model;
    return diskJob("image", diskImage[1]!, user.name, async (log, stop) => {
      const done = await takeImage(diskImage[1]!, seen, ask, user.name, log, false, stop);
      if ("error" in done) throw new Error(failureWords(done));
      const job = listJobs().find((j) => j.kind === "image" && j.status === "running" && j.target === diskImage[1]);
      if (job) job.result = { folder: done.folder };
    }, (job) => void (job.title = model || diskImage[1]), true);
  }
  const diskRestore = /^\/api\/disks\/([A-Za-z0-9_-]+)\/restore$/.exec(path);
  if (diskRestore && method === "POST") {
    const data = await body(req);
    const part = typeof data.part === "string" ? data.part : "";
    if (!(await checkOwnPassword(user, data.password))) return fail(400, "auth.wrongPassword");
    if (!typedName(data, part ? part.replace(/^\/dev\//, "") : diskRestore[1]!)) return fail(400, "disk.notNamed");
    const seen = { serial: String(data.serial ?? ""), size: Number(data.size) };
    const from = String(data.from ?? "");
    const may = await restoreImage(diskRestore[1]!, seen, from, part, user.name, undefined, true);
    if ("error" in may) return refused(may);
    const model = (await listDisks()).disks.find((d) => d.name === diskRestore[1])?.model;
    return diskJob("restoreimage", diskRestore[1]!, user.name, async (log, stop) => {
      const done = await restoreImage(diskRestore[1]!, seen, from, part, user.name, log, false, stop);
      if ("error" in done) throw new Error(failureWords(done));
    }, (job) => void (job.title = model || diskRestore[1]), true);
  }
  // Hata forgets what it kept of the disk's past and counts from now
  const diskForget = /^\/api\/disks\/([A-Za-z0-9_-]+)\/forget$/.exec(path);
  if (diskForget && method === "POST") {
    const failed = await forgetHistory(diskForget[1]!);
    if (failed) return fail(404, failed);
    return storage();
  }
  const diskTest = /^\/api\/disks\/([A-Za-z0-9_-]+)\/test$/.exec(path);
  if (diskTest && method === "POST") {
    const type = (await body(req)).type === "long" ? "long" : "short";
    const failed = await startSelfTest(diskTest[1]!, type);
    if (failed) return fail(failed === "disk.unknown" ? 404 : 400, failed);
    return storage();
  }

  // ---- folders shared over the network ----
  if (path === "/api/shares" && method === "GET") return json(await listShares());
  if (path === "/api/shares" && method === "POST") return json(await addShare(await body(req), user), 201);
  if (path === "/api/shares/tool" && method === "POST") {
    server.timeout(req, 0);
    return json(await installSamba());
  }
  if (path.startsWith("/api/shares/") && (method === "PUT" || method === "DELETE")) {
    let name: string;
    try {
      name = decodeURIComponent(path.slice("/api/shares/".length));
    } catch {
      return fail(404, "shares.notFound");
    }
    return json(method === "PUT" ? await changeShare(name, await body(req)) : await removeShare(name, user));
  }

  if (path === "/api/update" && method === "GET") return json(updateStatus());
  if (path === "/api/update/check" && method === "POST") return json(await checkForUpdate());
  if (path === "/api/update/install" && method === "POST") {
    const error = startUpdate(user.name);
    return error ? fail(409, error) : json({ started: true }, 202);
  }
  if (path === "/api/update/cancel" && method === "POST") return cancelUpdate() ? json({ cancelled: true }) : fail(409, "update.notCancellable");
  if (path === "/api/update/rollback" && method === "POST") {
    const error = startRollback(user.name);
    return error ? fail(409, error) : json({ started: true }, 202);
  }

  // the backup folder on a network place is read in this process: not while its server is silent
  if ((path === "/api/backups" || path.startsWith("/api/backups/")) && !(await answers(backupDir()))) return fail(503, "backup.placeSilent", { path: networkMountOf(backupDir()) });
  if (path === "/api/backups" && method === "GET") return json(await backupOverview(language(url)));
  if (path === "/api/backups/run" && method === "POST") {
    // the run takes minutes; its progress shows up as jobs and in the overview
    void runBackups(user.name);
    return json({ started: true }, 202);
  }
  if (path === "/api/backups/server" && method === "POST") {
    await takeServerSnapshot("manual");
    record("system.backup.done", { user: user.name });
    return json(await backupOverview(language(url)), 201);
  }
  // "remind me later" for an item of the "needs attention" list
  if (path === "/api/attention/snooze" && method === "POST") {
    const error = snooze(await body(req));
    return error ? fail(400, error) : json({ ok: true });
  }
  // what is put off, for the page that brings it back
  if (path === "/api/attention/hidden" && method === "GET") return json({ hidden: hidden() });
  if (path === "/api/attention/wake" && method === "POST") {
    const id = (await body(req)).id;
    if (typeof id !== "string" || !unsnooze(id)) return fail(404, "attention.badItem");
    return json({ hidden: hidden() });
  }
  if (path === "/api/backups/offsite" && method === "PUT") {
    const error = saveOffsite(await body(req));
    return error ? fail(400, error) : json(await backupOverview(language(url)));
  }
  if (path === "/api/backups/offsite/check" && method === "POST") {
    const trust = (await body(req)).trust;
    return json(await checkOffsite(typeof trust === "string" ? trust : undefined));
  }
  if (path === "/api/backups/offsite/host" && method === "DELETE") {
    forgetHost();
    return json(await backupOverview(language(url)));
  }
  if (path === "/api/backups/offsite/sync" && method === "POST") {
    mirror();
    return json({ started: true }, 202);
  }
  // the folders of an app outside AppData: which of them go into its snapshots
  const chosen = /^\/api\/backups\/([a-z0-9_-]+)\/folders$/.exec(path);
  if (chosen && (method === "GET" || method === "PUT")) {
    const name = chosen[1]!;
    if (!installedNames().includes(name)) return fail(404, "app.notFound");
    if (method === "PUT") {
      const asked = (await body(req)).folders;
      const { other } = appFolders(name);
      if (!Array.isArray(asked) || asked.some((p) => typeof p !== "string" || !other.includes(p) || !extraAllowed(p))) return fail(400, "backup.badFolder");
      const error = updateSettings({ backup: { folders: { [name]: asked } } });
      if (error) return fail(400, error);
      record("app.backup.folders", { app: name, user: user.name, detail: String(asked.length) });
    }
    const { included, other, extra } = appFolders(name);
    // counting a large folder takes its time; one that takes too long simply has no number
    server.timeout(req, 0);
    return json({
      always: included,
      folders: await Promise.all(other.map(async (folder) => ({ path: folder, allowed: extraAllowed(folder), included: extra.includes(folder), size: extraAllowed(folder) ? await folderSize(folder) : null }))),
    });
  }
  // looking inside a snapshot
  const inside = /^\/api\/backups\/([a-z0-9_-]+(?:@[a-f0-9]{8})?)\/(\d{8}-\d{6})\/(files|file|restore-files)$/.exec(path);
  // a snapshot of another machine's app is looked into here; putting single files back there is not built
  if (inside && !(inside[1]!.includes("@") && inside[3] === "restore-files")) {
    // the first look reads the whole archive
    server.timeout(req, 0);
    const at = url.searchParams.get("path") ?? "";
    if (inside[3] === "files" && method === "GET") return json(await snapshotFiles(inside[1]!, inside[2]!, at));
    if (inside[3] === "file" && method === "GET") {
      const file = await snapshotFile(inside[1]!, inside[2]!, at);
      return new Response(file.body, { headers: { "x-content-type-options": "nosniff", "content-type": "application/octet-stream", "content-length": String(file.size), "content-disposition": disposition("attachment", file.name), "cache-control": "no-store" } });
    }
    if (inside[3] === "restore-files" && method === "POST") return json({ job: restoreFromSnapshot(inside[1]!, inside[2]!, (await body(req)).paths, user.name).id }, 202);
  }
  // an app of another machine: its snapshot is taken there and kept here; a container or virtual machine of this server whole
  const take = /^\/api\/backups\/([a-z0-9_-]+@(?:[a-f0-9]{8}|incus))\/take$/.exec(path);
  if (take && method === "POST") return json({ job: (take[1]!.endsWith("@incus") ? backupInstance(take[1]!, user.name) : backupMachineApp(take[1]!, user.name)).id }, 202);
  const b = /^\/api\/backups\/([a-z0-9_-]+(?:@[a-f0-9]{8}|@incus)?)\/(\d{8}-\d{6})(\/restore)?$/.exec(path);
  if (b && b[3] && method === "POST") return json({ job: (b[1]!.endsWith("@incus") ? restoreInstance(b[1]!, b[2]!, user.name) : b[1]!.includes("@") ? restoreMachineApp(b[1]!, b[2]!, user.name) : restoreSnapshot(b[1]!, b[2]!, user.name)).id }, 202);
  if (b && !b[3] && method === "DELETE") {
    deleteSnapshot(b[1]!, b[2]!);
    const [app, on] = b[1]!.split("@");
    record("app.snapshot.remove", { app, user: user.name, ...(on && on !== "incus" ? { machine: machineList().find((m) => m.id === on)?.name ?? on } : {}) });
    return json({ ok: true });
  }

  // ---- Home Assistant: a press on a tile (members too), the rest for administrators ----
  if (path === "/api/widgets" && method === "GET") return json({ x: widgetData() });
  if (path.startsWith("/api/integrations")) {
    const response = await integrationsApi(req, url, user);
    if (response) return response;
  }
  if (path.startsWith("/api/ha")) {
    const response = await homeAssistantApi(req, url, server, user);
    if (response) return response;
  }

  // ---- containers on this server, made with Incus (administrators only) ----
  if (path.startsWith("/api/containers")) {
    const response = await containersApi(req, url, server, user.name);
    if (response) return response;
  }

  // ---- Proxmox servers (administrators only) ----
  if (path.startsWith("/api/proxmox")) {
    const response = await proxmoxApi(req, url, server, user.name);
    if (response) return response;
  }

  // ---- other machines (administrators only) ----
  if (path.startsWith("/api/machines")) {
    const response = await machinesApi(req, url, server, user.name);
    if (response) return response;
  }

  // ---- files (administrators only: members were turned away above) ----
  if (path.startsWith("/api/files")) {
    const response = await files(req, url, server, user.name, user.id);
    if (response) return response;
  }

  // an app moved to another machine, or back here
  if (path === "/api/moveapp/check" && method === "GET") return json(await moveCheck({ from: url.searchParams.get("from") ?? "", name: url.searchParams.get("name") }));
  if (path === "/api/moveapp" && method === "POST") return json({ job: (await moveApp(await body(req), user.name)).id }, 202);

  if (path === "/api/store" && method === "GET") return json(catalogue(language(url)));

  if (path === "/api/stores" && method === "POST") {
    try {
      // the repository is read before it is kept: that takes a while
      server.timeout(req, 0);
      return json(await addStore((await body(req)).url, user.name), 201);
    } catch (e) {
      if (e instanceof StoreError) return fail(e.code === "store.exists" ? 409 : 400, e.code, e.detail);
      throw e;
    }
  }
  const storeGone = /^\/api\/stores\/([a-z0-9-]+)$/.exec(path);
  if (storeGone && method === "DELETE") {
    try {
      removeStore(storeGone[1]!, user.name);
      return json({ ok: true });
    } catch (e) {
      if (e instanceof StoreError) return fail(404, e.code);
      throw e;
    }
  }
  let m = /^\/api\/store\/([a-z0-9-]+)\/sync$/.exec(path);
  if (m && method === "POST") return json(await syncStore(m[1]!));

  m = /^\/api\/store\/([a-z0-9-]+)\/apps\/([a-z0-9_-]+)$/.exec(path);
  if (m && method === "GET") {
    const on = url.searchParams.get("machine");
    // the form for another machine: its data folder and its ports
    if (on && user.role === "admin") return json(await storeAppFor(on, m[1]!, m[2]!, language(url)));
    return json(await storeAppDetail(m[1]!, m[2]!, language(url)));
  }

  // a `docker run` command read into the form of a custom app; nothing is installed here
  if (path === "/api/folder-fit" && method === "POST") return json(await folderFit(await body(req)));
  if (path === "/api/dockerrun" && method === "POST") {
    const run = parseDockerRun((await body(req)).command);
    return typeof run === "string" ? fail(400, run) : json(run);
  }

  if (path === "/api/apps") {
    if (method === "GET") return json((await listApps(language(url))).filter((app) => mayOpen(user, app.name)));
    if (method === "POST") {
      const data = await body(req);
      const job =
        typeof data.store === "string"
          ? await installFromStore(data.store, String(data.name ?? ""), data.form, user.name)
          : isPlainObject(data.settings)
            ? (keepOwnersChoice(String(data.name ?? ""), (data.settings as Record<string, unknown>).owners), await installFromSettings(data.name, data.settings, user.name, language(url)))
            : await installCustom(data.name, data.compose, user.name);
      return json({ job: job.id, app: job.app }, 202);
    }
  }

  if (path === "/api/import" && method === "GET") return json({ casaos: casaosState(), ...(await importList()) });
  if (path === "/api/import/casaos" && method === "POST") return json(await moveInCasaos((await body(req)).stop === true, user.name));
  m = /^\/api\/import\/projects\/([a-z0-9][a-z0-9_-]*)$/.exec(path);
  if (m && method === "GET") {
    const { env: _, ...draft } = await projectDraft(m[1]!);
    return json(draft);
  }
  if (m && method === "POST") {
    await adoptProject(m[1]!, user.name);
    return json({ app: m[1] }, 201);
  }
  m = /^\/api\/import\/containers\/([0-9a-f]{12,64})$/.exec(path);
  if (m && method === "GET") return json(await containerDraft(m[1]!));
  if (m && method === "POST") {
    const data = await body(req);
    const job = await rebuildContainer(m[1]!, data.name, data.compose, user.name);
    return json({ job: job.id, app: job.app }, 202);
  }

  m = /^\/api\/jobs\/([0-9a-f-]{36})$/.exec(path);
  if (m && method === "GET") {
    const job = getJob(m[1]!);
    return job ? json(job) : fail(404, "job.notFound");
  }
  m = /^\/api\/jobs\/([0-9a-f-]{36})\/stop$/.exec(path);
  if (m && method === "POST") {
    if (!getJob(m[1]!)) return fail(404, "job.notFound");
    return stopJob(m[1]!, user.name) ? json(getJob(m[1]!)) : fail(409, "job.notStoppable");
  }

  m = /^\/api\/apps\/([^/]+)(?:\/([a-z]+))?$/.exec(path);
  if (m) {
    const name = m[1]!;
    const sub = m[2];
    if (!APP_NAME_RE.test(name)) return fail(400, "app.badName");
    // an app the user may not open does not exist for them
    if (!mayOpen(user, name)) return fail(404, "app.notFound");
    if (sub === "access" && method === "PUT") {
      const data = await body(req);
      const ids = new Set(listUsers().map((u) => u.id));
      const allowed = data.allowed === "all" ? "all" : Array.isArray(data.allowed) ? [...new Set(data.allowed.filter((id): id is string => typeof id === "string" && ids.has(id)))] : null;
      if (allowed === null) return fail(400, "gate.badAccess");
      const ports = Array.isArray(data.ports) ? data.ports.filter((p): p is number => Number.isInteger(p)) : undefined;
      const job = setAccess(name, { allowed, protect: data.protect === true, ports }, user.name);
      return json({ job: job?.id ?? null }, job ? 202 : 200);
    }
    if (!sub && method === "GET") {
      const detail = await appDetail(name, language(url));
      return json(user.role === "admin" ? detail : { ...detail, tips: "", login: null });
    }
    if (sub === "login" && method === "POST") {
      // the password of an app just started is waited for in its log, up to 20 s: past the default idle limit
      server.timeout(req, 60);
      return json(await revealLogin(name, user.name, url.searchParams.has("wait")));
    }
    if (!sub && method === "DELETE") return json({ job: removeApp(name, url.searchParams.get("data") === "1", user.name).id }, 202);
    if (sub === "stats" && method === "GET") return json(await appStats(name));
    if (sub === "backups" && method === "GET") return json(listSnapshots(name));
    if (sub === "backup" && method === "POST") return json({ job: backupApp(name, user.name).id }, 202);
    if (sub === "storeupdate" && method === "GET") {
      const plan = planStoreUpdate(name);
      if (!plan) return fail(404, "app.noUpdate");
      const words = updateWords(plan.current, plan.merged, plan.filesChanged);
      return json({ store: plan.store, recorded: plan.recorded, exact: plan.exact, changes: plan.changes, words, staying: stayingVersion(plan.merged, words), compose: dumpCompose(plan.merged), notes: updateNotes(name, plan, language(url)), why: updateChanges(name, plan, language(url)) });
    }
    if (sub === "storeupdate" && method === "POST") return json({ job: applyStoreUpdate(name, user.name).id }, 202);
    if (sub === "icon" && method === "GET") {
      const icon = appIcon(name);
      if (!icon) return fail(404, "request.notFound");
      // an SVG can carry a script: it is shown as a picture, and opened by itself it may do nothing
      return new Response(Bun.file(icon.path), { headers: { ...SECURITY_HEADERS, "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox", "content-type": ICON_MIME[icon.type], "cache-control": "private, max-age=31536000, immutable" } });
    }
    if (sub === "icon" && method === "PUT") {
      if (!(Number(req.headers.get("content-length")) <= MAX_ICON)) return fail(413, "icon.tooLarge", { max: MAX_ICON / 1024 / 1024 });
      setAppIcon(name, new Uint8Array(await req.arrayBuffer()));
      return json({ icon: appSettings(name, language(url)).ownIcon });
    }
    if (sub === "icon" && method === "DELETE") {
      removeAppIcon(name);
      return json({ icon: "" });
    }
    if (sub === "settings" && method === "GET") return json({ ...appSettings(name, language(url)), memoryTotal: Math.round(systemStatus().memory.total / 1024 ** 2) });
    if (sub === "settings" && method === "PUT") {
      const data = await body(req);
      // what to do with folders the app cannot write to is known before the job reaches `up`
      keepOwnersChoice(name, data.owners);
      const job = applySettings(name, data, user.name, language(url));
      return json({ job: job.id }, 202);
    }
    if (sub === "compose" && method === "GET") return json({ compose: composeText(name) });
    if (sub === "compose" && method === "PUT") return json({ job: applyCompose(name, (await body(req)).compose, user.name).id }, 202);
    if (sub === "logs" && method === "GET") {
      server.timeout(req, 0);
      return new Response(appLogs(name, req.signal), {
        headers: { ...SECURITY_HEADERS, "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
      });
    }
    if (sub === "build" && method === "GET") return json(appBuilds(name));
    if (sub === "build" && method === "POST") return json({ job: rebuildImage(name, await body(req), user.name).id }, 202);
    if (sub && method === "POST") return json({ job: appAction(name, sub, user.name).id }, 202);
  }

  return fail(404, "request.notFound");
}

const MAX_API_BODY = 2 * 1024 * 1024;

/** The address the caller reached the server at, as the OAuth documents must name it */
/** The tools there are now: those of the base and of the modules that are on */
const toolsNow = () => TOOLS.filter((tool) => {
  const part = moduleOfTool(tool.name);
  return !part || moduleOn(part);
});

const reachedAt = (req: Request): string => `${requestProto(req)}://${req.headers.get("host") ?? new URL(req.url).host}`;

/** These are read by programs in other people's pages too; nothing here goes by a cookie */
const OPEN = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization, mcp-protocol-version", "access-control-allow-methods": "GET, POST, OPTIONS", "cache-control": "no-store" };
const open = (data: unknown, status = 200): Response => new Response(JSON.stringify(data), { status, headers: { ...OPEN, "content-type": "application/json" } });

/** A form or JSON, as the token endpoint is sent either */
async function fields(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text().catch(() => "");
  if ((req.headers.get("content-type") ?? "").startsWith("application/json")) {
    try {
      const data: unknown = JSON.parse(text);
      return isPlainObject(data) ? data : {};
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

/**
 * The OAuth side of the MCP server (`oauth.ts`): what a connector reads and calls by itself. The one
 * step with a person in it — `/oauth/authorize` — only notes the question and hands over to the web
 * UI, where a signed-in administrator answers it. null — not one of these addresses.
 */
async function oauth(req: Request, url: URL): Promise<Response | null> {
  const path = url.pathname;
  const known = path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp" || path === "/.well-known/oauth-authorization-server" || path.startsWith("/oauth/");
  if (!known) return null;
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: OPEN });
  if (Number(req.headers.get("content-length") ?? 0) > 64 * 1024) return new Response(null, { status: 413 });
  const base = reachedAt(req);
  if (req.method === "GET" && path.startsWith("/.well-known/oauth-protected-resource")) return open(resourceMetadata(base));
  if (req.method === "GET" && path === "/.well-known/oauth-authorization-server") return open(serverMetadata(base));
  if (req.method === "POST" && path === "/oauth/register") {
    const answer = oauthRegister(await req.json().catch(() => null));
    return open(answer, "error" in answer ? 400 : 201);
  }
  if (req.method === "GET" && path === "/oauth/authorize") {
    const read = readAuthorize(url.searchParams, findClient(url.searchParams.get("client_id")));
    if ("refuse" in read) return new Response(read.refuse, { status: 400, headers: { ...SECURITY_HEADERS, "content-type": "text/plain; charset=utf-8" } });
    return new Response(null, { status: 302, headers: { location: "back" in read ? read.back : `/#/connect/${holdQuestion(read.ask)}`, "cache-control": "no-store" } });
  }
  if (req.method === "POST" && path === "/oauth/token") {
    const data = await fields(req);
    let tokens;
    if (data.grant_type === "authorization_code") {
      const spent = spendCode({ code: data.code, client: data.client_id, redirect: data.redirect_uri, verifier: data.code_verifier });
      tokens = spent ? grantKey(spent.client, spent.grant) : null;
    } else if (data.grant_type === "refresh_token") tokens = renewTokens(data.refresh_token, data.client_id);
    else return open({ error: "unsupported_grant_type" }, 400);
    return tokens ? open(tokens) : open({ error: "invalid_grant", error_description: "The code or token is wrong, was used already, or its time has passed." }, 400);
  }
  return new Response(null, { status: 404, headers: OPEN });
}

/** Where the destroying calls of agents wait for an administrator's word */
const desk = new Desk({ asked: (ask) => void sendAsk(ask), changed: () => bus.publish("approvals") });

/**
 * The MCP server, for agents. It is not part of `/api/`: nothing here goes by a session cookie, so a
 * page in somebody's browser has no way in — only the holder of an access key, sent as a Bearer token.
 */
async function mcp(req: Request, server: Server<unknown>): Promise<Response> {
  const key = keyOf(req, clientIp(req, server));
  // a connector that can sign in learns from the header where to; one whose token ran out, that it is time for the next
  if (!key) {
    const sent = req.headers.has("authorization");
    return new Response(JSON.stringify({ error: "An access key is required: Authorization: Bearer <key>. Keys are made in Hata, Settings → Agents." }), { status: 401, headers: { "content-type": "application/json", "www-authenticate": `Bearer ${sent ? 'error="invalid_token", ' : ""}resource_metadata="${reachedAt(req)}/.well-known/oauth-protected-resource"`, "cache-control": "no-store" } });
  }
  if (Number(req.headers.get("content-length") ?? 0) > MAX_API_BODY) return new Response(null, { status: 413 });
  // a tool waits for an operation for half a minute; the default idle timeout would cut the answer
  server.timeout(req, 120);
  return mcpResponse(req, toolsNow(), { name: key.name, level: key.level, user: agentUser(key), confirm: key.confirm, origin: `${requestProto(req)}://${req.headers.get("host") ?? new URL(req.url).host}` }, { version: VERSION, instructions: mcpInstructions, approve: (tool, args, caller) => desk.ask(caller.name, tool, args) });
}

/**
 * What a page of Hata's and the holder of an access key alike may ask of the screen: a web page shown,
 * something played, a button of the remote, the screen given back. null — not one of these.
 */
async function tvAct(path: string, read: () => Promise<Record<string, unknown>>, by: string): Promise<object | null> {
  if (path === "/api/tv/open") {
    const data = await read();
    await openPage(data.url, data.for, by);
  } else if (path === "/api/tv/back") await leaveBrowser(by);
  else if (path === "/api/tv/play") {
    const data = await read();
    // a film is the player's: a page on the screen gives it back first
    if (tvNow().page) await setScreen("kodi", by);
    await playOnTv(data.path ?? data.url, by, data.at, data.subtitle);
  } else if (path === "/api/tv/do") {
    const data = await read();
    await tvRemote(data.action, data.value);
  } else return null;
  return { ok: true, ...tvNow() };
}

/**
 * The screen for programs that are not a person's browser (a home automation showing a camera when
 * the doorbell rings): the same few requests, by an access key instead of a session. Nothing else of
 * `/api/` takes a key.
 */
async function tvByKey(req: Request, url: URL, server: Server<unknown>): Promise<Response> {
  if (!moduleOn("tv")) return fail(404, "modules.off", { module: "tv" });
  const key = moduleOn("assistant") ? keyOf(req, clientIp(req, server)) : null;
  if (!key) return fail(401, "agents.badKey");
  try {
    if (req.method === "GET" && url.pathname === "/api/tv/now") return json(tvNow());
    if (req.method !== "POST") return fail(405, "request.notFound");
    if (!allows(key.level, "operate")) return fail(403, "agents.levelTooLow");
    if (Number(req.headers.get("content-length") ?? 0) > 65536) return new Response(null, { status: 413 });
    const done = await tvAct(url.pathname, async () => {
      const data: unknown = await req.json().catch(() => ({}));
      return isPlainObject(data) ? data : {};
    }, agentUser(key));
    return done ? json(done) : fail(404, "request.notFound");
  } catch (error) {
    if (error instanceof AppError) return fail(error.status, error.code, error.detail);
    throw error;
  }
}

/** A file name for the Content-Disposition header, whatever letters it has */
function disposition(kind: "inline" | "attachment", name: string): string {
  return `${kind}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`;
}

/**
 * A file of the user's, sent to the browser. It is somebody's upload, not a page of ours: the type is
 * never guessed from the content, and nothing in it may run — a file opened in a tab is sandboxed.
 */
function sendFile(req: Request, path: string | null, download: boolean): Response {
  const file = readable(path);
  return sendBytes(req, file, download, (start, end) => Bun.file(file.file).slice(start, end + 1));
}

/** A file to the browser, with ranges for players: `bytes` gives the part from `start` to `end`, inclusive */
function sendBytes(req: Request, file: { name: string; size: number; modified: number; inline: string }, download: boolean, bytes: (start: number, end: number) => BodyInit): Response {
  const inline = !download && file.inline !== "";
  const etag = `"${file.size.toString(36)}-${file.modified.toString(36)}"`;
  const headers: Record<string, string> = {
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    // the PDF viewer of the browser does not start in a sandbox
    "content-security-policy": file.inline === "application/pdf" ? "default-src 'none'; style-src 'unsafe-inline'; object-src 'self'" : "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src 'self'",
    "content-type": inline ? file.inline : "application/octet-stream",
    "content-disposition": disposition(inline ? "inline" : "attachment", file.name),
    "cache-control": "private, no-cache",
    "accept-ranges": "bytes",
    etag,
  };
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  // players ask for a video piece by piece
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (range && (range[1] || range[2]) && file.size > 0) {
    const start = range[1] ? Number(range[1]) : Math.max(0, file.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), file.size - 1) : file.size - 1;
    if (start > end || start >= file.size) return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${file.size}` } });
    return new Response(bytes(start, end), { status: 206, headers: { ...headers, "content-range": `bytes ${start}-${end}/${file.size}`, "content-length": String(end - start + 1) } });
  }
  return new Response(file.size ? bytes(0, file.size - 1) : "", { headers: { ...headers, "content-length": String(file.size) } });
}

/** Where the address of a link starts: the HTTPS domain when there is one; null — the page's own address (the home network only) */
function linkBase(): string | null {
  const domain = siteDomain();
  return domain ? `https://${domain}` : null;
}

const LINK_ROUTE = /^\/s\/([A-Za-z0-9_-]{22})(?:\/(info|unlock|list|raw|zip|upload))?\/?$/;

/**
 * What a link opens for somebody without an account. The page is the same for every link and asks
 * `info`; a password typed rightly gives this browser a cookie for the link's own path. Everything
 * else answers only while the link works and is open in this browser.
 */
async function linkRoutes(req: Request, url: URL, server: Server<unknown>): Promise<Response> {
  const match = LINK_ROUTE.exec(url.pathname);
  if (!match) return fail(404, "links.gone");
  const [, token, what] = match as unknown as [string, string, string | undefined];
  const method = req.method;
  const q = url.searchParams;
  if (!what) {
    if (method !== "GET" && method !== "HEAD") return fail(405, "request.notFound");
    // never told to anybody else: the address is the key
    const page = serveStatic(req, "/link.html")!;
    page.headers.set("cache-control", "no-store");
    return page;
  }
  const link = linkOf(token);
  if (!link) return fail(404, "links.gone");
  const cookie = new RegExp(`(?:^|;\\s*)${grantCookie(link)}=([A-Za-z0-9_-]{32})(?:;|$)`).exec(req.headers.get("cookie") ?? "")?.[1];
  const open = unlocked(link, cookie);
  if (what === "info" && method === "GET") {
    if (open) linkOpened(link);
    return json(aboutLink(link, open));
  }
  if (what === "unlock" && method === "POST") {
    const grant = await unlockLink(link, (await body(req)).password);
    const secure = requestProto(req) === "https" ? "; Secure" : "";
    return json(aboutLink(link, true), 200, { "set-cookie": `${grantCookie(link)}=${grant}; HttpOnly; Path=/s/${token}; SameSite=Strict; Max-Age=${GRANT_MS / 1000}${secure}` });
  }
  if (!open) return fail(403, "links.locked");
  if (link.kind === "get") {
    if (what === "list" && method === "GET" && link.dir) return json(entriesOf(link, q.get("path")));
    if (what === "raw" && method === "GET") return sendFile(req, insideLink(link, q.get("path")), q.get("download") === "1");
    if (what === "zip" && method === "GET") {
      const plan = await archivePlan([insideLink(link, q.get("path"))]);
      server.timeout(req, 0);
      return new Response(zipStream(plan.sources), { headers: { "x-content-type-options": "nosniff", "content-type": "application/zip", "content-disposition": disposition("attachment", plan.name), "cache-control": "no-store" } });
    }
  }
  if (link.kind === "drop" && what === "upload") {
    const id = q.get("id") ?? "";
    if (method === "DELETE") {
      abortUpload(link.path, "", id);
      return json({ ok: true });
    }
    if (method === "PUT") {
      const length = Number(req.headers.get("content-length") ?? NaN);
      const offset = Number(q.get("offset") ?? 0);
      if (!Number.isSafeInteger(length) || length < 0) return fail(411, "links.noLength");
      mayTake(link, q.get("name"), offset + length);
      server.timeout(req, 0);
      const got = await upload({ dir: link.path, name: q.get("name"), sub: "", id, offset, last: q.get("last") === "1", overwrite: false, rename: true }, req.body);
      if (got.path) took(link, got.path, got.received);
      return json({ received: got.received, name: got.path ? got.path.split("/").pop() : null });
    }
  }
  return fail(404, "request.notFound");
}

/** The paths of a file action as the activity log keeps them: the full path of one, or the first names and a count */
function filesNamed(paths: unknown): string {
  const list = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === "string") : [];
  if (list.length === 1) return list[0]!.slice(0, 300);
  const names = list.slice(0, 3).map((p) => p.split("/").pop()).join(", ");
  return (list.length > 3 ? `${names} +${list.length - 3}` : names).slice(0, 300);
}

async function files(req: Request, url: URL, server: Server<unknown>, by: string, userId: string, follows = true): Promise<Response | null> {
  const path = url.pathname;
  const method = req.method;
  const q = url.searchParams;
  if (path === "/api/files" && method === "GET") return json({ ...(await listFiles(q.get("path") ?? "")), favorites: favoritesOf(userId) });
  if (path === "/api/files/favorite" && method === "POST") {
    const data = await body(req);
    return json({ favorites: setFavorite(userId, data.path, data.on === true) });
  }
  if (path === "/api/files/raw" && method === "GET") return sendFile(req, q.get("path"), q.get("download") === "1");
  if (path === "/api/files/summary" && method === "POST") return json(await filesSummary((await body(req)).paths));
  if (path === "/api/files/size" && method === "POST") return json(await sizeOf((await body(req)).path));
  if (path === "/api/files/access" && method === "GET") return json(fileAccessOf(q.get("path")));
  if (path === "/api/files/access" && method === "POST") {
    server.timeout(req, 0);
    return json(await setFileAccess(await body(req), by));
  }
  if (path === "/api/files/zip" && method === "GET") {
    const plan = await archivePlan(q.getAll("path"));
    server.timeout(req, 0);
    return new Response(zipStream(plan.sources), { headers: { "x-content-type-options": "nosniff", "content-type": "application/zip", "content-disposition": disposition("attachment", plan.name), "cache-control": "no-store" } });
  }
  if (path === "/api/files/text" && method === "GET") return json(await readText(q.get("path")));
  if (path === "/api/files/text" && method === "PUT") {
    const data = await body(req);
    return json(await writeText(data.path, data.content, data.modified));
  }
  if (path === "/api/files/folder" && method === "POST") {
    const data = await body(req);
    return json({ path: makeFolder(data.path, data.name) }, 201);
  }
  if (path === "/api/files/file" && method === "POST") {
    const data = await body(req);
    return json({ path: makeFile(data.path, data.name) }, 201);
  }
  if (path === "/api/files/find" && method === "GET") {
    // no folder: the data folder, as the search of the header asks
    const under = q.get("path") || settings.dataRoot;
    return json({ ...(await findFiles(under, q.get("q"))), under });
  }
  if (path === "/api/files/extract" && method === "POST") return json({ job: extractArchive((await body(req)).path, by).id }, 202);
  if (path === "/api/files/pin" && method === "POST") {
    const data = await body(req);
    pinFolder(data.path, data.pinned === true);
    return json({ pinned: pinnedFolders().map((folder) => folder.path) });
  }
  if (path === "/api/files/rename" && method === "POST") {
    const data = await body(req);
    const renamed = renameFile(data.path, data.name);
    record("files.rename", { user: by, detail: `${data.path} → ${renamed.split("/").pop()}` });
    return json({ path: renamed });
  }
  // what a plugged-in disk holds, copied onto the server as a job
  if (path === "/api/files/copy-in" && method === "POST") {
    const data = await body(req);
    return json({ job: copyIn(data.paths, data.to, by).id }, 202);
  }
  if ((path === "/api/files/move" || path === "/api/files/copy") && method === "POST") {
    const data = await body(req);
    const job = transfer(data.paths, data.to, path.endsWith("copy"), by);
    if (!job) return json({ ok: true });
    // an administrator's page follows the job; a member's has no jobs, so its request waits as before
    if (follows) return json({ job: job.id }, 202);
    server.timeout(req, 0);
    await jobFinished(job);
    if (job.status !== "done") throw new AppError("files.failed", 500, { code: job.error ?? "" });
    return json({ ok: true });
  }
  // between Hata and a machine, or two machines: a job
  if (path === "/api/files/transfer" && method === "POST") return json({ job: (await crossTransfer(await body(req), by)).id }, 202);
  if (path === "/api/files/delete" && method === "POST") {
    server.timeout(req, 0);
    const data = await body(req);
    await removeFiles(data.paths, data.forever === true, by);
    record(data.forever === true ? "files.deleteForever" : "files.delete", { user: by, detail: filesNamed(data.paths) });
    return json({ ok: true });
  }
  if (path === "/api/files/trash" && method === "GET") return json(trash());
  if (path === "/api/files/trash/restore" && method === "POST") {
    const restored = restoreFiles((await body(req)).ids);
    if (restored.length) record("files.restore", { user: by, detail: filesNamed(restored.map((r) => r.path)) });
    return json({ restored });
  }
  if (path === "/api/files/trash/days" && method === "PUT") {
    const removed = await setTrashDays((await body(req)).days);
    record("files.trashDays", { user: by, detail: String(settings.trash.days) });
    return json({ removed, ...trash() });
  }
  if (path === "/api/files/trash/delete" && method === "POST") {
    server.timeout(req, 0);
    const removed = await emptyTrash((await body(req)).ids);
    if (removed) record("files.purge", { user: by, detail: String(removed) });
    return json({ removed });
  }
  const user = findUser(userId)!;
  if (path === "/api/files/links" && method === "GET") return json({ links: listLinks(user, q.get("path") ?? undefined), base: linkBase() });
  if (path === "/api/files/links" && method === "POST") return json({ link: await makeLink(user, await body(req)), base: linkBase() }, 201);
  const oneLink = /^\/api\/files\/links\/([a-f0-9]{8})$/.exec(path);
  if (oneLink && method === "PATCH") return json({ link: await changeLink(user, oneLink[1]!, await body(req)) });
  if (oneLink && method === "DELETE") {
    removeLink(user, oneLink[1]!);
    return json({ ok: true });
  }
  if (path === "/api/files/upload" && method === "PUT") {
    server.timeout(req, 0);
    const part = { dir: q.get("dir"), name: q.get("name"), sub: q.get("sub") ?? "", id: q.get("id") ?? "", offset: Number(q.get("offset") ?? 0), last: q.get("last") === "1", overwrite: q.get("overwrite") === "1" };
    return json(await upload(part, req.body));
  }
  if (path === "/api/files/upload" && method === "DELETE") {
    abortUpload(q.get("dir"), q.get("sub") ?? "", q.get("id") ?? "");
    return json({ ok: true });
  }
  return null;
}

/** Files for one who is not an administrator: every path is checked against the shared folders first */
async function memberFiles(req: Request, url: URL, server: Server<unknown>, user: User): Promise<Response> {
  const path = url.pathname;
  const method = req.method;
  const q = url.searchParams;
  const rights = rightsOf(user);
  const read = (p: unknown) => rights.need(p, "read");
  const write = (p: unknown) => rights.need(p, "write");
  // the body is read here for the checks, and again by the route itself
  const data = method === "POST" || (method === "PUT" && path === "/api/files/text") ? await body(req.clone()) : {};
  const paths = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);
  const favorites = () => favoritesOf(user.id).filter((one) => rights.may(one.path, "read"));
  if (path === "/api/files/shares" && method === "GET") return json({ shares: rights.shares, machines: sharedOnMachines(user), favorites: favorites() });
  if (path === "/api/files" && method === "GET") {
    const at = q.get("path") ?? "";
    read(at);
    const listing = await listFiles(at);
    // the server's places are not theirs to see
    return json({ ...listing, readOnly: listing.readOnly || !rights.may(listing.path, "write"), home: "", pinned: [], places: [], disks: [], shared: [], shares: rights.shares, favorites: favorites() });
  }
  if (path === "/api/files/trash" && method === "GET") {
    const items = trash().items.filter((item) => rights.may(item.from, "write", true));
    return json({ items, size: items.reduce((sum, item) => sum + item.size, 0), keepDays: trash().keepDays });
  }
  const checked = ((): boolean => {
    if (path === "/api/files/favorite" && method === "POST") return !!read(data.path);
    // a link is made with the rights of its maker and changed only by them: `sharelinks.ts` says what they may
    if (path === "/api/files/links" || path.startsWith("/api/files/links/")) return true;
    if (path === "/api/files/raw" && method === "GET") return !!read(q.get("path"));
    if (path === "/api/files/text" && method === "GET") return !!read(q.get("path"));
    if (path === "/api/files/text" && method === "PUT") return !!write(data.path);
    if (path === "/api/files/summary" && method === "POST") return paths(data.paths).every((p) => rights.need(p, "read", { entry: true }));
    if (path === "/api/files/size" && method === "POST") return !!rights.need(data.path, "read", { entry: true });
    if (path === "/api/files/zip" && method === "GET") return q.getAll("path").every(read);
    if (path === "/api/files/find" && method === "GET") return !!read(q.get("path"));
    if ((path === "/api/files/folder" || path === "/api/files/file") && method === "POST") return !!write(data.path);
    if (path === "/api/files/rename" && method === "POST") return !!rights.need(data.path, "write", { entry: true, inner: true });
    if ((path === "/api/files/move" || path === "/api/files/copy") && method === "POST") {
      const copy = path.endsWith("copy");
      return paths(data.paths).every((p) => rights.need(p, copy ? "read" : "write", { entry: true, inner: !copy })) && !!write(data.to);
    }
    if (path === "/api/files/delete" && method === "POST") return paths(data.paths).every((p) => rights.need(p, "write", { entry: true, inner: true }));
    if (path === "/api/files/trash/restore" && method === "POST") {
      const ids = Array.isArray(data.ids) ? data.ids : [];
      return ids.every((id) => {
        const item = typeof id === "string" ? findInTrash(id) : null;
        if (!item || !rights.may(item.from, "write", true)) throw new AppError("files.notShared", 403);
        return true;
      });
    }
    if (path === "/api/files/upload" && (method === "PUT" || method === "DELETE")) {
      const sub = (q.get("sub") ?? "").split("/").filter(Boolean);
      // where the part lands, folders of the upload included — one of them may be a link already there
      return !!write(join(locate(q.get("dir")), ...sub.map(validName)));
    }
    return false;
  })();
  if (!checked) return fail(403, "auth.forbidden");
  return (await files(req, url, server, user.name, user.id, false)) ?? fail(404, "request.notFound");
}

/** A machine's files for one who is not an administrator: its folders shared with them, with the rights given */
async function memberMachineFiles(req: Request, url: URL, server: Server<unknown>, user: User, id: string, sub: string): Promise<Response> {
  const method = req.method;
  const q = url.searchParams;
  const rights = await machineRights(user, id);
  const data = method === "POST" || (method === "PUT" && sub === "/text") ? await body(req.clone()) : {};
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);
  const read = (p: unknown) => rights.need(list(p), "read");
  const write = (p: unknown) => rights.need(list(p), "write");
  if (sub === "" && method === "GET") {
    await read(q.get("path"));
    const listing = await machineCall<Record<string, unknown> & { path: string; readOnly: boolean }>(id, "fs.list", { path: q.get("path") ?? "" });
    // the machine's disks and places are not theirs to see
    return json({ ...listing, readOnly: listing.readOnly || !(await rights.may(listing.path, "write")), disks: [], places: [], shares: rights.shares });
  }
  if ((sub === "/raw" || sub === "/text") && method === "GET") await read(q.get("path"));
  else if (sub === "/zip" && method === "GET") await read(q.getAll("path"));
  else if (sub === "/summary" && method === "POST") await rights.need(list(data.paths), "read", { entry: true });
  else if (sub === "/text" && method === "PUT") await write(data.path);
  else if ((sub === "/folder" || sub === "/file") && method === "POST") await write(data.path);
  else if (sub === "/rename" && method === "POST") await rights.need(list(data.path), "write", { entry: true, inner: true });
  else if ((sub === "/move" || sub === "/copy") && method === "POST") {
    await rights.need(list(data.paths), sub === "/copy" ? "read" : "write", { entry: true, inner: sub !== "/copy" });
    await write(data.to);
  } else if (sub === "/delete" && method === "POST") await rights.need(list(data.paths), "write", { entry: true, inner: true });
  else if (sub === "/upload" && (method === "PUT" || method === "DELETE")) {
    const dir = q.get("dir") ?? "";
    // where the part lands, folders of the upload included — one of them may be a link already there
    await write([dir, ...(q.get("sub") ?? "").split("/").filter(Boolean).map(validName)].join("/").replace(/\/+/g, "/"));
  } else return fail(403, "auth.forbidden");
  return machineFiles(req, url, server, id, sub, user.name);
}

// --- Other machines ---------------------------------------------------------------------------------

async function clientRoutes(req: Request, url: URL, server: Server<unknown>): Promise<Response> {
  if (url.pathname === "/client/link") {
    if (req.headers.get("upgrade")?.toLowerCase() === "websocket" && server.upgrade(req, { data: linkData(clientIp(req, server)) })) return undefined as never;
    return fail(400, "request.notFound");
  }
  if (req.method !== "GET") return fail(405, "request.notFound");
  const bin = /^\/client\/bin\/(x64|arm64)$/.exec(url.pathname);
  if (bin) {
    server.timeout(req, 0);
    const { path } = await clientBinary(bin[1]!);
    return new Response(Bun.file(path), { headers: { ...SECURITY_HEADERS, "content-type": "application/octet-stream", "cache-control": "no-store" } });
  }
  const code = /^\/client\/([a-f0-9]{8}\.[A-Za-z0-9_-]{22,64})$/.exec(url.pathname);
  if (code) {
    // the address this machine reached Hata at is the one it will keep using
    server.timeout(req, 0);
    const origin = `${requestProto(req)}://${req.headers.get("host") ?? url.host}`;
    return new Response(await installScript(code[1]!, origin), { headers: { ...SECURITY_HEADERS, "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  return fail(404, "request.notFound");
}

const CONTAINER_ID_RE = /^[a-f0-9]{12,64}$/;
const PROJECT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const CONTAINER_ACTIONS = ["start", "stop", "restart"];

/**
 * The file manager's calls for a machine's files: the same shapes as `/api/files`, answered by the
 * machine's client. No trash there (a delete is for good), no pins, shares, search or unpacking.
 */
async function machineFiles(req: Request, url: URL, server: Server<unknown>, id: string, sub: string, by: string): Promise<Response> {
  const method = req.method;
  const q = url.searchParams;
  const name = machineView(id).name;
  const ask = <T>(op: string, args: unknown) => machineCall<T>(id, op, args);
  const said = (code: string, detail: string) => record(code, { user: by, detail: `${name}:${detail}`.slice(0, 300) });
  server.timeout(req, 0);
  if (sub === "" && method === "GET") return json(await ask("fs.list", { path: q.get("path") ?? "" }));
  if (sub === "/raw" && method === "GET") {
    const path = q.get("path");
    const file = await ask<{ name: string; size: number; modified: number; inline: string }>("fs.info", { path });
    return sendBytes(req, file, q.get("download") === "1", (start, end) => {
      const channel = machineOpen(id, "fs.read", { path, start, end });
      req.signal.addEventListener("abort", () => channel.cancel(), { once: true });
      return channel.readable();
    });
  }
  if (sub === "/zip" && method === "GET") {
    const paths = q.getAll("path");
    const channel = machineOpen(id, "fs.zip", { paths });
    req.signal.addEventListener("abort", () => channel.cancel(), { once: true });
    const stem = paths.length === 1 ? paths[0]!.split("/").pop() : paths[0]?.split("/").slice(-2, -1)[0];
    return new Response(channel.readable(), { headers: { "x-content-type-options": "nosniff", "content-type": "application/zip", "content-disposition": disposition("attachment", `${stem || "files"}.zip`), "cache-control": "no-store" } });
  }
  if (sub === "/summary" && method === "POST") return json(await ask("fs.summary", { paths: (await body(req)).paths }));
  if (sub === "/text" && method === "GET") return json(await ask("fs.text", { path: q.get("path") }));
  if (sub === "/text" && method === "PUT") {
    const data = await body(req);
    return json(await ask("fs.textPut", { path: data.path, content: data.content, modified: data.modified }));
  }
  if ((sub === "/folder" || sub === "/file") && method === "POST") {
    const data = await body(req);
    return json(await ask(sub === "/folder" ? "fs.folder" : "fs.file", { path: data.path, name: data.name }), 201);
  }
  if (sub === "/rename" && method === "POST") {
    const data = await body(req);
    const renamed = await ask<{ path: string }>("fs.rename", { path: data.path, name: data.name });
    said("files.rename", `${data.path} → ${renamed.path.split("/").pop()}`);
    return json(renamed);
  }
  if ((sub === "/move" || sub === "/copy") && method === "POST") {
    const data = await body(req);
    await ask("fs.transfer", { paths: data.paths, to: data.to, copy: sub === "/copy" });
    said(sub === "/copy" ? "files.copy" : "files.move", `${filesNamed(data.paths)} → ${data.to}`);
    return json({ ok: true });
  }
  if (sub === "/delete" && method === "POST") {
    const data = await body(req);
    await ask("fs.delete", { paths: data.paths });
    said("files.deleteForever", filesNamed(data.paths));
    return json({ ok: true });
  }
  if (sub === "/upload" && method === "PUT") {
    const channel = machineOpen(id, "fs.upload", { dir: q.get("dir"), name: q.get("name"), sub: q.get("sub") ?? "", id: q.get("id") ?? "", offset: Number(q.get("offset") ?? 0), last: q.get("last") === "1", overwrite: q.get("overwrite") === "1" });
    try {
      if (req.body) for await (const chunk of req.body) await channel.send(chunk);
      channel.end();
    } catch {
      channel.cancel();
    }
    return json(await (channel.result as Promise<unknown>).catch((e) => {
      throw e instanceof MuxError ? new AppError(e.code, 400, e.detail) : e;
    }));
  }
  if (sub === "/upload" && method === "DELETE") {
    await ask("fs.uploadAbort", { dir: q.get("dir"), sub: q.get("sub") ?? "", id: q.get("id") ?? "" });
    return json({ ok: true });
  }
  return fail(404, "request.notFound");
}

/** The servers a widget on Home may stand on: an administrator's, as their pages are */
const widgetServers = () => connections().map((s) => s.id);

async function integrationsApi(req: Request, url: URL, user: User): Promise<Response | null> {
  const path = url.pathname;
  const method = req.method;
  const by = user.name;
  const lang = language(url);
  const passed = (headers: Record<string, string>) => ({ ...headers, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  if (path === "/api/integrations" && method === "GET") return json({ connections: connections(), kinds: integrationKinds(lang) });
  if (path === "/api/integrations" && method === "POST") return json(await connectService(await body(req), by), 201);
  if (path === "/api/integrations/found" && method === "GET") return json({ found: await integrationsFound(lang) });
  const kind = /^\/api\/integrations\/kinds\/([a-z0-9-]{1,40})(\/update)?$/.exec(path);
  if (kind && !kind[2] && method === "GET") return json(kindView(kind[1]!));
  if (kind && kind[2] && method === "POST") return json(takeNewerSpec(kind[1]!, by));
  const m = /^\/api\/integrations\/([a-f0-9]{8})(\/.*)?$/.exec(path);
  if (!m) return null;
  const id = m[1]!;
  const rest = m[2] ?? "";
  if (rest === "" && method === "GET") return json(connectionView(id));
  if (rest === "" && method === "PATCH") return json(await changeConnection(id, await body(req), by));
  if (rest === "" && method === "DELETE") {
    disconnectService(id, by);
    settings.dashboard = dropServer(settings.dashboard, id);
    saveSettings();
    return json({ ok: true });
  }
  const rows = /^\/rows\/([A-Za-z0-9_]{1,32})$/.exec(rest);
  if (rows && method === "GET") return json(await rowsNow(id, rows[1]!, Object.fromEntries(url.searchParams)));
  const pic = /^\/(pictures|live)\/([A-Za-z0-9_]{1,32})\/([^/]{1,256})$/.exec(rest);
  if (pic && method === "GET" && pic[1] === "pictures") {
    const got = await pictureOf(id, pic[2]!, decodeURIComponent(pic[3]!), Number(url.searchParams.get("h")));
    return new Response(got.bytes as BufferSource, { headers: passed({ "content-type": got.type }) });
  }
  if (pic && method === "GET") {
    const stream = await streamOf(id, pic[2]!, decodeURIComponent(pic[3]!), Number(url.searchParams.get("h")), Number(url.searchParams.get("fps")), req.signal);
    return new Response(stream.body, { headers: passed({ "content-type": stream.type }) });
  }
  const rtc = /^\/webrtc\/([A-Za-z0-9_]{1,32})\/([^/]{1,256})$/.exec(rest);
  if (rtc && method === "POST") return json(await webrtcAnswer(id, rtc[1]!, decodeURIComponent(rtc[2]!), (await body(req)).sdp));
  const action = /^\/actions\/([A-Za-z0-9_]{1,32})$/.exec(rest);
  if (action && method === "POST") return json(await act(id, action[1]!, await body(req), by));
  return null;
}

async function homeAssistantApi(req: Request, url: URL, server: Server<unknown>, user: User): Promise<Response | null> {
  const path = url.pathname;
  const method = req.method;
  const by = user.name;
  const m = /^\/api\/ha\/([a-f0-9]{8})(\/.*)?$/.exec(path);
  if (m && m[2] === "/act" && method === "POST") {
    const data = await body(req);
    // a member presses only what an administrator put on the home page, of a server they see
    if (user.role !== "admin" || mustSetUpTwoFactor(user)) {
      const seen = haVisibleTo(asSeen(user)).some((s) => s.id === m[1]);
      if (!seen || !haTiles(settings.dashboard).includes(`${m[1]}/${String(data.entity)}`)) return fail(403, "auth.forbidden");
    }
    return json(await haAct(m[1]!, data.entity, data.action, data.value));
  }
  if (path === "/api/ha" && method === "GET") return json({ servers: haServers() });
  if (path === "/api/ha" && method === "POST") {
    server.timeout(req, 60);
    return json(await addHa(await body(req), by), 201);
  }
  if (path === "/api/ha/found" && method === "GET") return json({ found: await discoverHa(), address: lanAddress() });
  if (!m) return null;
  const id = m[1]!;
  const rest = m[2] ?? "";
  if (rest === "" && method === "GET") return json(haServer(id));
  if (rest === "" && method === "PATCH") {
    server.timeout(req, 60);
    return json(await changeHa(id, await body(req), by));
  }
  if (rest === "" && method === "DELETE") {
    removeHa(id, by);
    settings.dashboard = dropServer(settings.dashboard, id);
    saveSettings();
    return json({ ok: true });
  }
  if (rest === "/entities" && method === "GET") return json({ entities: haEntities(id) });
  if (rest === "/backups" && method === "POST") {
    await haMakeBackup(id, by);
    return json({ ok: true }, 202);
  }
  if (rest === "/proxy" && method === "POST") {
    await haAllowProxy(id, by);
    return json({ ok: true }, 202);
  }
  if (rest === "/rename" && method === "POST") {
    const data = await body(req);
    return json(await haRename(id, data.entity, data.name, data.there, by));
  }
  if (rest === "/updates" && method === "POST") {
    const data = await body(req);
    await haInstallUpdate(id, data.entity, data.backup, by);
    return json({ ok: true }, 202);
  }
  return null;
}

async function containersApi(req: Request, url: URL, server: Server<unknown>, by: string): Promise<Response | null> {
  const path = url.pathname;
  const method = req.method;
  if (path === "/api/containers" && method === "GET") return json(await containersReport());
  if (path === "/api/containers/install" && method === "POST") return json({ job: installIncus(by, (await body(req)).place).id });
  // the places the containers live in
  if (path === "/api/containers/places" && method === "POST") return json({ places: await addContainerPlace((await body(req)).path, by) });
  const place = /^\/api\/containers\/places\/([a-z0-9][a-z0-9-]{0,62})$/.exec(path);
  if (place && method === "PUT") return json({ places: await setStandardPlace(place[1]!, by) });
  if (place && method === "DELETE") return json({ places: await removeContainerPlace(place[1]!, by) });
  if (path === "/api/containers/vms/install" && method === "POST") return json({ job: (await installIncusVms(by)).id });
  if (path === "/api/containers/setup" && method === "POST") {
    server.timeout(req, 60);
    await setUpContainers(by);
    return json(await containersReport());
  }
  if (path === "/api/containers" && method === "POST") return json(await createContainer(await body(req), by), 202);
  // disc images for virtual machines installed from them
  if (path === "/api/containers/discs" && method === "POST") return json(await addContainerDisc(await body(req), by), 202);
  if (path === "/api/containers/discs/upload" && method === "POST") {
    // the file is the body: as long as it takes
    server.timeout(req, 0);
    return json(await receiveContainerDisc({ place: url.searchParams.get("place"), name: url.searchParams.get("name") }, Number(req.headers.get("content-length") ?? NaN), req.body, by));
  }
  const disc = /^\/api\/containers\/discs\/([a-z0-9][a-z0-9-]{0,62})\/([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/.exec(path);
  if (disc && method === "DELETE") {
    await removeContainerDisc(disc[1]!, disc[2]!, by);
    return json({ ok: true });
  }
  const m = /^\/api\/containers\/([a-z][a-z0-9-]{0,62})(\/.*)?$/.exec(path);
  if (!m) return null;
  const name = m[1]!;
  const rest = m[2] ?? "";
  server.timeout(req, 120);
  if (rest === "" && method === "DELETE") {
    // the name typed, as for anything that cannot be undone
    if ((await body(req)).confirm !== name) return fail(400, "containers.confirm");
    await removeContainer(name, by);
    return json({ ok: true });
  }
  if (rest === "" && method === "PATCH") {
    await setContainerLimits(name, await body(req), by);
    return json({ ok: true });
  }
  if (rest === "/state" && method === "POST") {
    await containerAct(name, (await body(req)).action, by);
    return json({ ok: true });
  }
  if (rest === "/screen" && method === "POST") return json(await containerAskScreen(name));
  if (rest === "/eject" && method === "POST") {
    await ejectContainerDisc(name, by);
    return json({ ok: true });
  }
  if (rest === "/screen/on" && method === "POST") {
    await containerScreenOn(name, by);
    return json({ ok: true });
  }
  if (rest === "/network" && method === "POST") return json(await setContainerNetwork(name, (await body(req)).network, by), 202);
  if (rest === "/move" && method === "POST") return json(await moveContainer(name, (await body(req)).place, by), 202);
  if (rest === "/rename" && method === "POST") return json(await renameContainer(name, (await body(req)).name, by), 202);
  if (rest === "/clone" && method === "POST") return json(await cloneContainer(name, await body(req), by), 202);
  if (rest === "/snapshots" && method === "POST") {
    server.timeout(req, 0);
    return json({ name: await takeContainerSnapshot(name, (await body(req)).name, by) });
  }
  const snap = /^\/snapshots\/([^/]+)(\/restore)?$/.exec(rest);
  if (snap && snap[2] && method === "POST") {
    server.timeout(req, 0);
    await restoreContainerSnapshot(name, decodeURIComponent(snap[1]!), by);
    return json({ ok: true });
  }
  if (snap && !snap[2] && method === "DELETE") {
    await removeContainerSnapshot(name, decodeURIComponent(snap[1]!), by);
    return json({ ok: true });
  }
  return null;
}

async function proxmoxApi(req: Request, url: URL, server: Server<unknown>, by: string): Promise<Response | null> {
  const path = url.pathname;
  const method = req.method;
  if (path === "/api/proxmox" && method === "GET") return json({ hosts: pveHosts() });
  if (path === "/api/proxmox" && method === "POST") {
    server.timeout(req, 60);
    const data = await body(req);
    // with a person's password Hata makes its own token there; the password is not kept
    return json(await (data.password !== undefined ? addPveBySignIn(data, by) : addPve(data, by)), 201);
  }
  const m = /^\/api\/proxmox\/([a-f0-9]{8})(\/.*)?$/.exec(path);
  if (!m) return null;
  const id = m[1]!;
  const rest = m[2] ?? "";
  if (rest === "" && method === "GET") return json(pveHost(id));
  if (rest === "" && method === "PATCH") {
    server.timeout(req, 60);
    return json(await changePve(id, await body(req), by));
  }
  if (rest === "" && method === "DELETE") {
    removePve(id, by);
    return json({ ok: true });
  }
  if (rest === "/refresh" && method === "POST") {
    server.timeout(req, 120);
    await refreshPve(id);
    return json(pveHost(id));
  }
  if (rest === "/jobs" && method === "GET") return json({ jobs: await pveBackupJobs(id) });
  if (rest === "/content" && method === "GET") return json(await pveStorageContent(id, url.searchParams.get("node") ?? "", url.searchParams.get("storage") ?? ""));
  if (rest === "/content" && method === "DELETE") return json(await pveRemoveVolume(id, await body(req), by));
  if (rest === "/load" && method === "GET") return json(await pveLoad(id, { node: url.searchParams.get("node"), guest: url.searchParams.get("guest"), timeframe: url.searchParams.get("timeframe") }));
  if (rest === "/templates" && method === "GET") {
    server.timeout(req, 60);
    return json(await pveTemplates(id));
  }
  if (rest === "/templates" && method === "POST") return json(await pveDownloadTemplate(id, await body(req), by), 202);
  if (rest === "/templates" && method === "DELETE") return json(await pveRemoveTemplate(id, await body(req), by));
  if (rest === "/files/upload" && method === "POST") {
    // the file is the body: as long as it takes
    server.timeout(req, 0);
    const q = url.searchParams;
    return json(await pveReceiveFile(id, { kind: q.get("kind"), node: q.get("node"), storage: q.get("storage"), name: q.get("name") }, Number(req.headers.get("content-length") ?? NaN), req.body, by));
  }
  if (rest === "/files" && method === "POST") {
    server.timeout(req, 60);
    return json(await pveSendFile(id, await body(req), by), 202);
  }
  if (rest === "/schedule" && method === "PUT") return json(pveSetSchedule(id, await body(req), by));
  if (rest === "/schedule/run" && method === "POST") return json(pveRunSchedule(id, by), 202);
  if (rest === "/new" && method === "GET") {
    server.timeout(req, 60);
    return json(await pveNewOptions(id));
  }
  if (rest === "/guests" && method === "POST") {
    server.timeout(req, 60);
    return json(await pveCreateGuest(id, await body(req), by, baseUrl()), 202);
  }
  if (rest === "/vms" && method === "POST") {
    server.timeout(req, 60);
    return json(await pveCreateVm(id, await body(req), by, baseUrl()), 202);
  }
  if (rest === "/tasks/log" && method === "GET") return json({ lines: await pveTaskLog(id, url.searchParams.get("upid") ?? "") });
  const g = /^\/guests\/(lxc|qemu)\/(\d+)(\/[a-z]+)?(?:\/([A-Za-z0-9_-]+))?$/.exec(rest);
  if (!g) return null;
  const guest = `${g[1]}/${g[2]}`;
  const part = g[3] ?? "";
  const name = g[4];
  server.timeout(req, 0);
  if (part === "" && method === "DELETE") return json(await pveRemoveGuest(id, guest, (await body(req)).name, by));
  if (part === "/client" && method === "POST" && !name) return json(await pveInstallByConsole(id, guest, await body(req), by, baseUrl()), 202);
  if (part === "/power" && method === "POST" && !name) return json(await pvePower(id, guest, (await body(req)).action, by));
  if (part === "/snapshots" && !name && method === "GET") return json({ snapshots: await pveSnapshots(id, guest) });
  if (part === "/snapshots" && !name && method === "POST") return json(await pveTakeSnapshot(id, guest, await body(req), by));
  if (part === "/snapshots" && name && method === "POST") return json(await pveSnapshotAction(id, guest, name, "rollback", by));
  if (part === "/snapshots" && name && method === "DELETE") return json(await pveSnapshotAction(id, guest, name, "delete", by));
  if (part === "/settings" && !name && method === "GET") return json(await pveGuestSettings(id, guest));
  if (part === "/settings" && !name && method === "PUT") return json(await pveChangeGuest(id, guest, await body(req), by));
  if (part === "/screen" && !name && method === "POST") return json(await pveAskScreen(id, guest));
  if (part === "/clone" && !name && method === "GET") return json(await pveCloneOptions(id, guest));
  if (part === "/clone" && !name && method === "POST") return json(await pveCloneGuest(id, guest, await body(req), by), 202);
  if (part === "/template" && !name && method === "POST") return json(await pveMakeTemplate(id, guest, (await body(req)).name, by));
  if (part === "/restore" && !name && method === "GET") return json(await pveRestoreOptions(id, guest));
  if (part === "/restore" && !name && method === "POST") return json(await pveRestoreBackup(id, guest, await body(req), by), 202);
  if (part === "/backups" && !name && method === "GET") return json(await pveBackups(id, guest));
  if (part === "/backups" && !name && method === "POST") return json(await pveTakeBackup(id, guest, await body(req), by));
  return null;
}

async function machinesApi(req: Request, url: URL, server: Server<unknown>, by: string): Promise<Response | null> {
  const path = url.pathname;
  const method = req.method;
  // a machine that is a guest of a Proxmox server is said to be one: it can be started from there
  if (path === "/api/machines" && method === "GET") return json({ machines: machineList().map((m) => ({ ...m, pve: guestOfMachine(m.id, (m.info?.macs ?? []).map((c) => c.mac), m.ip.replace(/^::ffff:/, "")), incus: containerOfMachine((m.info?.macs ?? []).map((c) => c.mac), m.info?.hostname ?? ""), incusVm: vmOfMachine((m.info?.macs ?? []).map((c) => c.mac), m.info?.hostname ?? ""), instance: instanceOfMachine((m.info?.macs ?? []).map((c) => c.mac), m.info?.hostname ?? m.name)?.name ?? "" })), version: VERSION });
  if (path === "/api/machines/invite" && method === "POST") {
    // the name on the home network too: a machine that understands .local names finds Hata by it whatever address the router gives
    const { port } = listenAddress();
    const local = localDomain() ? `http://${localDomain()}${port === 80 ? "" : ":" + port}/` : "";
    // whether the machine is let to the other users of Hata from the start
    const people = (req.headers.get("content-type") ?? "").startsWith("application/json") && (await body(req)).people === true;
    return json({ ...(await machineInvite(by, people)), valid: INVITE_MS, lan: baseUrl(), local });
  }
  const m = /^\/api\/machines\/([a-f0-9]{8})(\/.*)?$/.exec(path);
  if (!m) return null;
  const id = m[1]!;
  const rest = m[2] ?? "";
  if (rest === "" && method === "GET") return json(machineView(id));
  if (rest === "" && method === "PATCH") return json(renameMachine(id, (await body(req)).name, by));
  if (rest === "" && method === "DELETE") {
    await removeMachine(id, by);
    // its numbers on the dashboard go with it
    settings.dashboard = dropBlock(settings.dashboard, `machine:${id}`);
    saveSettings();
    return json({ ok: true });
  }
  if (rest === "/people" && method === "PUT") {
    await letMachine(id, (await body(req)).on === true, by);
    return json({ ...machineView(id), shares: machineShares(id) });
  }
  if (rest === "/shares" && method === "GET") return json({ shares: machineShares(id) });
  if (rest === "/shares" && method === "PUT") return json({ shares: shareOnMachine(id, await body(req), by) });
  if (rest === "/containers" && method === "GET") return json(await containersOf(id));
  const one = /^\/(containers|projects)\/([^/]+)$/.exec(rest);
  if (one && method === "POST") {
    const action = String((await body(req)).action);
    const target = decodeURIComponent(one[2]!);
    if (!CONTAINER_ACTIONS.includes(action) || !(one[1] === "containers" ? CONTAINER_ID_RE : PROJECT_RE).test(target)) return fail(400, "request.notFound");
    server.timeout(req, 0);
    await machineCall(id, one[1] === "containers" ? "container" : "project", one[1] === "containers" ? { id: target, action } : { project: target, action });
    const name = machineView(id).name;
    record(`machine.container.${action}`, { user: by, detail: `${name}: ${one[1] === "containers" ? String((await containersOf(id).catch(() => null))?.containers.find((c) => c.id === target)?.name ?? target.slice(0, 12)) : target}` });
    return json({ ok: true });
  }
  if (rest === "/logs" && method === "GET") {
    const container = url.searchParams.get("container") ?? "";
    if (!CONTAINER_ID_RE.test(container)) return fail(404, "machine.noContainer");
    machineView(id);
    server.timeout(req, 0);
    const channel = machineOpen(id, "logs", { id: container, tail: 200 });
    req.signal.addEventListener("abort", () => channel.cancel(), { once: true });
    return new Response(channel.readable(), { headers: { ...SECURITY_HEADERS, "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
  }
  if (rest.startsWith("/files")) return machineFiles(req, url, server, id, rest.slice(6), by);
  // apps of the machine
  if (rest === "/apps" && method === "GET") return json(await machineApps(id, language(url)));
  if (rest === "/apps" && method === "POST") {
    const data = await body(req);
    const job = typeof data.store === "string" ? await installOnMachine(id, data.store, String(data.name ?? ""), data.form, by) : await installComposeOnMachine(id, data.name, data.compose, by);
    return json({ job: job.id }, 202);
  }
  const app = /^\/apps\/([a-z0-9][a-z0-9_-]{0,63})(?:\/([a-z]+))?$/.exec(rest);
  if (app) {
    const [, name, part] = app as unknown as [string, string, string | undefined];
    if (!part && method === "DELETE") return json({ job: (await removeMachineApp(id, name, url.searchParams.get("data") === "1", by)).id }, 202);
    if (part === "compose" && method === "GET") return json(await machineCompose(id, name));
    if (part === "access" && method === "PUT") {
      const data = await body(req);
      const allowed = data.allowed === "all" ? "all" : Array.isArray(data.allowed) ? data.allowed.filter((u): u is string => typeof u === "string" && !!findUser(u)) : null;
      if (!allowed) return fail(400, "request.notFound");
      const job = await setMachineAccess(id, name, { allowed, protect: data.protect === true }, by);
      return json(job ? { job: job.id } : { ok: true });
    }
    if (part === "compose" && method === "PUT") return json({ job: (await applyMachineCompose(id, name, (await body(req)).compose, by)).id }, 202);
    if (part === "login" && method === "POST") {
      server.timeout(req, 60);
      return json(await revealMachineLogin(id, name, by, url.searchParams.has("wait")));
    }
    if (part === "logs" && method === "GET") {
      server.timeout(req, 0);
      return new Response(machineAppLogs(id, name, req.signal), { headers: { ...SECURITY_HEADERS, "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
    }
    if (part && ["start", "stop", "restart", "update"].includes(part) && method === "POST") return json({ job: (await machineAppAction(id, name, part, by)).id }, 202);
  }
  if (rest === "/wake" && method === "POST") return json(await wakeMachine(id, by));
  if (rest === "/power" && method === "POST") {
    await powerMachine(id, (await body(req)).action, by);
    return json({ ok: true });
  }
  if (rest === "/update" && method === "POST") {
    server.timeout(req, 0);
    await updateClient(id, by);
    return json({ ok: true });
  }
  return null;
}

/**
 * Asks the domain for this very process, the way a browser would: does the name lead here, over HTTPS,
 * with the host name kept? Run for Hata's own name and for a made-up subdomain (the apps' addresses).
 */
async function checkDomain(host: string): Promise<{ host: string; ok: boolean; problem?: string }> {
  try {
    const res = await fetch(`https://${host}/.well-known/hata-check`, { signal: AbortSignal.timeout(8000), redirect: "manual" });
    if (!res.ok) return { host, ok: false, problem: `answered ${res.status}` };
    const seen = (await res.json().catch(() => null)) as { instance?: string; host?: string; proto?: string } | null;
    if (seen?.instance !== INSTANCE) return { host, ok: false, problem: "the name leads to another server" };
    if (seen.host !== host) return { host, ok: false, problem: `the proxy passes the host name as "${seen.host}", not as it was asked` };
    if (seen.proto !== "https") return { host, ok: false, problem: "the proxy does not send X-Forwarded-Proto: https" };
    return { host, ok: true };
  } catch (e) {
    return { host, ok: false, problem: e instanceof Error ? e.message : String(e) };
  }
}

/** A random mark of this process: the HTTPS check asks the domain for it to see that the domain leads here */
const INSTANCE = crypto.randomUUID();

/** A request for `<app>.<domain>`: the app itself, behind sign-in if the app asks for it */
/** A name of Settings → Domains: the request goes on to where it leads, past Hata's sign-in when it asks for one */
async function serveName(req: Request, server: Server<unknown>, name: DomainName): Promise<Response> {
  const proto = requestProto(req);
  let user: User | null = null;
  // an app of a machine put behind Hata's sign-in keeps it under any name, with its own list of who may open it
  const own = name.target.kind === "machineApp" ? accessOf(`${name.target.app}@${name.target.id}`) : null;
  const access = own?.protect ? own : name.protect ? name : null;
  if (access) {
    const url = new URL(req.url);
    const here = `${proto}://${req.headers.get("host") ?? url.host}${url.pathname}${url.search}`;
    const passed = guard(req, `domain:${name.label}`, `${proto}://${domainOf(requestHost(req))}${requestPort(req)}/?next=${encodeURIComponent(here)}`, access);
    if (passed instanceof Response) return passed;
    user = passed;
  }
  const to = await domainUpstream(name);
  if ("away" in to) return page(502, "Not reachable now", awayWords[to.away] ?? "The target is not reachable now.");
  return passToApp(req, server, to, proto, clientIp(req, server), user);
}

const awayWords: Record<string, string> = {
  "domains.away.noContainer": "This container or virtual machine is not on the server any more.",
  "domains.away.noGuest": "This guest is not on the Proxmox server any more.",
  "domains.away.noMachine": "This machine is not connected to Hata any more.",
  "domains.away.machineAway": "The machine is not connected right now.",
  "domains.away.noAddress": "It has no address right now: it may be stopped.",
};

async function serveApp(req: Request, server: Server<unknown>, label: string): Promise<Response> {
  const named = domainName(label);
  if (named) return serveName(req, server, named);
  const apps = await listApps("en");
  // a name chosen for an app wins over a name another app merely has
  const app = apps.find((a) => a.subdomain === label) ?? apps.find((a) => !a.subdomain && appLabel(a.name) === label);
  if (!app) return page(404, "No such app", `Nothing is installed at ${requestHost(req)}.`);
  const access = accessOf(app.name);
  const upstream = access.protect && access.upstream ? access.upstream : Number(app.port);
  if (!upstream) return page(404, "No web page", `${app.title} has no web port to open.`);
  const proto = requestProto(req);
  const url = new URL(req.url);
  let user: User | null = null;
  if (access.protect || access.allowed !== "all") {
    const here = `${proto}://${req.headers.get("host") ?? url.host}${url.pathname}${url.search}`;
    // sign-in is on Hata's own name of the same domain: the cookie it sets reaches this address too
    const passed = guard(req, app.name, `${proto}://${domainOf(requestHost(req))}${requestPort(req)}/?next=${encodeURIComponent(here)}`);
    if (passed instanceof Response) return passed;
    user = passed;
  }
  return passToApp(req, server, upstream, proto, clientIp(req, server), user);
}

// --- HTTPS served by Hata itself --------------------------------------------------------------------

const HTTPS_PORT = Number(process.env.HATA_HTTPS_PORT ?? 443);
let httpsServer: Server<unknown> | null = null;
let httpsError = "";

/** Every name that needs a certificate: Hata's own and one per app that has a web page */
async function httpsNames(): Promise<string[]> {
  const domain = siteDomain();
  if (settings.https.mode !== "acme" || !domain) return [];
  // one certificate for the domain and every name under it
  if (settings.https.wildcard !== "off") return [`*.${domain}`];
  const apps = await listApps("en");
  return [domain, ...apps.filter((app) => app.port).map((app) => appHost(app)), ...settings.names.map((n) => `${n.label}.${domain}`)];
}

/**
 * The certificates to serve. Hata's own name first: a client that sends no name gets that certificate. While
 * a wildcard is on its way, what the names under it have keeps HTTPS going.
 */
function servable(names: string[]): StoredCertificate[] {
  const stored = loadCertificates();
  const wild = names.find(isWildcard);
  if (!wild) return stored.filter((c) => names.includes(c.name)).sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name));
  const whole = stored.find((c) => c.name === wild);
  return whole ? [whole] : stored.filter((c) => !isWildcard(c.name) && coveredBy([wild], c.name)).sort((a, b) => a.name.length - b.name.length);
}

/** (Re)starts the HTTPS listener with the certificates there are; without any, there is nothing to serve */
function restartHttps(names: string[]): void {
  httpsServer?.stop();
  httpsServer = null;
  httpsError = "";
  const certs = servable(names);
  if (!certs.length) return;
  try {
    httpsServer = Bun.serve({
      port: HTTPS_PORT,
      hostname: listenAddress().hostname,
      tls: certs.flatMap((c) => (isWildcard(c.name) ? [c.name.slice(2), c.name] : [c.name]).map((serverName) => ({ serverName, cert: c.cert, key: c.key }))),
      maxRequestBodySize: MAX_APP_BODY,
      fetch: handle,
      websocket: sockets,
    });
  } catch (e) {
    httpsError = e instanceof Error ? e.message : String(e);
    console.error(`Cannot serve HTTPS on port ${HTTPS_PORT}: ${httpsError}`);
  }
}

let refreshing: Promise<void> | null = null;

/** Brings certificates and the HTTPS listener in line with the settings and the installed apps */
function refreshHttps(force = false): Promise<void> {
  refreshing ??= (async () => {
    const names = await httpsNames();
    if (!names.length) {
      httpsServer?.stop();
      httpsServer = null;
      return;
    }
    const served = new Set((httpsServer as unknown as { names?: string[] } | null)?.names ?? []);
    const changed = await ensureCertificates(names, force);
    const have = servable(names).map((c) => c.name);
    if (changed || !httpsServer || have.length !== served.size || have.some((n) => !served.has(n))) {
      restartHttps(names);
      if (httpsServer) (httpsServer as unknown as { names: string[] }).names = have;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function handle(req: Request, server: Server<unknown>): Promise<Response> {
  const url = new URL(req.url);
  const challenge = /^\/\.well-known\/acme-challenge\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
  if (challenge) {
    const answer = challengeResponse(challenge[1]!);
    return answer ? new Response(answer, { headers: { "content-type": "application/octet-stream" } }) : new Response("Not found", { status: 404 });
  }
  // we serve HTTPS for this name: a plain request for it is sent there (by address, HTTP keeps working)
  if (httpsServer && url.protocol === "http:" && coveredBy((httpsServer as unknown as { names?: string[] }).names ?? [], requestHost(req))) {
    return Response.redirect(`https://${requestHost(req)}${HTTPS_PORT === 443 ? "" : ":" + HTTPS_PORT}${url.pathname}${url.search}`, 301);
  }
  if (url.pathname === "/.well-known/hata-check") return json({ instance: INSTANCE, host: requestHost(req), proto: requestProto(req) });
  const host = classifyHost(requestHost(req));
  if (host.kind === "app") return serveApp(req, server, host.label);
  // what a module that is off serves outside the API: agents, the sign-in of connectors, the clients of machines
  const part = url.pathname.startsWith("/api/") ? null : moduleOfPath(url.pathname);
  if (part && !moduleOn(part)) return fail(404, "modules.off", { module: part });
  if (url.pathname === "/mcp") return mcp(req, server);
  if (/^\/api\/tv\/(now|open|back|play|do)$/.test(url.pathname) && /^Bearer\s/i.test(req.headers.get("authorization") ?? "")) return tvByKey(req, url, server);
  const signIn = await oauth(req, url);
  if (signIn) return signIn;
  // a network change on trial is kept by opening this at the server's new address, where no session reaches
  if (url.pathname === "/network/confirm" && req.method === "GET") {
    await confirmChange(url.searchParams.get("token") ?? "");
    return new Response(null, { status: 302, headers: { location: "/#/settings/network" } });
  }
  // the clients of other machines: their connection, their install script and binary — no session here
  if (url.pathname.startsWith("/client/")) {
    try {
      return await clientRoutes(req, url, server);
    } catch (e) {
      if (e instanceof AppError) return fail(e.status, e.code, e.detail);
      throw e;
    }
  }
  // a link for somebody without an account: no session here, the address (and its password) is the key
  if (url.pathname.startsWith("/s/")) {
    try {
      return await linkRoutes(req, url, server);
    } catch (e) {
      if (e instanceof AppError) return fail(e.status, e.code, e.detail);
      console.error(`${req.method} ${url.pathname.slice(0, 26)}…:`, e);
      return fail(500, "request.internal");
    }
  }
  if (!url.pathname.startsWith("/api/")) {
    if (req.method !== "GET" && req.method !== "HEAD") return fail(405, "request.notFound");
    return serveStatic(req, url.pathname) ?? new Response("Not found", { status: 404, headers: SECURITY_HEADERS });
  }
  try {
    return await api(req, url, server);
  } catch (e) {
    if (e instanceof AppError) return fail(e.status, e.code, e.detail);
    console.error(`${req.method} ${url.pathname}:`, e);
    const { code, detail } = unexpected(e, sessionUser(req)?.role === "admin");
    return fail(500, code, detail);
  }
}

// --- Start ------------------------------------------------------------------------------------------

/** The first address of this machine on the local network, for the links we print */
function printedAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) return a.address;
  }
  return "localhost";
}

/** The address to put into a message that is read elsewhere: the domain when there is one */
function publicUrl(): string {
  const domain = siteDomain();
  if (domain) return `https://${domain}/`;
  const { port } = listenAddress();
  return localDomain() ? `http://${localDomain()}${port === 80 ? "" : ":" + port}/` : baseUrl();
}

export function baseUrl(): string {
  const { port } = listenAddress();
  return `http://${printedAddress()}${port === 80 ? "" : ":" + port}/`;
}

/**
 * Where to create the first administrator; null once that is done. The token travels in the fragment,
 * which browsers never send to servers or put into the Referer header.
 */
export function setupUrl(): string | null {
  const token = setupToken();
  return token ? `${baseUrl()}#setup=${token}` : null;
}

export async function serve(): Promise<void> {
  const { port, hostname } = listenAddress();
  let server: Server<unknown>;
  try {
    server = Bun.serve({ port, hostname, maxRequestBodySize: MAX_APP_BODY, fetch: handle, websocket: sockets });
  } catch (e) {
    console.error(`Cannot listen on ${hostname}:${port}: ${e instanceof Error ? e.message : e}`);
    console.error("Set HATA_PORT to use another port.");
    process.exit(1);
  }
  console.log(`Hata ${VERSION} is listening on ${hostname.includes(":") ? `[${hostname}]` : hostname}:${server.port}; state in ${DATA_DIR}`);
  const url = setupUrl();
  console.log(url ? `No administrator yet. Create one at:\n  ${url}` : `Open ${baseUrl()}`);

  const docker = await dockerInfo();
  console.log(docker.available ? `Docker ${docker.version}, compose ${docker.compose}` : `Docker is not available: ${docker.error}`);

  const aside = finishMove();
  if (aside) {
    console.log(`The configuration folder was moved here; the old one is kept as ${aside}`);
    record("system.stateMoved", { detail: DATA_DIR });
  }
  confirmUpdate();
  dropOldSecrets();
  // after the update is confirmed: looking at what is in use may take a while, and must never count as a failed start
  await settleModules();
  scheduleUpdateChecks();
  startSampler(() => settings.dataRoot);
  startLoad();
  startDisks();
  startPower();
  startFills();
  startImages({
    apps: installedNames,
    update: async (app) => {
      await jobFinished(appAction(app, "update", "schedule"));
    },
  });
  startSysUpdates();
  startDockerClean();
  // apps Docker could not start while their disk was away are started once it is back
  onScheduledRun((run) => void sendBackupRun(run).catch(() => {}));
  onDiskBack((paths) => void startAfterDisk(paths).catch((e) => console.error("Could not start the apps of a disk that came back:", e instanceof Error ? e.message : e)));
  startMounting();
  startNetwork();
  startTrash();
  void resumeCopies();
  // once: what of root's lies in the data folder becomes the apps' user's, a few minutes after the start
  setTimeout(() => void giveDataFolder().catch((e) => console.error("Could not give the data folder to the apps' user:", e instanceof Error ? e.message : e)), 2 * 60_000);
  void resumeDockerMove();
  scheduleStoreSync();
  offerSpecs(storeIntegrations);
  scheduleBackups();
  void resumeRestore();
  startGates();
  void refreshHttps();
  refreshLocalNames();
  startNotifications({
    attention: async () => notSnoozed(attention({ system: systemStatus(), docker: await dockerInfo(), apps: await listApps("en"), activity: recent(100), update: availableUpdate(), offsite: offsiteFailure(), disks: diskHealth(), trash: trashSizeOn, absent: absent(), internet: internetTrouble(), exposed: exposedNics(), array: arrayTrouble(), shares: shareTrouble(), places: placesDown(), machines: awayMachines(), machineApps: await machineTiles(machineList(), "en").catch(() => []), unused: unusedDisks(), filling: fillingUp(), pve: proxmoxTrouble(), ha: [...homeAssistantTrouble(), ...integrationTrouble()], raid: poolsTrouble(), containers: containersTrouble(), dns: [...dnsTrouble(), ...blockTrouble(), ...wildcardTrouble()], load: loadTrouble(), sysupdates: sysUpdatesTrouble() })),
    baseUrl: publicUrl,
    isAdmin: (id) => findUser(id)?.role === "admin",
  });
  onNamesChanged(() => void refreshHttps());
  tellHttps(async () => ({ listening: !!httpsServer, error: httpsError, names: await httpsNames() }));
  onForwardsChanged(() => void closeOutside().catch(() => {}));
  // the modules that are on; a little later, once the base has looked around (the relays of ports need their targets)
  setTimeout(startModules, 5_000);
  setInterval(() => void refreshHttps(), 10 * 60_000);
  // a newly installed app needs a certificate for its name
  let appsChanged: Timer | null = null;
  bus.subscribe((event) => {
    if (event.type !== "apps" || settings.https.mode !== "acme") return;
    if (appsChanged) clearTimeout(appsChanged);
    appsChanged = setTimeout(() => void refreshHttps(), 20_000);
  });
  void watchEvents();
}
