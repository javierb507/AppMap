# 🌐 AppMap • Localhost Command Center & Port Radar

> **Stop the localhost chaos. Find every running app instantly.**  
> The ultimate visual command center designed for modern multi-project development and vibe coding — never lose track of a dev port again.

[![Release v1.4.0](https://img.shields.io/badge/release-v1.4.0-3b82f6?style=flat-square)](https://github.com/javierb507/AppMap/releases/tag/v1.4.0)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-8b5cf6?style=flat-square)](#-platform-support)
[![Node](https://img.shields.io/badge/node-%3E%3D18-10b981?style=flat-square)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-GPL--3.0-64748b?style=flat-square)](LICENSE)

---

## 🤯 The Problem: Localhost Madness

Ever had a development session that looked like this?
- You have **6 terminal tabs** open running Vite, Next.js, FastAPI, Ollama, Docker, and Python scripts.
- Vite silently moved from `5173` to `5174` because another instance was still running in a background tmux or terminal tab.
- You can't remember if your microservice was on `:3001`, `:4310`, or `:8765`.
- A zombie node process is holding a port, forcing you to type `lsof -i :3000 | awk '{print $2}' | xargs kill -9` for the 10th time today.
- You have no idea which physical folder or git branch is powering the server on `:8080`.

**This friction breaks your flow.**

---

## 🚀 The Solution: Total Visual Control

**AppMap** turns your invisible localhost into a living, interactive radar galaxy:

- 🔍 **Instant X-Ray Discovery**: Scans and identifies every active TCP listener, process name, PID, HTTP status, and response latency in sub-50ms without external agents.
- 📁 **Repository & Git Context**: Automatically tracks which physical folder on disk (`cwd`) and Git branch (`main`, `feature/auth`) spawned each server.
- 🔄 **Smart Port-Shift Tracking**: When an app jumps ports (e.g. `5173 → 5174`), AppMap recognizes its fingerprint and seamlessly moves your notes, tags, and favorites with it.
- 🔔 **Service Watchdog**: Arm an alarm on any service. When it stops listening, AppMap raises a banner, a browser notification and a tone — and clears itself the moment the service comes back.
- 🚧 **Port Conflict Resolver**: See which process pushed your app from `3000` to `3001`, spot servers left behind by closed terminals, and free the port in one click.
- ⌨️ **Terminal Command**: `appmap list`, `appmap kill 3000` and `appmap open "Recipe Box"` from any terminal, by port or by name.
- 📱 **Open on Your Phone**: Scan a QR code to open any app on a real phone, with no IP address to look up or type.
- 🔥 **Live Resource Telemetry**: Per-process CPU %, RAM (RSS), share of host memory and process uptime on every view — no more jumping to `htop`, Activity Monitor or Task Manager to find the runaway dev server.
- 🧭 **Docked App & Process Navigator**: A sortable sidebar next to the radar listing every app with its process name, PID, port and live CPU/RAM heat bars — click a row to lock its node on the radar.
- 🎨 **Six Skins**: Cyber Obsidian, Nord Arctic, Synthwave, Matrix, Daylight and Solarized — every surface, heat bar and radar node retints from one token set.
- 🌟 **Star Your Daily Drivers**: Favorites turn gold in every view, come first in the cards and the navigator, and have their own filter tab.
- 🏷️ **Names You Recognize**: Every app shows its name, what it is and what it is for. Apps that share a name get a label with what differs: folder, branch, process or port.
- 🖼️ **Page Previews**: A small picture of each app's page on its card and on the radar, so you recognize it at a glance.
- ⏱️ **Filter by Start Time**: Show only what started in the last 5 minutes, the last hour, or between two times you pick.
- 🛠️ **1-Click Actions**: Open apps in browser, reveal project folders in Finder/Explorer, and gracefully terminate zombie processes with one click.
- 🌍 **True Multiplatform**: Zero native dependencies — runs identically on **macOS**, **Linux**, and **Windows** on fixed port **`http://localhost:10000`**.

---

## 📸 Screenshots & Visual Showcase

*The apps, folders and addresses shown are made up for the demo.*

### 🌌 Radar Galaxy View & Docked Navigator
*Real-time orbital canvas mapping local services by port bands — rotating radar sweep, live latency pings, star halos for favorites, radial CPU/RAM thermal arcs on every node, and the docked App & Process Navigator listing each app with its process name, PID, uptime and live resource bars.*

![Radar Galaxy View](docs/images/radar-galaxy-view.png)

---

### 🔥 Live Resource Telemetry & Target Lock
*Sort the Navigator by `CPU ↓` or `RAM ↓` to surface the heaviest process instantly, then click its row to lock the node on the radar and open its action card with live CPU/RAM bars, uptime and 15-sample trend sparklines.*

![App & Process Navigator with live telemetry](docs/images/radar-navigator-telemetry.png)

---

### 🚧 Port Conflict Resolver
*The banner says which process holds the port your app wanted and where the app went instead. Here a server left running after its terminal closed holds `5173`, and one click frees it.*

![Port conflict banner above the app cards](docs/images/port-conflict-resolver.png)

---

### ⌨️ Terminal Command
*List, stop and open apps without leaving the terminal. More in [Terminal command](#terminal-command).*

![appmap list, kill and open in a terminal](docs/images/terminal-command.png)

---

### 📱 Open on Your Phone
*Scan the code to open the app on a phone on the same network.*

<img src="docs/images/phone-qr-code.png" alt="QR code dialog for opening an app on a phone" width="420">

---

### ⭐ Developer Cards & Favorites
*Each card leads with the app's name and what it is. Favorites are gold and come first, and the two apps called Pine & Pebble Shop are told apart by port.*

![Cards view with favorites first](docs/images/favorites-cards-view.png)

---

### 🎨 App Icon & Visual Identity Picker
*Custom visual identity manager with 1-click emoji palette, custom image/SVG URLs, live icon preview, automatic disk/web favicon detection, and a System & Process Inspector showing live CPU, memory, host RAM share, uptime and resource trends.*

<img src="docs/images/edit-modal-icons.png" alt="App icon picker and process inspector" width="560">

---

### 📊 Matrix Inspector Table
*High-density developer table with sortable columns, live status codes, millisecond latencies, per-process CPU %, RAM and uptime with inline sparklines, working directories, active Git branches, and inline process actions.*

![Matrix Table Inspector View](docs/images/matrix-table-view.png)

---

## ✨ Features

- 📡 **Automated Localhost Port Discovery**:
  - Automatically discovers all listening TCP ports on macOS, Linux and Windows (see [Platform support](#-platform-support)).
  - Identifies Process Name, Process ID (PID), command-line arguments, and working directory (`cwd`).
  - Detects Git repository folder name and active Git branch (e.g. `main`, `develop`).
  - Probes HTTP services for status code (`200 OK`, `307`, `404`), HTML `<title>`, `<meta description>`, latency (`ms`), and favicon.
  - Automatically identifies frameworks: **Vite**, **Next.js**, **React**, **FastAPI / Uvicorn**, **Flask**, **Django**, **Ollama**, **Svelte**, **Astro**, **Vue**, **Angular**, **Express**, **Docker**, etc.
  - Categorizes servers into:
    - ⚡ **Web Apps** (Vite, Next.js, React dev servers)
    - 🚀 **APIs & Backends** (FastAPI, Flask, Express, Uvicorn)
    - 🦙 **AI & Local LLMs** (Ollama, PyTorch, LangChain)
    - 💾 **Databases & Caches** (PostgreSQL, Redis, MongoDB)
    - 🖥️ **System & Desktop Services**

- 🔥 **Live Process Resource Telemetry**:
  - Per-process **CPU %**, **RAM (RSS)** in MB/GB, **share of host RAM**, and **process uptime** for every listening port.
  - Collected cross-platform in a single batched pass (`ps` on macOS/Linux, plus `/proc` for CPU on Linux, one `Get-CimInstance Win32_Process` call on Windows) — no extra subprocess per port, per scan.
  - Rolling **15-sample history** per PID, rendered as inline SVG sparklines in the cards, table, radar tooltip and inspector.
  - **Host summary bar**: RAM in use vs. total, 1-minute load average against core count, plus CPU and RAM totals across all tracked processes (deduplicated when one PID listens on several ports).
  - Telemetry is **in-memory only** — nothing volatile is ever written to `app-map-data.json`.

- 🧭 **Docked App & Process Navigator** (Radar view):
  - Collapsible sidebar beside the radar canvas listing every filtered app: icon, display name, `processName • PID`, `:port` badge, uptime and live CPU/RAM heat bars.
  - 1-click **sort pills**: `CPU ↓`, `RAM ↓`, `Port ↑`, `Name`, `Oldest`, `Newest` — the heaviest process jumps to the top.
  - Bidirectional sync with the canvas: hover a row to aim the laser beam at its node, click to lock the node and open its action card, click a node to scroll its row into view.
  - Row re-sorting **pauses while your cursor is over the list**, so a click target never jumps away on the next telemetry tick.
  - Driven by the same global search bar (`/`) and filters as the rest of the dashboard — one source of truth, no second search box. If the chosen tabs hide some matches, the search bar says how many and shows them in one click.

- 🌌 **Three Interactive Views**:
  1. **Radar Galaxy Map**:
     - Visual orbital canvas centered at `Localhost:10000`, paired with the docked App & Process Navigator.
     - 4 concentric orbital rings categorized by port range (Web Devs, APIs, AI/DB, System).
     - Live rotating sweep beam, pulsating status halos, and laser targeting beams.
     - **Radial thermal arcs** around each node (outer = CPU, inner = RAM) shift from emerald to amber to rose as load climbs.
     - Hover over any node to reveal instant preview card; click to inspect or launch.
  2. **Developer Cards Grid**:
     - Modern glassmorphic cards with responsive latency badges and status chips.
     - Resource strip per card: CPU/RAM heat bars, uptime and dual sparklines.
     - 1-click copy for `http://localhost:<port>` and working directory path.
     - Direct button to open folder in **Finder / Explorer / your Linux file manager**.
     - Launch button to open application in browser with one click.
  3. **Matrix Inspector Table**:
     - Dense tabular view with sortable columns (Port, Status, Name, Framework, Latency, **CPU %**, **RAM**, **Uptime**, PID, Working Directory, Git Branch, Category).
     - Resource columns sort highest-first and pause re-ordering while hovered.
     - Quick inline action buttons.

- ✏️ **Custom User Metadata & Notes**:
  - Rename any detected app with a custom display name / nickname.
  - Assign custom categories and tags (e.g. `#client-demo`, `#prototype`, `#vibe-session`).
  - Add developer notes and test credentials (e.g. `admin / test1234`).
  - Star / Pin favorite applications.
  - Add manual ports (for Docker containers, ngrok / cloudflare tunnels, WSL, or external dev servers).
  - All annotations persist in `app-map-data.json`.

- ⚡ **Live Real-time SSE Sync**:
  - Live Server-Sent Events (`/api/events`) connection updates the radar in real time whenever a server starts or stops in terminal.
  - Telemetry is pushed on every scan tick while a client is connected; redundant HTTP polling pauses automatically.
  - Views patch `[data-telemetry-port]` values, bar widths and sparklines **in place** — scroll position, hover state and the pinned radar node survive every update.
  - Toast alerts notify when a new dev server appears on localhost.

- 🔄 **Port-Shift Detection**:
  - Apps are fingerprinted by `package.json` name → project folder → page `<title>` → command line.
  - When a dev server hops ports (e.g. Vite `5173 → 5174`), nickname, notes, icon and favorite follow it, and the UI flags the shift.

- 🎨 **App Icons**:
  - Auto-detected from the page (`<link rel="icon">`, data URIs) or from the project folder (`public/favicon.svg`, `logo.png`, …).
  - Override with any emoji or image URL from the Edit dialog.

- 🚧 **Port Conflict Resolver**:
  - A banner names the app that had to move, the port it wanted, and the process that holds it. Conflicts are found from port shifts, a second copy of the same server, and a `--port` the app did not get.
  - **Leftover servers** are dev servers still running after the terminal or editor that started them closed. One click stops them, together with the `npm run dev` or watcher around them. Services run by launchd or systemd are not counted.
  - Anything that is not a leftover is shown first and asks for confirmation. Force stop is offered only if a normal stop is ignored.
  - After freeing a port, AppMap checks that it stays free and shows the command to restart your app there. It never starts anything itself.
  - Check any port or app name from the 🚧 menu, e.g. after `EADDRINUSE` stopped a server from starting.
  - AppMap will not stop itself, Docker and similar container tools, or macOS AirPlay (port 5000), and explains what to do instead.

- ⌨️ **Terminal Command**:
  - `appmap list`, `appmap kill` and `appmap open` do the everyday jobs without leaving the terminal. See [Terminal command](#terminal-command).

- 📱 **Open on Your Phone**:
  - The phone button on cards, table rows and the radar card shows a QR code with the app's address on your network, and copies that address.
  - If the computer has several addresses (Wi-Fi, cable, VPN), pick which one to use. A custom host from the **Host** menu comes first, and a custom URL such as an ngrok tunnel is used as saved.
  - If an app only accepts connections from this computer, AppMap says so and shows how to start it for your network. The code appears once it has restarted.
  - Codes are drawn in your browser. No address is sent to an outside service.

- 🖼️ **Page Previews**:
  - Cards and the locked radar card show a small picture of the app's page and the time it was taken. Click it to open the app, or ↻ to take a new one.
  - Needs Chrome, Edge, Brave or Chromium on the computer running AppMap. Set `APPMAP_BROWSER` to the program's path if AppMap does not find it.
  - AppMap opens the page in a hidden browser with an empty profile, so apps that need a login show their login page. Taking a picture loads the page and runs its scripts.
  - Pictures are taken only while a dashboard shows the app: at first sight, when the app restarts or its status changes, and again after 10 minutes. They stay in memory and are never saved to disk.
  - Turn them off with the **Previews** button.

- ⏱️ **Filter by Start Time**:
  - Find the oldest or newest service with the **Sort** menu above the cards, the `Oldest` and `Newest` pills beside the radar, or the **Uptime** column of the table. Favorites are then not kept on top. Hover a running time to see when the service started.
  - Choose the last 5 or 15 minutes, 1, 4 or 24 hours, or **Between…** for two dates of your own. Works in every view and together with search and tabs.
  - The time is when the listening process started, so a server that restarts itself counts as new. Custom entries have no process and are hidden while the filter is on.

- 🛡️ **Safe Process Termination**:
  - Kill hung or runaway dev servers directly from the UI with modal confirmation.
  - Choice between graceful `SIGTERM` and immediate force kill `SIGKILL` (`taskkill /T` and `taskkill /T /F` on Windows).
  - Safeguards protect the AppMap hub itself from accidental termination.

---

## 🚀 Quick Start

```bash
git clone https://github.com/javierb507/AppMap.git
cd AppMap
npm install
npm start          # or: npm run dev (auto-restart on changes)
```

Open your browser at:
👉 **[http://localhost:10000](http://localhost:10000)**

Use another port with `PORT=12000 npm start` (macOS/Linux) or `$env:PORT=12000; npm start` (PowerShell).

### Terminal command

Run `npm link` once in the AppMap folder to get the `appmap` command everywhere. AppMap itself must be running.

```bash
appmap list          # running apps, ports, CPU, RAM and folders
appmap kill 3000     # stop what is using port 3000 and check that it stays free
appmap open 3000     # open the app in your browser
```

`kill` and `open` also take the name shown in AppMap, including one you set yourself: `appmap open Recipe Box`.

#### Examples

**See what is running.** Below the table, AppMap points out port conflicts and servers left behind by closed terminals. Columns are dropped to fit a narrow terminal.

```console
$ appmap list
 PORT  NAME                TYPE               PROCESS  PID  CPU     RAM  UPTIME  BRANCH            FOLDER
 3000  Recipe Box          Express            node     104   0%   51 MB      3m  main              ~/code/recipe-box
 5173  Pine & Pebble Shop  Vite               node     647   0%   85 MB     22s  feature/checkout  ~/code/storefront
 5174  Pine & Pebble Shop  Vite               node     692   1%   78 MB      7s  feature/checkout  ~/code/storefront
 8000  Orders API          FastAPI / Uvicorn  uvicorn   54   0%   53 MB      3m  develop           ~/code/orders-api

Pine & Pebble Shop wanted port 5173 but got 5174: Pine & Pebble Shop has it.
Left running after their terminal closed: 5173. Stop one with: appmap kill <port>
```

**Free a port held by a leftover server.** Nobody is using it any more, so it is stopped without a question.

```console
$ appmap kill 5173
Port 5173 is used by Pine & Pebble Shop (node, PID 647, up 1m, ~/code/storefront, left running after its terminal closed).
Port 5173 is free.
To start it again: cd '/home/alex/code/storefront' && npm run dev
```

**Stop an app that is still in use.** AppMap asks first. Anything but `y` leaves it running.

```console
$ appmap kill 5001
Port 5001 is used by Mail Preview (flask, PID 194, up 3m, ~/code/mailer).
It may have unsaved work. Stop it? [y/N] y
Port 5001 is free.
```

**Open an app.**

```console
$ appmap open 5174
Opening Pine & Pebble Shop at http://localhost:5174
```

**Use a name instead of a port.** Part of the name is enough if only one app matches. If several do, nothing happens and AppMap lists them with their ports.

```console
$ appmap open orders
Opening Orders API at http://localhost:8000
```

**Use it in scripts.** `--json` works with tools such as [`jq`](https://jqlang.org), and `--yes` skips the question.

```bash
# Apps using more than 300 MB
appmap list --json | jq -r '.[] | select(.memoryMb > 300) | "\(.port) \(.title) \(.memoryMb) MB"'

# Free the port, then start your own server on it
appmap kill 3000 --yes && npm run dev
```

#### Good to know

- `list` shows the same apps as the dashboard. Add `--all` for system and desktop services, or `--json` for scripts and launchers.
- `kill` says what it found and asks before stopping it, except for a leftover server whose terminal has closed. It refuses the same things as the dashboard. `--yes` skips the question, and `--force` ends a process that ignores a normal stop.
- Capitals, extra spaces and emoji in names do not matter. Put a name in quotes if it has characters your terminal treats specially, such as `&`.
- With anything less than the full name, `kill` always asks first, even for a leftover server, and `--yes` is refused.
- If AppMap runs on another port, set `APPMAP_PORT`, e.g. `APPMAP_PORT=12000 appmap list`.
- Exit codes: `0` done, `1` not done, `2` wrong usage.
- To remove the command, run `npm rm --global app-map`.

### Opening AppMap from another device

AppMap can read your notes and stop your processes, so phones and other computers need a passcode. The computer running AppMap does not.

1. On the computer running AppMap, open the **Host** menu at the top of the dashboard. The passcode is at the bottom, and is also printed in the terminal when AppMap starts.
2. On the other device, open `http://<computer's IP>:10000` and enter it. Each browser is remembered for 90 days.

- Choose your own passcode by starting AppMap with `APPMAP_PASSCODE` set. Use a long one. Changing it signs every device out.
- Opening AppMap through its network IP or a custom hostname asks for the passcode even on the same computer. Use `http://localhost:10000` to skip it.
- The passcode travels over plain HTTP, so use it on networks you trust, or put AppMap behind HTTPS.
- If you run a reverse proxy on the same computer, make it send `X-Forwarded-For` (or keep the original `Host`). Without either, AppMap cannot tell its visitors from you and will not ask them for a passcode.

---

## 💻 Platform Support

All OS-specific logic lives in [`lib/platform.js`](lib/platform.js). Each step degrades gracefully if a tool is missing.

| Capability | macOS | Linux | Windows |
|---|---|---|---|
| Listening ports | `lsof -iTCP -sTCP:LISTEN` | `ss -ltnp` (fallback `lsof`) | `Get-NetTCPConnection` (fallback `netstat -ano`) |
| Command line | `ps -ww -eo pid,args` | `/proc/<pid>/cmdline` | `Get-CimInstance Win32_Process` |
| Working directory | `lsof -d cwd` | `/proc/<pid>/cwd` | Inferred from script paths in the command line |
| Open URL | `open` | `xdg-open` / `gio open` | `rundll32 url.dll` |
| Open folder | Finder | `xdg-open` | Explorer |
| Kill process | `SIGTERM` / `SIGKILL` | `SIGTERM` / `SIGKILL` | `taskkill /T` / `taskkill /T /F` |

**Notes**
- **Linux**: process names/PIDs of *other users'* sockets are only visible when running as root; your own dev servers are always detected. Install `iproute2` (`ss`) or `lsof`.
- **Windows**: requires PowerShell 5+ (built in on Windows 10/11). Windows doesn't expose another process' working directory, so AppMap infers the project folder from script paths (e.g. `node C:\work\shop\node_modules\vite\bin\vite.js` → `C:\work\shop`). Apps started as bare `node server.js` may show no folder.
- **Requests to your apps**: AppMap loads `/` on each port to read its title, status and response time. It asks again every 30 seconds while a dashboard is open (every 4 seconds until an app answers properly) and leaves apps that already answered alone when none is. **Rescan** asks right away. Ports that open or close are noticed within 4 seconds either way.
- **Damaged data file**: if `app-map-data.json` cannot be read, AppMap keeps it as `app-map-data.damaged-<date>.json` and starts with empty data.
- **WSL**: run AppMap inside WSL to see WSL servers (Linux mode), or on Windows to see Windows servers.

---

## 🛠️ Tech Stack

- **Backend**: Node.js ≥ 18, Express 5, native OS tooling via [`lib/platform.js`](lib/platform.js).
- **Frontend**: Modern Vanilla JavaScript, HTML5 Canvas, Vanilla CSS3 (Glassmorphism, CSS Custom Properties, native `<dialog>` modals with backdrop filters).
- **Zero Heavy Framework Overhead**: Sub-second load times, sub-50ms scans, zero bundler latency.

---

## 📁 Project Structure

```
App-map/
├── package.json          # Project metadata and start scripts
├── server.js             # Express 5 server listening on port 10000 & SSE stream
├── bin/
│   └── appmap.js         # The `appmap` terminal command
├── app-map-data.json     # Local store (git-ignored): tags, nicknames, notes, favorites
├── docs/
│   └── images/           # High-resolution screenshots for GitHub & Gitea
├── lib/
│   ├── platform.js       # Cross-platform layer (macOS, Linux, Windows) + process & host telemetry
│   ├── scanner.js        # Port scanner, fingerprinting, git info, categorizer, telemetry history
│   ├── prober.js         # HTTP/TCP latency prober, framework and favicon detector
│   ├── browser.js        # Takes page pictures with an installed Chrome, Edge, Brave or Chromium
│   ├── previews.js       # Which pictures are due, and the ones already taken
│   ├── store.js          # Persistent JSON store manager (port-shift, favorites, watchlist)
│   ├── version.js        # Which build is running: version, commit and its time
│   ├── watchdog.js       # Service watchdog: watch matching, grace window, alarm state
│   ├── conflicts.js      # Leftover servers and which app lost its port to which process
│   ├── reclaim.js        # Looks up what holds a port and frees it
│   ├── cli.js            # What `appmap list`, `kill` and `open` do
│   ├── identity.js       # Which stored app each port belongs to
│   ├── naming.js         # Which name each app is shown with
│   ├── access.js         # Passcode for other devices, cross-site request checks
│   ├── login.html        # Passcode page shown to other devices
│   └── actions.js        # Process killer, open in browser / file manager
├── test/
│   ├── platform.test.js  # Automated cross-platform test suite
│   ├── telemetry.test.js # Process/host telemetry parsers and aggregation
│   ├── watchdog.test.js  # Watch matching, grace window and transition logic
│   ├── conflicts.test.js # Leftover and conflict rules per platform
│   ├── reclaim.test.js   # Freeing real ports on a running server
│   ├── cli.test.js       # Terminal command: output, questions and a real server
│   ├── access.test.js    # Local/remote detection, passcode lockout
│   ├── identity.test.js  # Port shifts, notes and favorites, v1.3 data upgrade
│   ├── prober.test.js    # IPv6, slow and stopped services
│   ├── previews.test.js  # When pictures are taken, and a real browser if installed
│   ├── started.test.js   # Start time ranges
│   └── server.test.js    # Access rules and custom apps against a running server
└── public/
    ├── index.html        # Main dashboard SPA
    ├── css/
    │   ├── main.css      # Core tokens, dark cyberpunk theme, ambient glows, header
    │   ├── radar.css     # Orbital radar canvas and tooltip styles
    │   ├── components.css# Cards grid, matrix table, dialog modals, toasts
    │   ├── telemetry.css # Heat bars, sparklines, docked navigator, arc legend
    │   ├── watchdog.css  # Alarm banner, bell picker, watch list
    │   ├── ports.css     # Conflict banner, leftover badge, port dialog
    │   ├── phone.css     # Phone dialog and QR code
    │   ├── previews.css  # Page previews and the start time filter
    │   └── skins.css     # Six skin palettes, skin picker, motion smoothing
    └── js/
        ├── app.js        # State manager, reactive favorites, and SSE live listener
        ├── telemetry.js  # Shared heat tiers, formatters, bars, sparklines, in-place patching
        ├── watchdog.js   # Watch arming, alarm banner, notifications and chime
        ├── phone.js      # Open on Your Phone dialog and address picker
        ├── qr.js         # QR code generator
        ├── ports.js      # Port conflict banner, port check and free dialogs
        ├── describe.js   # What each app is, and labels for apps that share a name
        ├── previews.js   # Page previews on cards and the radar card
        ├── started.js    # Start time filter
        ├── navigator.js  # Docked App & Process Navigator sidebar
        ├── radar.js      # Interactive HTML5 Canvas radar galaxy with star halos
        ├── cards.js      # Developer cards grid renderer with port-shift badges
        ├── table.js      # Matrix table inspector renderer
        ├── modal.js      # Edit metadata, custom emoji palette & process kill dialogs
        └── ui.js         # Search, category filters, keyboard shortcuts ('/'), toasts
```

---

## 🏷️ Release Notes (v1.4.0)

**Port conflicts, terminal command, phone access and safer defaults**

- 🚧 **Port Conflict Resolver**: Shows which process took your app's port, spots servers left behind by closed terminals, and frees the port. Leftovers go in one click; anything else asks first.
- ⌨️ **Terminal command**: `appmap list`, `appmap kill <port>` and `appmap open <port>`, with `--json` for scripts. Run `npm link` once to install it.
- 📱 **Open on Your Phone**: A QR code opens any app that accepts network connections on a phone.
- 🔒 **Passcode for other devices**: Phones and other computers now enter a passcode before they can see or stop anything. Requests from other websites are refused, and text from scanned apps can no longer run as code in the dashboard.
- 🛡️ **Saved data is protected**: A damaged data file is kept instead of being replaced with an empty one, and a crash while saving cannot leave half a file.
- 🧬 **App identity**: A project on two ports no longer reports constant port shifts, and a new app on a reused port no longer inherits the old one's name, notes and star.
- 📡 **Fewer requests to your apps**: Every 30 seconds while a dashboard is open instead of every 4, and none to apps that already answered when no dashboard is open.
- 🐛 **More fixes**: HTTPS, IPv6-only and slow dev servers are recognized. Linux CPU is measured live. Custom apps can be edited and removed. The header, cards and table fit on phones.
- 📄 **License**: `package.json` and the README now say GPL-3.0, matching the `LICENSE` file.

**Upgrading from v1.3.0**

- Opening AppMap by its network address now asks for a passcode, even on the same computer. Find it in the **Host** menu at `http://localhost:10000`.
- Scripts that call AppMap's API from another machine get a `401` until they sign in.
- A reverse proxy on the same computer must send `X-Forwarded-For` or keep the original `Host`.
- The first start moves saved notes to the app they belong to, and first writes a copy to `app-map-data.backup.json`.

---

## 🏷️ Release Notes (v1.3.0)

**Service Watchdog** — AppMap now tells you when something went down instead of waiting to be asked:
- 🔔 **Arm any service**: Click the bell on a Navigator row, or watch a port that isn't up yet from the bell panel in the header.
- 🧬 **Fingerprint-first matching**: Watches bind to the app's fingerprint by default, so a dev server hopping `5173 → 5174` is still the same service and never raises a false alarm. Port and process-name matching are available too.
- ⏳ **Grace window**: A target must be missing for N consecutive scans (default 2) before the alarm trips, so an ordinary restart stays quiet.
- 🚨 **Alarm surfaces**: A red banner listing every down service with how long it has been gone, a shaking bell with a count badge, a browser notification and a short synthesized tone — all fired on the **status transition only**, never on every 4-second tick.
- 🟢 **Self-clearing**: The alarm disappears, and chimes a recovery tone, as soon as the service is listening again.
- 🔕 **Mute or remove** individual watches; alarm state is in-memory only, so restarting AppMap never resurrects a stale alarm.

---

## 🏷️ Release Notes (v1.2.0)

**Skins & Visual Smoothing** — six complete themes driven by one token set:
- 🎨 **Four New Skins**: **Nord Arctic** (muted slate, low contrast), **Synthwave** (indigo with magenta/cyan bloom), **Matrix** (phosphor-green terminal with CRT scanlines), and **Solarized** (warm paper), joining the original **Cyber Obsidian** and **Daylight**.
- 🧭 **Skin Picker**: Dropdown in the header with live palette swatches, keyboard dismissal and per-browser persistence, replacing the old two-state light/dark toggle.
- 🖌️ **Fully Tokenized Canvas**: The radar's orbital rings, node hues, sweep beam, laser targeting, grid and labels now read the active skin's tokens instead of hardcoded hex values, so every skin repaints the whole radar.
- 🧱 **Shared Light Chrome**: Light-background skins share one `.is-light` layer, so adding another light skin is a palette block rather than 50 overrides.
- 🌊 **Motion Smoothing**: Telemetry bars ease to their new width instead of snapping each tick, skin swaps cross-fade, Navigator rows settle on re-sort, and scrollbars are themed. All of it collapses under `prefers-reduced-motion`.
- 🐛 **Fixes**: Inactive category counts were white-on-white in light themes; the Matrix Table PID column wrapped once the resource columns landed.

---

## 🏷️ Release Notes (v1.1.0)

**Resource Telemetry & Docked Navigator** — AppMap now answers *"what is eating my machine?"* without leaving the dashboard:
- 🔥 **Cross-Platform Process Telemetry**: CPU %, RAM (RSS), share of host memory and uptime per listening process, collected in a single batched OS pass on macOS, Linux and Windows.
- 📈 **Rolling Sparklines**: A bounded 15-sample in-memory history per PID, drawn as inline SVG trends in cards, table rows, radar tooltips and the inspector. Nothing volatile touches `app-map-data.json`.
- 🧭 **Docked App & Process Navigator**: Collapsible radar sidebar listing every app with process name, PID, port and live CPU/RAM bars, sortable by `CPU ↓` / `RAM ↓` / `Port ↑` / `Name`, with bidirectional hover and lock sync against the canvas.
- 🎯 **Radial Thermal Arcs**: Each radar node wears an outer CPU arc and inner RAM arc that shift emerald → amber → rose with load; the pinned tooltip is now clamped inside the canvas.
- 📊 **Host Summary**: RAM in use vs. total, load average against core count, and PID-deduplicated CPU/RAM totals across all tracked processes. macOS memory is read from `vm_stat` reclaimable pages instead of `os.freemem()`, which reports ~99% used on an idle Mac.
- 🧊 **Flicker-Free Updates**: Telemetry ticks patch values, bar widths and sparklines in place; re-sorting pauses while the cursor is over the Navigator or Matrix Table.
- 🔎 **Search by Process**: The global search bar (`/`) now also matches process name and command line.

---

## 🏷️ Release Notes (v1.0.0)

**Initial Official Release** — The visual localhost command center for developers:
- 🌌 **Radar Galaxy Canvas**: Orbital visualization of localhost services with live radar sweep and status halos.
- 💻 **Full Cross-Platform Support**: Works seamlessly on **macOS**, **Linux** and **Windows** without native binary dependencies.
- 🔄 **Port-Shift Detection**: Resilient application fingerprinting that preserves your notes, tags, custom icons, and favorite status when dev servers change ports.
- ⭐ **Reactive Favorites System**: Instant star toggling with dedicated filter tab and golden radar halos.
- 🎨 **Visual Identity & Icon Customization**: Auto-extraction of favicons and inline SVG data URIs, local disk asset serving (`/api/app-icon/:port`), plus an interactive 1-click emoji palette.
- ⚡ **Real-Time Live SSE**: Zero-refresh instant synchronization across multiple browser windows.
- 🛡️ **Graceful & Force Process Termination**: Stop stuck dev servers directly from the dashboard.
