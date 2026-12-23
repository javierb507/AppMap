# 🌐 AppMap • Localhost Command Center & Port Radar

> **Stop the localhost chaos. Find every running app instantly.**  
> The ultimate visual command center designed for modern multi-project development and vibe coding — never lose track of a dev port again.

[![Release v1.3.0](https://img.shields.io/badge/release-v1.3.0-3b82f6?style=flat-square)](https://github.com/javierb507/AppMap/releases/tag/v1.3.0)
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
- 📱 **Open on Your Phone**: Scan a QR code to open any app on a real phone, with no IP address to look up or type.
- 🔥 **Live Resource Telemetry**: Per-process CPU %, RAM (RSS), share of host memory and process uptime on every view — no more jumping to `htop`, Activity Monitor or Task Manager to find the runaway dev server.
- 🧭 **Docked App & Process Navigator**: A sortable sidebar next to the radar listing every app with its process name, PID, port and live CPU/RAM heat bars — click a row to lock its node on the radar.
- 🎨 **Six Skins**: Cyber Obsidian, Nord Arctic, Synthwave, Matrix, Daylight and Solarized — every surface, heat bar and radar node retints from one token set.
- 🌟 **Star Your Daily Drivers**: Pin key apps as favorites with glowing celestial halos on the radar and dedicated 1-click filtering.
- 🛠️ **1-Click Actions**: Open apps in browser, reveal project folders in Finder/Explorer, and gracefully terminate zombie processes with one click.
- 🌍 **True Multiplatform**: Zero native dependencies — runs identically on **macOS**, **Linux**, and **Windows** on fixed port **`http://localhost:10000`**.

---

## 📸 Screenshots & Visual Showcase

### 🌌 Radar Galaxy View & Docked Navigator
*Real-time orbital canvas mapping local services by port bands — rotating radar sweep, live latency pings, star halos for favorites, radial CPU/RAM thermal arcs on every node, and the docked App & Process Navigator listing each app with its process name, PID, uptime and live resource bars.*

![Radar Galaxy View](docs/images/radar-galaxy-view.png)

---

### 🔥 Live Resource Telemetry & Target Lock
*Sort the Navigator by `CPU ↓` or `RAM ↓` to surface the heaviest process instantly, then click its row to lock the node on the radar and open its action card with live CPU/RAM bars, uptime and 15-sample trend sparklines.*

![App & Process Navigator with live telemetry](docs/images/radar-navigator-telemetry.png)

---

### ⭐ Developer Cards & Favorites Filter
*Glassmorphic cards with responsive latency badges, framework chips, project paths, 1-click launch, and reactive star pinning with dedicated Favorites isolation.*

![Favorites Filtered Cards View](docs/images/favorites-cards-view.png)

---

### 🎨 App Icon & Visual Identity Picker
*Custom visual identity manager with 1-click emoji palette, custom image/SVG URLs, live icon preview, automatic disk/web favicon detection, and a System & Process Inspector showing live CPU, memory, host RAM share, uptime and resource trends.*

![App Icon Picker Dialog](docs/images/edit-modal-icons.png)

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
  - 1-click **sort pills**: `CPU ↓`, `RAM ↓`, `Port ↑`, `Name` — the heaviest process jumps to the top.
  - Bidirectional sync with the canvas: hover a row to aim the laser beam at its node, click to lock the node and open its action card, click a node to scroll its row into view.
  - Row re-sorting **pauses while your cursor is over the list**, so a click target never jumps away on the next telemetry tick.
  - Driven by the same global search bar (`/`) and filters as the rest of the dashboard — one source of truth, no second search box.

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
  - Check any port from the 🚧 menu, e.g. after `EADDRINUSE` stopped a server from starting.
  - AppMap will not stop itself, Docker and similar container tools, or macOS AirPlay (port 5000), and explains what to do instead.

- ⌨️ **Terminal Command**:
  - `appmap list`, `appmap kill <port>` and `appmap open <port>` do the everyday jobs without leaving the terminal. See [Terminal command](#terminal-command).

- 📱 **Open on Your Phone**:
  - The phone button on cards, table rows and the radar card shows a QR code with the app's address on your network, and copies that address.
  - If the computer has several addresses (Wi-Fi, cable, VPN), pick which one to use. A custom host from the **Host** menu comes first, and a custom URL such as an ngrok tunnel is used as saved.
  - If an app only accepts connections from this computer, AppMap says so and shows how to start it for your network. The code appears once it has restarted.
  - Codes are drawn in your browser. No address is sent to an outside service.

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

- `list` shows the same apps as the dashboard. Add `--all` for system and desktop services, or `--json` for scripts and launchers.
- `kill` says what it found and asks before stopping it, except for a leftover server whose terminal has closed. It refuses the same things as the dashboard. `--yes` skips the question, and `--force` ends a process that ignores a normal stop.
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
├── package.json          # Project metadata and start scripts (v1.1.0)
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
│   ├── store.js          # Persistent JSON store manager (port-shift, favorites, watchlist)
│   ├── watchdog.js       # Service watchdog: watch matching, grace window, alarm state
│   ├── conflicts.js      # Leftover servers and which app lost its port to which process
│   ├── reclaim.js        # Looks up what holds a port and frees it
│   ├── cli.js            # What `appmap list`, `kill` and `open` do
│   ├── identity.js       # Which stored app each port belongs to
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
    │   └── skins.css     # Six skin palettes, skin picker, motion smoothing
    └── js/
        ├── app.js        # State manager, reactive favorites, and SSE live listener
        ├── telemetry.js  # Shared heat tiers, formatters, bars, sparklines, in-place patching
        ├── watchdog.js   # Watch arming, alarm banner, notifications and chime
        ├── ports.js      # Port conflict banner, port check and free dialogs
        ├── navigator.js  # Docked App & Process Navigator sidebar
        ├── radar.js      # Interactive HTML5 Canvas radar galaxy with star halos
        ├── cards.js      # Developer cards grid renderer with port-shift badges
        ├── table.js      # Matrix table inspector renderer
        ├── modal.js      # Edit metadata, custom emoji palette & process kill dialogs
        └── ui.js         # Search, category filters, keyboard shortcuts ('/'), toasts
```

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
