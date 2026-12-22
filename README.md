# Hata

**English** · [Українська](README.uk.md)

A home server in a single file: a web dashboard, a Docker app store, files, HTTPS and backups.
("Hata" — «хата» — is Ukrainian for "home".)

One process, one binary, no microservices, no database server next to it and no npm packages — built
on Bun with zero dependencies. An app is a plain compose file on disk: Hata does not hide Docker.

```sh
curl -fsSL https://raw.githubusercontent.com/sanyadez/hata/main/install.sh | sudo sh
```

On a Linux computer with systemd, x86_64 or arm64 — see [Install](#install).

![Home: one grid of system numbers, app tiles, widgets, what needs attention and recent activity](screenshots/dashboard.png)

| | |
|---|---|
| ![The app store](screenshots/store.png) The app store | ![An app's page](screenshots/app.png) An app's page |
| ![An app's settings as a form](screenshots/app-settings.png) An app's settings as a form | ![The file manager](screenshots/files.png) Files |
| ![Backups](screenshots/backups.png) Backups | <img src="screenshots/phone.png" alt="Home on a phone" width="240"> On a phone |

Every page and every look: [Screenshots](#screenshots).

## Questions and answers

**What does it do?**
It turns a Linux computer — an old PC, a mini PC, a Raspberry Pi, a VM — into a home server you run from a
browser instead of a terminal. You pick an app in the store (Jellyfin, Nextcloud, Home Assistant, Pi-hole
and well over a hundred more), press "Install", and it runs in Docker. Around the apps Hata does the rest of what
a home server needs: a Home page with the state of the computer, a file manager, folders shared over the
network, disks, their health, RAID, backups with restore of a whole app or of
single files, the server's own network — Wi-Fi, a backup connection to the internet, an access point —, users and
who may open what, HTTPS, notifications when something breaks. It also looks after the other computers of
the house through a small client, makes containers and virtual machines on the server itself, looks after
those of a Proxmox VE server, connects to services you already run — the devices of Home Assistant and a dozen
services the store describes, torrents and cameras among them — and shows them right on its home page, and can be the home's DNS server with ad blocking. The full
list is under [Status](#status).

**What is it an alternative to?**
To the home server programs of that kind: Umbrel, Runtipi, Cosmos. Unlike some of them it is
not an operating system: it is one program installed on the Linux you already have, and removed from it
just as easily. What each of them has: [How Hata compares](COMPARISON.md).

**Can it replace Pi-hole or AdGuard Home?**
For most homes, yes. Hata has a DNS server of its own, off until you turn it on: it answers the names of the
home itself, blocks by the lists you choose (hosts files, plain lists, AdGuard's and Pi-hole's syntax) and asks
the servers you name for the rest, encrypted if you wish. A log shows what was asked, with "Allow" and "Block"
next to each name. Moving in takes a Pi-hole Teleporter archive or `AdGuardHome.yaml`, or the app itself if it
is installed in Hata. Not there: handing out addresses (DHCP), DNS over HTTPS for the devices, blocking whole
services by name, groups of devices with lists of their own. Rules can name a device with `$client`.

**How is it better than Cockpit?**
It is not better, it does another job. Cockpit administers a Linux server: systemd services, the journal,
network interfaces, system accounts, packages, virtual machines. Hata is about apps and the people of a
home: a store, one-click installs, a Home page of tiles, backups of app data, family members who open
their apps and nothing else. Cockpit has no app store and no idea of "an app with its data"; Hata does
not manage systemd services or system accounts. Of the system it keeps what a home server needs: the
packages are updated from the page — of the server and of the other computers —, the server is restarted
or shut down, and containers and virtual machines are made on the server itself or on a Proxmox VE server. Of the network it does what a home server needs: it
shows the interfaces and changes an address — IPv4 and IPv6 —, with the previous one coming back by itself
if the server can no longer be reached; it joins Wi-Fi, keeps a USB modem as a backup connection to the internet,
and can turn the Wi-Fi adapter into an access point. The two do not get in each other's way and can run on one computer.

**Can it manage containers and compose files like Portainer?**
Apps, yes. Every app is a compose project, and on its page you start, stop and restart it, update its
images, watch CPU and memory per container, read live logs, open a shell inside a container and edit the
compose file — as text or as a form. You can paste any compose file or a `docker run` command to make an
app, and what already runs on the computer (compose projects started elsewhere, single containers) can be
taken in as apps. Computers → This server → Docker lists the images and volumes with their size and who uses them, and
removes the ones nothing needs — on the server and on every computer connected to it, where the apps,
containers and compose files are managed the same way. What Hata does not have is the rest of Portainer's
view of Docker: networks, Swarm, Kubernetes, images built from a Dockerfile. Portainer runs fine next to
it — as an app from the store.

**Does it check Docker registries for newer images?**
Yes. Once a day Hata asks the registries whether the tags your apps use — `latest`, say — point at newer
images than the ones running; nothing is downloaded for that. An app with a newer image gets a mark on
its tile, and "Update images" lights up on its page. Updating stays your decision unless you switch on
"Update the apps by itself" in Apps → Options: then the running apps with newer images are updated
every day at the time you set, with a snapshot of the app's data taken first, and any app can be left
out. Hata also notices when the app store has a newer version of an app, and the window that offers it
says in words what changes — which version becomes which, what is added, what the store says about the
change — with the lines of the compose file one click away. Images come from any registry
the compose file names; a sign-in saved with `docker login` is used, signing in to a private registry
is not in the UI.

## Status

Early development. What works today:

- one-line install: one binary that sets itself up as a systemd service;
- one-line move from CasaOS: its apps are taken over where they are, with an undo;
- modules (Settings → Modules): a new server starts with the base — apps, files, backups, users, disks,
  the network, HTTPS — and the rest is turned on when wanted: RAID, connected drives,
  shared folders, a copy of the backups on another machine, remote access, the DNS server, ad blocking,
  domains and ports, computers, Proxmox, containers and VMs, Home Assistant with cameras and torrents, the
  TV, the assistant and agents. A
  module that is off shows no page, no setting and runs nothing; turning one on installs nothing on the
  system. One that is in use cannot be turned off — the page says what uses it. A server updated from a
  version before modules keeps on what it uses;
- one menu on top of every page — Home, Apps, Files, Computers, Integrations, Storage, Backups, Network — and each
  section's parts as tabs in its head, with a number by a section for what needs attention there and those
  very items on top of the section's page; Settings holds only how Hata itself behaves (the account, users and
  access, the look, notifications, modules, the assistant, updates), and "Find a setting" finds the rest
  where it lives. Every thing has one place and one address: this server is a computer like the others,
  with its apps, Docker, containers and system programs as tabs; a container or a guest keeps its address
  when Hata's client is put on it; who opens what — apps, shared folders, the computers' folders, Home
  Assistant — is given in one table;
- the TV (a module): the server's own HDMI screen as a media player — Kodi without a desktop, installed by a
  button. Any video, music or picture of Files is sent there with "Play on the TV", so is a link; the page
  has the remote (play, pause, seek, volume, the arrows, sound and subtitle tracks, text), the picture's
  resolution and refresh rate, the folders Kodi shows, its language and sound settings; a button in the
  head of every page opens the remote and says what plays. A film goes from the TV to the browser and back from
  the same moment; the browser's own player (FFmpeg, by a button) plays formats a browser cannot, with a
  choice of sound track and subtitles. Air-mouse remotes, a mouse or a keyboard plugged into the server
  drive the player, and their power button cannot shut the server down. Its sound goes to any output of
  the server — HDMI, the jack, a USB or a Bluetooth speaker, with the sound moved against the picture where
  a speaker plays late — and Home Assistant's own Kodi integration can be let in by a switch. The same
  screen shows a web page instead: a browser on the whole screen (a site, a camera, a dashboard), with
  bookmarks, the page's video driven as a player, the screen itself live in Hata's page — a click there is
  a click on the TV — and a touchscreen plugged into the server working as it is. Home Assistant and other
  programs open a page there by an access key. A card of Home does all of it without the TV's page;
- music (a module): a second player without a screen — a folder, a file or a radio link on the server's
  own speakers, with a queue and an output of its own, so the TV plays a film by HDMI while music plays on
  a speaker. The same speakers can be a player of Music Assistant (Squeezelite, by a button);
- Bluetooth (a module): keyboards, mice, remotes and speakers found, paired and connected from the page;
  with a speaker that allows it the volume is the speaker's own, also from the remote's keys;
- first run creates the administrator — there are no default credentials, and the setup needs a code
  that only the server's console shows; then it walks through the first choices: the server's name, what
  already runs on the computer, where the data and the backups go, a few apps to start with;
- Home: CPU, memory, disk, network and temperature with history, app tiles with live state, a
  "needs attention" list (an app that keeps restarting, a failed install or update, a disk filling up) and
  recent activity; an item there carries the button that deals with it — update, restart, try again,
  connect again, wake the computer — and can be put off for three days or hidden until it happens again, coming back at once if it gets worse;
- Home is one grid, all of it yours to arrange: every card — an app, a link, a disk, a folder of tiles that
  opens in place like on a phone, the numbers of this server or of a computer, what needs attention, recent
  activity, a camera — has a place and a size of its own. A right click gives "Edit the grid": drag a card to
  move it, pull any edge or corner to change its size within what suits that card, and a card shows as much
  as its size lets it, with the rest under "N more"; a card is taken off there too, by its "×", and nothing
  leaves Home without a question that says what goes. Empty places stay where you left them, a phone lays
  the same cards out by itself, a layout made before the grid comes over by itself (the headings of its
  groups do not). "Add" lists everything that can stand on Home, by sections, with a search; the whole
  layout can also be edited as text (YAML); a tile opens the app, its
  menu (the button next to it, or a right click) starts, stops and restarts it and leads to its
  settings, logs, terminal and backups. The right click opens Hata's own menu everywhere — on a tile, a
  file, a row of a table — with what can be done to the thing clicked;
- a name on the home network: Hata answers to `hata.local` and every app to `<app>.hata.local` over
  multicast DNS — nothing to set up on phones, computers or the router; the server is renamed in one window, the computer's
  own name and the home-network name together (a copy going to a shared folder is said first), and
  one with another ending (`hata.lan`) works too once your router's DNS knows it;
- terminal in the browser, for administrators: a shell on the server (it keeps running when the page is
  closed and shows the latest output when you come back) and a shell inside a container of an app;
- the look is yours as well: accent and background colours (a light background turns the page light), a
  background picture — one of the built-in ones or your own;
- app store: [Hata Store](https://github.com/sanyadez/hata-store) — every app a plain compose file that
  runs without Hata too, with its texts, its settings and what it asks of the server said before installing;
  the settings go into the app's `.env`, a taken port is moved to a free one, passwords are made; other
  stores are added by their address;
  search and categories, install with live progress;
- custom apps: fill in a form or paste any compose file;
- import of what already runs: a compose project started elsewhere becomes an app without a restart; a
  container started with `docker run` is rebuilt into an app from a compose file written out of its settings
  (shown and editable before anything happens), on the same volumes, with the old container put back if the
  new one does not come up;
- store updates that keep your changes: when the store has a newer version of an app, Hata shows what
  changes in its compose file and merges it in — your ports, folders, variables and edits by hand stay, and
  where you and the store changed the same line, yours wins and the difference is shown;
- Docker (Computers → This server → Docker): the images and volumes with their size and the apps and containers that
  use them, an unused one removed with a click and all of them at once, the build cache cleared — on the
  server and on each computer; on the server the previous image goes by itself once an app has updated well, unused
  images are cleaned up daily or on Sundays, and Docker's data (images, containers, volumes) can be moved from a small
  system disk to another one — checked first, put back if anything goes wrong;
- system updates: the packages of the system with newer versions (security ones marked) and whether a
  restart is waiting, checked every day, updated all at once or by choice — on the server and on each
  computer; the server is restarted or shut down from the page;
- network: the server's interfaces with address, gateway and DNS; an address is changed from the page —
  fixed or from the router — through NetworkManager (installed on request, an interface the system set
  up is handed over as it is), and every change is on trial: unless the page reaches the server again
  within a minute and a half, the previous settings come back by themselves; Wi-Fi: the networks in
  reach, joining one with its password, forgetting it; a USB modem or a phone sharing its connection is
  recognised, and you choose which interface is the main connection to the internet and which a backup one;
  the Wi-Fi adapter can be an access point of the server's own, joined by a QR code, with the
  internet shared through the server — on a network, a channel and an address of your choosing — and a
  spare cable port can give the internet out the same way; IPv6 is set next to IPv4 (from the router,
  fixed, or off), a Wi-Fi network that hides its name is joined by typing it, an interface handed over
  to NetworkManager can be given back;
  on request every way is checked each minute, a spare one takes over while the main has no internet,
  and a way that stops reaching the internet shows up in "needs attention"; an interface the internet
  comes in on (a provider's cable straight in the server) is marked as the outside network, and nothing of
  the server answers there — the pages, the apps with Docker's ports, the shared folders — while an
  interface with a public address that is not marked is pointed out;
- newer images: once a day the registries are asked whether the tags of your apps have moved on, and an
  app with a newer image is marked; on request the running apps are updated by themselves at a set time,
  each after a snapshot of its data;
- per app, on its own page: start, stop, restart, image update, CPU and memory per container, live logs,
  editing the compose file, removal with or without data;
- app settings as a form: image, title and icon, the web UI's address, network,
  ports, volumes, environment variables, devices, command, privileges, memory limit, CPU shares, restart
  policy, capabilities, host name — for every service of the app, and services are added and removed as
  tabs. It edits the same compose file: what the form does not show stays as written. A custom app can be
  described in this form instead of a compose file, and the form can be filled in from a `docker run`
  command pasted from an app's instructions. An app's icon can be a picture of your own: it is kept next
  to the compose file as `icon.*` and used instead of the store's;
- backups: a snapshot of an app (compose file, its folders, its Docker volumes) as a plain `tar.gz`, daily
  on a schedule and before every update, restore to any snapshot — also of an app that was removed;
  folders the app uses outside its own (media, documents) go into its snapshots when you choose them;
  a snapshot can be looked into like a disk, a file taken out of it, and single files and folders put
  back without restoring the whole app; a scheduled run can be sent as a notification;
- a backup of the whole server: with every run Hata's own state (settings, users, Home, the
  apps' compose files) is saved next to the apps' snapshots, and `sudo hata restore <backup folder>` on a
  new computer brings back Hata and then every app from its latest snapshot;
- a second copy of the backups somewhere else: every snapshot is sent over SFTP to a NAS, a rented
  storage box or another server — with a key Hata makes for itself, never a password — or into a bucket
  of S3-compatible storage (Backblaze B2, Wasabi, Cloudflare R2, Amazon S3, MinIO), in parts, so a large
  snapshot does not cost memory. With a passphrase the files are encrypted before they leave, so
  whoever keeps them cannot read them. A day the other
  computer was off is caught up the next time, and a copy that falls behind shows up under "needs
  attention". `hata restore` opens such a copy when given the passphrase, and takes the copy's own
  address — `s3://bucket/folder` or `sftp://user@host/folder` — fetching the latest snapshots by itself;
- disks and their health (Storage → Disks): every disk with what it says about itself (SMART) in plain
  words — healthy, wearing out or failing, and why — its temperature, how full it is and where it is
  mounted; the file systems of the server, connected drives included. Health is read every half an hour
  without waking a disk that sleeps, a disk in trouble shows up under "needs attention" and is sent as a
  notification, and a disk can be told to test itself. The counters that matter are remembered: a disk's
  page says "was 0 until 14 Sep", and a counter that grows is sent as a notification again. It needs
  `smartmontools`, which Hata offers to install; nothing on a disk is changed;
- a hard disk can be told to stop spinning after 10 minutes to 4 hours idle (in its window under
  Disks, with `hdparm`, which Hata offers to install), and the window says whether it spins or sleeps
  now; the server can shut down at night and switch itself on in the morning by its own clock, on the
  days you choose — it first waits for running work, sets the alarm and checks it took, and can be tried
  once with "off now, on in 3 minutes"; what the processor and the memory draw is on the Load page, in
  watts, with the last hour, where the processor counts it (RAPL);
- putting a disk to use (same page): a disk is formatted in one dialog — one partition, ext4, a folder
  under `/mnt`, a line in `/etc/fstab` that does not hold up the start when the disk is absent (Docker waits for the
  disk, and without it the apps that keep data there stay stopped instead of starting empty on the
  system's disk — the home page says which disk is missing); a disk that
  already holds files (ext4, XFS, Btrfs, FAT, exFAT, NTFS) is connected as it is, nothing on it changed;
  a USB disk can be connected by itself when plugged in, and is ejected before it is pulled out. A disk
  nothing uses yet is said so on the home page too, and what a plugged-in stick holds can be copied
  onto the server — all of it or the folders and files you choose, into the folder you choose. Erasing
  asks for the disk's name and your password, and is never offered for the system's disk, a disk
  something else uses or a member of an array;
- formatting for other devices too: a disk, a stick or a single partition becomes ext4, Btrfs, XFS, exFAT,
  FAT32 or NTFS under the label you type, with the partition table and type each kind of device expects, and is
  then kept connected, connected until unplugged, or left ready to take away — a stick Hata connected
  is let go of for it. A file system can be checked and repaired (what an unplugging without ejecting
  leaves behind, the NTFS mark that stops a disk from connecting included) and renamed. A partition can
  be smaller than the disk, with another made later in the room that is left, and a partition is made
  larger or smaller (its file system with it) or deleted; a disk that goes to
  somebody else is erased — quickly, with every block written over, or by the disk itself (TRIM of the
  whole disk, ATA Secure Erase, NVMe Format), where the disk and the way to it allow; a flash disk can be
  formatted with a tenth left to its controller, and its window says whether TRIM reaches it and turns the
  system's weekly TRIM on. Long runs show what the programs
  say and how far they are, and a data disk on its way to full is said a month ahead;
- a disk checked whole and kept as an image (in its window): its health is judged by the counters themselves,
  not by the disk's own "PASSED", so a flash disk that keeps failing to write is called failing; the whole
  surface can be read, with the speed along the disk, what could not be read and what the system said
  meanwhile — judged only by what happened during that read; a disk can be erased (by itself, where it
  can), written over and read back to find where it breaks or slows down. The partitions are drawn as partition editors draw them, the
  free room between them included, and a partition's edge is dragged to resize it. A disk or one partition
  is saved into a folder on another disk as an image — only what is in use, compressed, each file with its
  checksum — and put back from it onto the same or another disk; it needs `partclone` and `zstd`, which
  Hata offers to install. Everything that erases asks for the device's name and your password;
- the data folder moves to a disk with one button (Apps → Options, or right after formatting a disk):
  the apps are stopped, everything is copied, the apps' compose files — comments and all —, the backups,
  the shared folders and the folders on Home are pointed at the new place, and the apps start
  again; the old folder is kept until you delete it, and a snapshot taken before the move still restores;
- several disks as one folder (mergerfs, installed on request): a new file goes to the disk with the most
  free room, every file stays a plain file on one of the disks. A disk that is plugged in shows up on the
  page by itself, and the disks are in the sidebar of Files. "Set up RAID" sets the disks up in
  one go — what for, which disks, which of them holds the parity — with a single confirmation for
  everything that is erased; when a disk the apps keep data on comes back after being away, the apps it
  stopped start again by themselves;
- RAID with parity (SnapRAID, installed on request): one disk holds parity for the
  others — or two, and any two disks may fail at once —, the disks stay plain disks; a sync every night
  and a check every week; when a disk dies, a new one in its place is filled back from the parity; files
  deleted by mistake since the last sync come back the same way, all of them or one found by its name —
  and a sync after which too many files would be forgotten waits for your word; damage a check finds is
  repaired from the parity;
- arrays and pools the system already has — Linux RAID (mdadm), ZFS, Btrfs over several disks — on the same
  page: their state, their disks, a resync or a rebuild with how far it is, and their own check (a scrub)
  started and stopped from there; a failed or missing disk, damage a check found and errors of a disk
  show up under "needs attention". Hata makes no arrays and changes none;
- what fills the data folder (same page): measured once a day — its folders, the data of each app, the
  trash — with how much each grew over the week, how much of it has not changed for three months, the
  largest files and the apps that use a folder, and, when the disk is filling up, in how long it will be
  full at this pace;
- folders shared over the network (Storage → Sharing, or a folder's menu in Files): a folder of
  the server opens in Explorer, Finder or a phone's file manager like a network disk (SMB). People connect
  with the name and password they sign in to Hata with; for every folder each user may look, change or
  nothing at all, and so may "anyone without a password". What lands there takes the owner of its
  folder, so apps still reach it. Samba does the serving: the section has the button that installs it, and Hata sets it up
  whole — the `smb.conf` that was there is kept next to it and put back when Hata is removed. A Samba that
  stopped, or a shared folder whose disk is gone, shows up under "needs attention". No address
  has to be typed: while something is shared, the server shows up by itself under "Network" in Explorer on
  Windows, in the sidebar of Finder and in the Files app of a phone, under its name on the home network.
  A folder can take a Mac's Time Machine backups, with a limit on its size, and a user can be kept out of
  the shared folders altogether;
- connected drives: a folder of a NAS, another computer or a server elsewhere — over SMB, NFS, SFTP, WebDAV
  or FTP — mounted here as an ordinary folder under `/mnt/net`, so it is in Files, in every folder picker,
  and apps and backups can use it. It is tried before it is kept (a wrong password or a missing folder is
  said in the server's own words), it comes back by itself after a restart or when the server is back, and
  one that stops answering shows up under "needs attention". Servers that announce themselves on the home
  network are listed, and so are a server's shares;
- files: the server's files in the browser, opened in the data folder and reaching everywhere — "My Hata"
  with the data folder, the disks, the connected drives, the favourites and the computers on one page, an
  address bar with back and forward that turns into a field with folders offered as you type, the
  keyboard as in a desktop file manager, tiles that show the first lines of a text file —, folders,
  upload by drag and drop (whole folders too, large files in parts), download of a file or of a folder as a
  ZIP archive, rename, move, copy (a copy and a move to another disk go on in the background: a card with
  how much of how much, a stop, on every device, and a restart of Hata does not end them), delete — into a trash, from where a thing is put back within 30 days —, copying a path, how much room a folder takes, putting a folder on Home, a menu on the right click (of the file, of everything selected, of the folder), the other disks of the server at the top of the data folder and in every folder picker, pictures, video and sound opened in place, text
  files made and edited in place, ZIP and tar archives extracted into a folder next to them, files found by
  name under the folder you are in; what is renamed, moved, copied, deleted or extracted is in the
  activity log. What is uploaded into an app's folder belongs to the same user the app runs as;
  the system's own folders cannot be deleted by a slip of the hand. Members see in Files the folders
  shared with them, each to look at or to change — the same rights as over the network —, and the folders
  of a computer can be shared with them the same way; a file or a folder can be given by a link to
  anybody without an account — to look at and download (a folder as a ZIP too), or a folder to send files
  into, with a limit of how much it takes —, for a day, a week, a month or until removed, with a
  password if you like; a link of a member stops working once the folder is no longer theirs, and every
  link is listed under "Links" in Files;
- users: administrators, members (who see the apps and open them, nothing more) and shared guest accounts, which can be let in from the home network without a password;
  a picture of one's own in the account, shown in the head of the page and the list of users;
  invitations by link; two-factor sign-in with an authenticator app and recovery codes; passkeys (sign in with the
  device's fingerprint, face or PIN) when Hata is reached by a domain over HTTPS; a rule that every
  administrator signs in with a second factor; a list of one's sessions with sign-out per device; a
  sign-in log;
- sign-in in front of any app: Hata takes over the app's port and lets through only people who are signed
  in to Hata and allowed to open that app — no domain or HTTPS needed, the app's address stays the same —,
  and tells the app who came in (`Remote-User` and the like), so an app that reads it signs them in too. The app's
  other published ports are listed next to it and can be put behind the same sign-in when they are web
  pages too;
- remote access, three ways on one page, each one nothing until its button is pressed: WireGuard for
  your own devices (Hata makes the keys and hands every phone a QR code and every computer a file; a
  device sees the server alone, or the home network when you allow it), WireGuard out to a server of
  yours elsewhere from the configuration it gave, and Tailscale for a home behind a provider's NAT;
- other computers of the house — a PC, a virtual machine, a container with Linux — looked after from
  Hata: one line run there installs a small client that connects to Hata by itself (no port to open on
  the computer, the connection is encrypted end to end even over plain HTTP), and the computer shows its
  state, its Docker containers grouped by compose project (start, stop, restart, logs, a shell inside)
  and a terminal of its own. Its files are in Hata's Files next to the server's: look, edit, upload,
  download, and copy or move folders between the server and the computers. Apps from the store are
  installed onto a computer as onto the server, their tiles are on Home, and an app moves from
  the server to a computer and back, with its data. Their snapshots are kept on the server with the
  others, in the daily run, and put back from there. A computer is restarted or shut down from Hata,
  and woken up again (Wake-on-LAN). Hata keeps the clients at its own version;
- the load, thing by thing (Computers → Load): what takes the processor, memory, disk and network on this
  server, on every computer with the client and in every guest of Proxmox — Hata itself, each app with its
  containers, each container and VM, the Docker engine, the system's services — over the last hour, sorted
  by any column; a warning in "Needs attention" when one thing holds the processor too long (80% for 10
  minutes unless set otherwise);
- Proxmox VE servers, by an API token or by signing in once with a password (Hata then makes a token
  with only the rights chosen): the nodes with their load and versions, the containers and VMs with power, settings,
  snapshots, backups, restores, clones and templates, charts of the load over an hour to a month, what a
  storage holds, the tasks, a container's console and a virtual machine's screen in the page. A new
  container or virtual machine — from a template, a cloud image with its checksum or a disc — gets
  Hata's client by itself and shows up as a computer; images and discs are downloaded by a link or sent
  from this server or from the browser. Hata keeps a schedule of backups of its own, and says when a
  node is away, a storage fills up, a backup failed or a container or VM that should run does not;
- containers and virtual machines on the server itself (Incus, installed by a button): a Debian, Ubuntu,
  Fedora, Rocky Linux or Alpine system of its own in a minute, with Docker, with Hata's client, or with both in it —
  with the client it shows up as one more computer; its cores, memory and disk held to what you give it,
  start and stop, renamed or cloned (a clone is a computer of its own),
  snapshots taken and put back, a shell inside, and a whole copy of it in the daily
  backups next to the apps. Where they live is yours to choose — a folder on another disk, Btrfs used
  where the disk has it — and they move between places. A container that should run and does not, or an
  Incus that stops answering, shows up under "needs attention". Virtual machines are a test feature, for
  now on x86 servers only: QEMU is installed by a button of its own, the VM's screen is in the page
  (Ubuntu with a desktop among the systems), its disk grows when asked. Inside a container that was given
  only part of the user ids (an unprivileged LXC, for one of Proxmox) none of this is offered, and the
  page says why;
- the section "Integrations" — Home Assistant, every kind of connected service, the TV, music and Bluetooth as tabs, with what was found on the
  home network and a "Connect" button; nothing is installed in the services themselves. Home Assistant servers, by a sign-in or a token: their devices put on Hata's home page next to the
  apps — a light switched, its brightness, a thermostat, a lock that asks first —, who sees them chosen
  per server, members switching only what is on their home page. A server's updates, its backups and its
  devices with a low battery are on its page and under "needs attention"; one running as an app of this
  server is opened by Hata's domain once it is told to trust Hata, which a button does;
- services described by the store: how Hata signs in to a service, what it reads and shows, what may be done
  there, written as data in Hata Store — Hata itself makes the requests, only to the address you gave, so a
  description runs nothing. A new one needs no new Hata. Described now: qBittorrent and Transmission (torrents
  searched and filtered, paused and resumed, added by a link or a file, removed with or without their files),
  Frigate (cameras with live video and the whole screen, what they noticed; pictures pass through and are
  not kept), Jellyfin (what is watched now and by whom, libraries), Sonarr and Radarr (the queue, what is
  missing, what they say is wrong), Immich, Paperless-ngx, Syncthing, Uptime Kuma, AdGuard Home and Pi-hole.
  A service of this server's apps is found and offered; what it does is on its app's tile and page; a word
  under "needs attention" when the description says so, or when the password stops being accepted. A
  certificate of the service's own is confirmed once, and the password goes only to that certificate;
- widgets on Home, of any size the grid allows: a service's numbers and rows, a camera live or as a picture
  renewed every 10 seconds, the newest pictures; tiles of Home Assistant are sized the same way;
- HTTPS, your choice of three: none (address and ports, for a home network); behind your own proxy (nginx,
  Caddy, Traefik) with a check that the proxy is set up right; or by Hata itself with certificates from
  Let's Encrypt — one certificate per name, or one for the domain and every name under it, confirmed by a DNS
  provider's API (Cloudflare, deSEC, DuckDNS, Hetzner, DigitalOcean, Gandi, Route 53), Hata's own DNS server or
  by hand. With a domain, every app has its own address, `<app>.<domain>`;
- notifications: what the home page lists as needing attention also reaches you where you are — on your
  phone or computer (a notification from the browser, when Hata is opened over HTTPS), in Telegram through
  a bot of your own, in an ntfy topic, by mail through your provider's SMTP server or a relay of your own,
  or as a webhook for your own automation. Each problem is told once,
  after it has lasted a minute and a half, in the words of the home page, and once more when it is over;
- an MCP server for AI agents: an agent that speaks MCP can say why an app is down (state of the
  containers, the tail of the log and the likely causes in one answer), update apps, install from the store,
  take and restore snapshots, look after the computers and the Proxmox servers and containers, see the network,
  shares, arrays and updates, change names, ports, DNS names and blocking rules, switch Home Assistant's devices, look at the torrents and the cameras.
  It never opens a port to the internet or unlocks a door. It connects with an access key made in the settings, and a key has one of
  three levels — look, operate, everything; no level reaches users, passwords, files or a shell. Secrets in
  compose files are hidden from keys that may not change them, and what an agent did is in the activity log
  under the key's name. A key can be made to ask first: a call that removes an app, restores a snapshot
  or replaces a compose file then waits until an administrator allows it — on Hata's page or from the
  notification. A connector with nowhere to paste a key signs in instead (OAuth): it is given the
  server's address, and an administrator says in Hata what it may do;
- an assistant on every page of Hata, in a window opened from the button in the corner or on a page of its own with the chats listed: ask in your own words why an app is down or what fills the disk, and
  it looks with the same tools and acts — what only looks runs at once, every change is shown first
  and waits for "Run". Every item under "needs attention" has it in its menu, asking about that item, and
  before a model is set the window says what the assistant can do and keeps the question until it is. The model is yours to name: the API of a provider you have a key for, or a model
  on your own computer;
- updates of Hata itself from the web UI: a newer release is downloaded, checked against its checksums and
  started, every step shown in a window — and the update can be cancelled until the new version is put in
  place; if it does not come up, the previous version is put back by itself. Apps keep running meanwhile.
  Stable releases only, or pre-releases too; installed by itself at a time of day if you wish.
  The version that ran before can be gone back to with a button, and `sudo hata update` does the same
  from a shell; an app's update can be undone from the activity log, from the snapshot taken right before it;
- the whole history of what happened on the server and who did it, by day, with a search;
- one page of what Hata starts by itself and when (Settings → Schedule): the backups, the updates of Hata
  and of the images, SnapRAID, the backups of a Proxmox server — work that starts while other work it gets
  in the way of may still be running is marked, with a free time to move it to in one press —, and the
  looks that come round on their own;
- Docker itself is installed by a button where it is missing, and started where it is not running;
- software and updates (Computers → This server → Software and updates): every program of the system Hata relies on in one list — Docker, Samba,
  NetworkManager, mergerfs, SnapRAID and the rest — with what it is for, whether it is installed and in
  which version, and the button that installs a missing one or removes one you do not want (not while
  something of Hata's stands on it);
- a tree of everything on the Computers page: this server with its containers and virtual machines, each
  Proxmox server with its containers and VMs, the other computers — one row and one page per thing, whatever it is;
- names under the domain for what is not an app of this server — a container, a virtual machine, a Proxmox
  container or VM, another computer or any address of the home network —, with Hata's certificate and, when asked, its
  sign-in in front (Network → Addresses and HTTPS); ports of the server passed on to the same things (Settings →
  Ports), for the home network, and for the outside network only when you say so;
- containers and virtual machines in the home network, with addresses from the router, through a bridge made on
  trial, or on Hata's own network, each movable between the two; virtual machines installed from a disc image,
  Windows too;
- the home's DNS server, off until you turn it on: Hata's own names and names of your own answered by itself,
  the rest from the servers you choose, encrypted if you wish;
- ad blocking in that server, for every device that asks it — apps and TVs too: lists you choose by address
  (hosts files, plain lists, AdGuard's and Pi-hole's syntax; well-known ones are offered, none is on by itself)
  brought up to date daily, rules of your own that beat every list, a log of what was asked with "Allow" and
  "Block", a pause, devices left out, a block for Home; moving in from Pi-hole (a Teleporter archive or
  `gravity.db`) or AdGuard Home (`AdGuardHome.yaml`), also straight from such an app installed in Hata;
- English and Ukrainian UI, light and dark, phone-friendly.

Not there yet: share links for files, a second copy of the backups
in Google Drive or Box.

## Screenshots

### Pages

| | |
|---|---|
| ![Sign-in](screenshots/signin.png) Sign-in | ![The trash: deleted files are kept for 30 days](screenshots/trash.png) The trash: deleted files are kept for 30 days |
| ![An app's logs](screenshots/app-logs.png) An app's logs | ![An app's compose file](screenshots/app-compose.png) An app's compose file |
| ![An app's snapshots](screenshots/app-backups.png) An app's snapshots | ![A shell inside an app's container](screenshots/app-terminal.png) A shell inside an app's container |
| ![The server's terminal](screenshots/terminal.png) The server's terminal | ![Bringing in containers that already run](screenshots/import.png) Bringing in containers that already run |
| ![Users, who can open what, invitations](screenshots/users.png) Users, who can open what, invitations | ![Inside a snapshot: a file taken out, chosen files and folders put back](screenshots/snapshot-files.png) Inside a snapshot: a file taken out, chosen files and folders put back |
| ![The whole history: what happened on the server and who did it](screenshots/activity.png) The whole history: what happened on the server and who did it | ![An app from the store installed here or on another computer](screenshots/store-install-on.png) An app from the store installed here or on another computer |
| ![The assistant looks first and asks before it changes anything](screenshots/assistant.png) The assistant looks first and asks before it changes anything | ![The assistant's answer once the change is made](screenshots/assistant-done.png) The assistant's answer once the change is made |
| ![My Hata: the data folder, the disks, the connected drives, the favourites and the computers](screenshots/my-hata.png) My Hata: the data folder, the disks, the connected drives, the favourites and the computers | ![Installed apps, here and on the other computers, in one table](screenshots/apps.png) Installed apps, here and on the other computers, in one table |
| ![Who opens what: apps, shared folders, the computers' folders, Home Assistant](screenshots/access.png) Who opens what: apps, shared folders, the computers' folders, Home Assistant | ![The phone's menu: every section, the terminal, Settings](screenshots/phone-menu.png) The phone's menu: every section, the terminal, Settings |

### Computers

| | |
|---|---|
| ![This server: a computer like the others, with its apps, Docker, containers and system programs](screenshots/server.png) This server: a computer like the others, with its apps, Docker, containers and system programs | |
| ![Computers: one tree of what runs where](screenshots/machines.png) Computers: one tree of what runs where | ![A computer: its state at a glance](screenshots/machine.png) A computer: its state at a glance |
| ![A computer's apps: installed, updated, backed up and moved from here](screenshots/machine-apps.png) A computer's apps: installed, updated, backed up and moved from here | ![A computer's Docker: containers, images, volumes](screenshots/machine-containers.png) A computer's Docker containers |
| ![A terminal on the computer](screenshots/machine-terminal.png) A terminal on the computer | ![A computer's files in Files](screenshots/machine-files.png) A computer's files in Files |

### Proxmox VE

| | |
|---|---|
| ![A Proxmox server: nodes, storages, backup jobs, Hata's own schedule](screenshots/proxmox.png) A Proxmox server: nodes, storages, backup jobs, Hata's own schedule | ![Its containers and VMs, with what the token may do to each](screenshots/proxmox-guests.png) Its containers and VMs, with what the token may do to each |
| ![The page of a container or VM: power, snapshots, backups, settings, clone](screenshots/proxmox-guest.png) The page of a container or VM: power, snapshots, backups, settings, clone | ![The load of a node over a day](screenshots/proxmox-load.png) The load of a node over a day |
| ![Templates, cloud images and discs](screenshots/proxmox-images.png) Templates, cloud images and discs | ![A new container or virtual machine with Hata's client in it](screenshots/proxmox-new.png) A new container or virtual machine with Hata's client in it |

### Containers and virtual machines on the server

| | |
|---|---|
| ![Containers and virtual machines of this server, with their limits and where they are stored](screenshots/containers.png) Containers and virtual machines of this server, with their limits and where they are stored | ![A new virtual machine: Ubuntu with a desktop](screenshots/container-new.png) A new virtual machine: Ubuntu with a desktop |
| ![A virtual machine's page: its screen, limits, snapshots](screenshots/vm-screen.png) A virtual machine's page: its screen, limits, snapshots | ![Their network, places and disc images](screenshots/containers-settings.png) Their network, places and disc images |

### Integrations: Home Assistant, cameras, TV

| | |
|---|---|
| ![The TV: the remote, the screen, the folders the player shows](screenshots/tv.png) The TV: the remote, the screen, the folders the player shows | ![Editing the grid of Home: every edge and corner of a card can be pulled](screenshots/grid-edit.png) Editing the grid of Home: every edge and corner of a card can be pulled |
| ![Everything that can stand on Home, by sections, with a search](screenshots/add-dialog.png) Everything that can stand on Home, by sections, with a search | |
| ![Home Assistant: servers, devices by room, updates, batteries, backups](screenshots/home-assistant.png) Home Assistant: servers, devices by room, updates, batteries, backups | |

### First run

| | | |
|---|---|---|
| ![First run: the server's name and time zone](screenshots/welcome.png) The server's name and time zone | ![First run: where the data lives](screenshots/welcome-data.png) Where the data lives | ![First run: a few apps to start with](screenshots/welcome-apps.png) A few apps to start with |

### Storage, Network, Settings

| | |
|---|---|
| ![Account: password, two-factor sign-in, passkeys, sessions](screenshots/settings-account.png) Account: password, two-factor sign-in, passkeys, sessions | ![General](screenshots/settings-general.png) General |
| ![Appearance](screenshots/settings-appearance.png) Appearance | ![Apps: the data and configuration folders](screenshots/settings-apps.png) Apps: the data and configuration folders |
| ![App stores](screenshots/settings-stores.png) App stores | ![Disks: their health, file systems, what fills the data folder](screenshots/settings-storage.png) Disks: their health, file systems, what fills the data folder |
| ![Sharing (SMB)](screenshots/settings-shares.png) Sharing (SMB) | ![Domains and HTTPS: names for everything](screenshots/settings-https.png) Domains and HTTPS: names for everything |
| ![Notifications](screenshots/settings-notifications.png) Notifications | ![Agents: access keys for the MCP server](screenshots/settings-agents.png) Agents: access keys for the MCP server |
| ![About and updates](screenshots/settings-about.png) About and updates | ![Network: interfaces, Wi-Fi, the ways to the internet](screenshots/settings-network.png) Network: interfaces, Wi-Fi, the ways to the internet |
| ![RAID: SnapRAID, arrays and pools](screenshots/settings-protection.png) RAID: SnapRAID, arrays and pools | ![Remote access: Tailscale and WireGuard](screenshots/settings-remote.png) Remote access: Tailscale and WireGuard |
| ![The assistant: which model it talks to and what it may do](screenshots/settings-assistant.png) The assistant: which model it talks to and what it may do | ![System programs: what Hata relies on, and the system's updates](screenshots/settings-tools.png) System programs: what Hata relies on, and the system's updates |
| ![Docker: images and volumes, who uses them, what can go](screenshots/settings-docker.png) Docker: images and volumes, who uses them, what can go | ![Setting up RAID: one folder, parity, one confirmation](screenshots/settings-pool.png) Setting up RAID: one folder, parity, one confirmation |

| ![Ad blocking: lists, own rules, what was asked](screenshots/settings-adblock.png) Ad blocking: lists, own rules, what was asked | ![The home's DNS server](screenshots/settings-dns.png) The home's DNS server |
| ![Ports of the server passed on](screenshots/settings-ports.png) Ports of the server passed on | ![Find a setting: sections and cards by name](screenshots/settings-find.png) Find a setting: sections and cards by name |
| ![Moving in from Pi-hole or AdGuard Home](screenshots/adblock-import.png) Moving in from Pi-hole or AdGuard Home | ![Connected drives: folders of other computers](screenshots/settings-places.png) Connected drives: folders of other computers |

### Looks

The look is set in Settings → Appearance: an accent colour and a background colour (eight of each, or any
colour of your own; a light background turns the whole page light), and a background picture — six built in,
or your own — with a veil over it that can be made lighter or darker.

Background pictures:

| | | |
|---|---|---|
| ![Dusk](screenshots/theme-dusk.png) Dusk | ![Aurora, violet accent](screenshots/theme-aurora.png) Aurora, violet accent | ![Mist, green accent](screenshots/theme-mist.png) Mist, green accent |
| ![Dunes, coral accent](screenshots/theme-dunes.png) Dunes, coral accent | ![Ocean, blue accent](screenshots/theme-ocean.png) Ocean, blue accent | ![Contours, lime accent](screenshots/theme-contours.png) Contours, lime accent |

Background and accent colours:

| | | |
|---|---|---|
| ![Hata's own colours](screenshots/theme-colour-1.png) Hata's own colours | ![Slate, coral accent](screenshots/theme-colour-2.png) Slate, coral accent | ![Pine, pink accent](screenshots/theme-colour-3.png) Pine, pink accent |
| ![Plum, violet accent](screenshots/theme-colour-4.png) Plum, violet accent | ![Maroon, blue accent](screenshots/theme-colour-5.png) Maroon, blue accent | ![Black, cyan accent](screenshots/theme-colour-6.png) Black, cyan accent |
| ![Light and warm, green accent](screenshots/theme-colour-7.png) Light and warm, green accent | ![Light and cool, lime accent](screenshots/theme-colour-8.png) Light and cool, lime accent |  |

## Install

On a Linux computer with systemd (x86_64 or arm64):

```sh
curl -fsSL https://raw.githubusercontent.com/sanyadez/hata/main/install.sh | sudo sh
```

The script downloads the binary of the latest release and checks it against the release's checksums,
installs Docker if it is missing, and starts the `hata` service. It ends by printing the address for
creating the administrator. To update, use Settings → Updates and about Hata in the web UI, or run it again. If port 80 is taken, Hata picks the next free port and
says which; `--port <number>` chooses one.

State lives in `/var/lib/hata` — the configuration folder; every app is a plain compose project in
`/var/lib/hata/apps/<name>/` that keeps working without Hata. The folder can be moved from Apps → Options
(to another disk, say): everything is copied, Hata restarts there, the apps keep running.
What must stay private — password hashes, sessions, certificate keys, the notification tokens — is kept
apart in `/etc/hata` and does not move with it. Next to an app's `compose.yml`, which is yours to edit, `hata.yml` holds what Hata
itself knows about it — the store it came from and the store's original file; `docker compose` never reads it.

### Moving in from CasaOS

```sh
curl -fsSL https://raw.githubusercontent.com/sanyadez/hata/main/install.sh | sudo sh -s -- --migrate-casaos
```

Hata takes over the apps CasaOS installed — the same compose files, the same containers, the same data in
`/DATA` — then stops CasaOS and takes port 80. Containers are not recreated during the move, and nothing of
CasaOS is deleted, so it can be taken back:

```sh
sudo hata migrate casaos --dry-run   # only show what would happen
sudo hata migrate casaos --undo      # give the apps back to CasaOS
```

The same move can be made later from the web UI (Apps → Import), which also offers what else runs on the
computer: compose projects started elsewhere are taken over without a restart, and containers started
without a compose file — CasaOS's "legacy" apps among them — are rebuilt into apps on the same volumes and
folders.

Not moved: CasaOS's own settings and users.

### Commands

```
hata                    run the server
hata install            install as a systemd service and start it; --port <number>
hata uninstall          stop and remove the service (apps and data stay)
hata restore <folder>   bring the server back from a backup folder: Hata's state, then every app
                        (or from s3://bucket/folder, sftp://user@host/folder — the second copy)
hata unseal <file.enc>  open one file of an encrypted copy of the backups
hata migrate casaos     take over the apps of a CasaOS install; --dry-run, --yes, --keep-casaos, --undo
hata setup-url          print the address for creating the first administrator
hata version            print the version
```

`HATA_PORT`, `HATA_HOST` and `HATA_DATA_DIR` override where the server listens and where it keeps its state.

## Development

Needs only [Bun](https://bun.com) 1.4 or newer — there is nothing to install.

```sh
bun run dev      # run from source with reload, state in ./data
bun test         # unit tests
bun run build    # dist/hata-linux-x64 and dist/hata-linux-arm64
```

## License

[PolyForm Noncommercial 1.0.0](LICENSE). You may use, change and share Hata for any noncommercial purpose —
at home, for study, in a noncommercial organisation — as long as every copy keeps the licence and the
notice naming the author. Commercial use needs a separate licence from the author: write to
<sanyadez@gmail.com>.

Versions up to 0.1.0-alpha.3 were released under the MIT licence. The fonts in `src/ui/fonts` keep their own
licence (SIL Open Font License).
