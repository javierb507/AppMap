# AppMap — Delivered & Proposed

*Status as of v1.2.0 — 2026-11-28*

---

## Part 1 — Delivered

### v1.1.0 · Live Process Resource Telemetry & Docked Navigator

| Area | What shipped |
|---|---|
| `lib/platform.js` | `getProcessMetrics()` — per-process CPU %, RAM (RSS), share of host RAM, uptime. One batched `ps` pass on macOS/Linux; one `Get-CimInstance Win32_Process` call on Windows with `KernelModeTime`/`UserModeTime` deltas. `LC_ALL=C` forced so decimal separators are locale-stable. |
| `lib/platform.js` | `getHostResources()` — host RAM, CPU cores, load average, PID-deduplicated totals across tracked processes. macOS memory comes from `vm_stat` reclaimable pages because `os.freemem()` reports ~99% used on an idle Mac. |
| `lib/scanner.js` | Bounded 15-sample in-memory history per PID, pruned every scan. Never written to `app-map-data.json`. |
| `server.js` | Telemetry pushed over SSE on every scan tick while clients are connected, with a `topologyChanged` flag. |
| `public/js/telemetry.js` | Shared heat tiers, formatters, heat bars, SVG sparklines, and in-place `[data-telemetry-port]` patching. |
| `public/js/navigator.js` | Docked App & Process Navigator: sort pills (CPU / RAM / Port / Name), hover-paused re-sorting, bidirectional hover and lock sync with the radar. |
| `public/js/radar.js` | Radial CPU/RAM thermal arcs per node, tooltip clamped inside the canvas, `ResizeObserver` for sidebar resizing. |
| Cards / Table / Modal | Resource strips, sortable CPU / RAM / Uptime columns, live trend sparklines in the Process Inspector. |
| Search | Global search now also matches process name and command line. |
| Polling | Client HTTP polling pauses while the SSE stream is connected. |

### v1.2.0 · Skins & Visual Smoothing

| Area | What shipped |
|---|---|
| `public/css/skins.css` | Four new skins — **Nord Arctic**, **Synthwave**, **Matrix**, **Solarized** — joining **Cyber Obsidian** and **Daylight**. |
| Skin picker | Header dropdown with live palette swatches, `Escape` to dismiss, per-browser persistence. Replaces the old two-state toggle. |
| Canvas tokenization | Orbital ring hues, node colors, sweep beam, laser, grid and labels read the active skin's tokens instead of hardcoded hex, so every skin repaints the whole radar. |
| Light family | All light-background skins share one `.is-light` layer; adding another light skin is now a palette block, not ~50 overrides. |
| Motion | Telemetry bars ease to their new width instead of snapping, skin swaps cross-fade, Navigator rows settle on re-sort, themed scrollbars. All collapse under `prefers-reduced-motion`. |
| Fixes | Inactive category counts were white-on-white in light themes; Matrix Table PID column wrapped once the resource columns landed. |

### Known limitations

- **Linux CPU % is a lifetime average.** `ps -o %cpu` on Linux reports cumulative CPU time ÷ elapsed time, so a process that spiked ten minutes ago reads near zero. macOS (`%cpu` is a ~1-minute decaying average) and Windows (delta-based) are accurate. Fix is the same delta trick already used on Windows: add `time=` to the existing `ps` columns and keep a per-PID sample map. ~25 lines, zero extra subprocess spawns.
- **Matrix skin flattens category hues.** Every ring sits in the green band by design, so Web / API / AI rings lose their colour distinction.

---

## Part 2 — Proposed for review

Six candidates, ordered by how much they lean on what v1.1.0 already built. Each lists what it costs and what could go wrong, so you can cut rather than commit.

---

### 1. Service Watchdog Alarms ⭐ *(your request)*

**The problem.** You only notice a dev server died when a request fails. AppMap already knows the moment a port stops listening — it just does not tell you.

**What it does.** Mark any app, port or process name as *watched*. When a watched target is absent from a scan, AppMap raises an alarm: a persistent red banner, the node pulsing on the radar, a browser notification, and an optional sound. The alarm clears itself when the service returns, and the Navigator grows a "Down" section pinned to the top.

Watching a **process name** rather than a port matters: a Vite server that hops `5173 → 5174` should not fire a false alarm, and the existing fingerprinting already handles that.

| | |
|---|---|
| **Effort** | Medium — ~1 day. New `watchlist` array in `app-map-data.json`, absence detection in `lib/scanner.js`, a new SSE event, alarm UI. |
| **Builds on** | Existing fingerprinting, SSE, store. No new OS calls. |
| **Risks** | Browser notifications need user permission and only fire while a tab is open. Needs a grace period (2–3 scans) or every restart fires a false alarm. Alarm state must be ephemeral, not persisted, or stale alarms survive restarts. |
| **Verdict** | **Worth it.** The highest-value item here and the natural next step after telemetry. |

---

### 2. Resource Threshold Alerts

**The problem.** v1.1.0 shows you a runaway process — but only if you are looking at the dashboard.

