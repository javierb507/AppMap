# AppMap — TODO

Next features, ordered. Full reasoning for each sits in [ROADMAP.md](ROADMAP.md).

*Last updated: 2026-11-28 · current release: v1.3.0*

---

## Done

- [x] **Cross-platform process telemetry** — CPU %, RAM, host RAM share, uptime · `v1.1.0`
- [x] **Docked App & Process Navigator** — sortable, hover-paused, radar-synced · `v1.1.0`
- [x] **Six skins + motion smoothing** — tokenized radar canvas · `v1.2.0`
- [x] **Service Watchdog alarms** — fingerprint matching, grace window, banner, notification, chime · `v1.3.0`

---

## Next up

### 1. Fix Linux CPU sampling — *small, blocks #2*

`ps -o %cpu` on Linux is a **lifetime average** (cumulative CPU time ÷ elapsed), so a process that spiked ten minutes ago reads near zero. macOS and Windows are already accurate.

- [ ] Add `time=` to the existing `ps -o` column list in `lib/platform.js` (no new subprocess)
- [ ] Keep a `posixCpuSamples` map, mirroring the existing `winCpuSamples` delta logic
- [ ] Fall back to `%cpu` on the first sample, before a delta exists
- [ ] Extend `test/telemetry.test.js` with the cumulative-CPU parser (`[dd-]hh:mm:ss` and macOS `mmm:ss.ss`)

**Why first:** ~25 lines, and Resource Threshold Alerts are half-broken on Linux without it.

---

### 2. Resource Threshold Alerts — *small*

Alarm when a process crosses a CPU or RAM threshold, reusing the watchdog's alarm channel.

- [ ] Per-app rules in the store: `{ metric, operator, value, consecutiveSamples }`
- [ ] Evaluate against the existing 15-sample ring buffer in `lib/scanner.js` — require N consecutive breaches so a single spike cannot cry wolf
- [ ] Emit through the existing `watchdog_changed` SSE event so banner, notification and chime are shared
- [ ] Conservative defaults, or a webpack build trips every rule
- [ ] Threshold editor in the Process Inspector modal

**Depends on:** #1 for Linux correctness.

---

### 3. Uptime & Flap History — *small*

A crash-looping dev server looks healthy in a point-in-time scan — it is up every time you look.

- [ ] In-memory transition log keyed by fingerprint, same bounded-buffer pattern as telemetry history
- [ ] Restart count and time since last restart per app
- [ ] Flap warning when a service restarts more than N times in a window
- [ ] Surface in the Navigator row and Process Inspector

**Note:** session-only by design (no disk thrash), and resolution is capped by the scan interval — a crash-and-restart inside one 4-second tick stays invisible. Makes the watchdog smarter: a service that flaps is more interesting than one merely down.

---

### 4. Workspace Profiles — *medium*

- [ ] Save the current set of running services as a named workspace
- [ ] Show which members are up and which are missing on reopen
- [ ] Arm the watchdog for a whole workspace in one click
- [ ] Migration path for the new `app-map-data.json` schema

**Scope line to hold:** AppMap *shows* what is missing, it does not start anything. Launching processes is an explicit non-goal — crossing it turns a read-only dashboard into a process manager with a much larger blast radius.

**Only worth it if** you juggle more than two projects; otherwise favorites already cover this.

---

## Situational — pick by whether you actually hit the problem

### 5. Port Conflict Detective — *small*

- [ ] Conflict card when searching a busy port: owning process, cwd, Git branch, uptime
- [ ] *Free this port* button reusing the existing kill flow
- [ ] Flag duplicates, e.g. two checkouts of one project both wanting `:3000`

Mostly presentation over data AppMap already collects. Skip unless `EADDRINUSE` is a weekly annoyance.

### 6. Health Endpoint Probes — *small*

- [ ] Per-app health path (`/healthz` instead of `/`), with expected status and optional body substring
- [ ] Status history that can express *degraded but listening*, which the current binary up/down cannot

Adds a second HTTP request per configured app per scan. Only earns its place if you run services with real health endpoints.

---

## Known limitations carried forward

- [ ] **Matrix skin flattens category hues** — every ring sits in the green band by design, so Web / API / AI rings lose their colour distinction. Accepted trade-off; revisit only if it annoys in daily use.
- [ ] **Watchdog cannot pulse a down node on the radar** — a service that is down has no node by construction. Alarm surfaces are the banner, bell and Navigator badge instead.
- [ ] **Browser notifications need a tab open** — they only fire while AppMap is loaded somewhere. A true background notifier would need a service worker or a native host process; out of scope for a zero-dependency dashboard.

## Housekeeping

- [ ] Decide where `concepts_brief.md` and `design_draft.md` belong — `docs/` or out of the repo (currently untracked in the root)
- [ ] `gitea` remote is behind `github`; push or retire it