**What it does.** Per-app rules: *CPU above 80% for 3 consecutive samples* or *RAM above 2 GB*. Breaching a rule flags the row, raises the same alarm channel as the watchdog, and offers a one-click kill. The 15-sample ring buffer already in `lib/scanner.js` is exactly the data needed — consecutive-sample logic prevents a single spike from crying wolf.

| | |
|---|---|
| **Effort** | Small — ~half a day if it reuses the watchdog's alarm channel. |
| **Builds on** | The telemetry history buffer, verbatim. |
| **Risks** | Useless on Linux until the CPU sampling limitation above is fixed. Defaults must be conservative or a webpack build will trip every rule. |
| **Verdict** | **Worth it, but ship it after #1** so both share one alarm surface. Fix Linux CPU first or the feature is half-broken on Linux. |

---

### 3. Port Conflict Detective — shipped

**The problem.** `EADDRINUSE` tells you the port is taken. It does not tell you by what, from which folder, or on which branch.

**What it does.** A search for a busy port surfaces a conflict card: the owning process, its working directory, its Git branch, how long it has been running — and a *Free this port* button. Also flags your own duplicates, e.g. two checkouts of the same project both wanting `:3000`.

| | |
|---|---|
| **Effort** | Small — ~half a day. The data is already collected; this is presentation plus a reuse of the existing kill flow. |
| **Builds on** | Scanner, cwd/Git detection, `lib/actions.js` kill. |
| **Risks** | Mostly a UI affordance over things AppMap already shows. Real value depends on whether you actually hit port conflicts often. |
| **Verdict** | **Cheap. Judgement call** — if `EADDRINUSE` is not a weekly annoyance for you, skip it. |

---

### 4. Workspace Profiles

**The problem.** "Project X needs the API, the worker, the Vite server and Ollama." Right now you keep that list in your head.

**What it does.** Save the current set of running services as a named workspace. Reopen it later and AppMap shows which members are up and which are missing, with the missing ones listed explicitly. Pairs naturally with #1: arm the watchdog for a whole workspace in one click.

Note the scope line: AppMap **shows** what is missing, it does not start anything. Launching processes is an explicit non-goal in the current design, and crossing that line turns a read-only dashboard into a process manager with a much larger blast radius.

| | |
|---|---|
| **Effort** | Medium — ~1 day. New store schema, workspace switcher UI, membership diffing. |
| **Builds on** | Fingerprinting, store, favorites. |
| **Risks** | Schema addition to `app-map-data.json` — needs a migration path. Real risk of scope creep toward "start my stack", which is a different product. |
| **Verdict** | **Worth it if you juggle more than two projects.** Otherwise favorites already cover it. |

---

### 5. Uptime & Flap History

**The problem.** A crash-looping dev server looks identical to a healthy one in a point-in-time scan — it is up every time you look.

**What it does.** Per-port timeline of up/down transitions for the current session: restart count, time since last restart, and a flap warning when a service restarts more than N times in a window. Catches nodemon loops and OOM-kill cycles that are otherwise invisible.

| | |
|---|---|
| **Effort** | Small — ~half a day. In-memory transition log keyed by fingerprint, same bounded-buffer pattern as telemetry history. |
| **Builds on** | Existing fingerprinting and the ring-buffer pattern. |
| **Risks** | Session-only by design (same reasoning as telemetry: no disk thrash), so it resets when AppMap restarts. Detection resolution is capped by the scan interval — a crash-and-restart inside one 4-second tick is invisible. |
| **Verdict** | **Good value for the cost**, and it makes #1 smarter: a service that flaps is more interesting than one that is merely down. |

---

### 6. Health Endpoint Probes

**The problem.** AppMap probes `/`. An API whose `/` returns 200 while `/healthz` returns 503 looks perfectly healthy.

**What it does.** Per-app configurable health path, with optional expected status and a response-body substring match. Status history shows degraded-but-listening services, which the current binary up/down cannot express.

| | |
|---|---|
| **Effort** | Small — ~half a day. `lib/prober.js` already does HTTP probing; this adds a path field and a match rule. |
| **Builds on** | Prober, edit modal, store. |
| **Risks** | Per-app config that most apps will never set — it only earns its place if you actually run services with real health endpoints. Adds a second HTTP request per configured app per scan. |
| **Verdict** | **Only if you run services with health endpoints.** Otherwise it is configuration nobody fills in. |

---

### Suggested order

1. **Service Watchdog Alarms** — build the alarm channel once, properly.
2. **Fix Linux CPU sampling** — small, and #2 depends on it.
3. **Resource Threshold Alerts** — reuses #1's surface.
4. **Uptime & Flap History** — makes #1 smarter.
5. **Workspace Profiles** — only if multi-project juggling is a real pain.
6. **Port Conflict Detective** / **Health Endpoint Probes** — both cheap, both situational. Pick by whether you actually hit those problems.

Items 1–4 are one coherent theme: *AppMap tells you when something is wrong instead of waiting to be asked.* Items 5–6 are separate bets and can be dropped without weakening the rest.
