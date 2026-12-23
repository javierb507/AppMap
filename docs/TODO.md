# AppMap — TODO

Next features, ordered. Full reasoning for each sits in [ROADMAP.md](ROADMAP.md).

*Last updated: 2026-12-23 · current release: v1.4.0*

---

## Done

- [x] **Cross-platform process telemetry** — CPU %, RAM, host RAM share, uptime · `v1.1.0`
- [x] **Docked App & Process Navigator** — sortable, hover-paused, radar-synced · `v1.1.0`
- [x] **Six skins + motion smoothing** — tokenized radar canvas · `v1.2.0`
- [x] **Service Watchdog alarms** — fingerprint matching, grace window, banner, notification, chime · `v1.3.0`
- [x] **Linux CPU sampling** — measured between scans instead of averaged over the process lifetime · `v1.4.0`
- [x] **Port Conflict Resolver** — conflicts, leftover servers, free a port and confirm it stays free · `v1.4.0`
- [x] **Terminal command** — `appmap list`, `kill` and `open` (Raycast / Alfred extension not started) · `v1.4.0`
- [x] **Open on Your Phone** — QR code with the app's network address · `v1.4.0`

---

## Next up

### 1. Resource Threshold Alerts — *small*

Alarm when a process crosses a CPU or RAM threshold, reusing the watchdog's alarm channel.

- [ ] Per-app rules in the store: `{ metric, operator, value, consecutiveSamples }`
- [ ] Evaluate against the existing 15-sample ring buffer in `lib/scanner.js` — require N consecutive breaches so a single spike cannot cry wolf
- [ ] Emit through the existing `watchdog_changed` SSE event so banner, notification and chime are shared
- [ ] Conservative defaults, or a webpack build trips every rule
- [ ] Threshold editor in the Process Inspector modal

---

### 2. Uptime & Flap History — *small*

A crash-looping dev server looks healthy in a point-in-time scan — it is up every time you look.

- [ ] In-memory transition log keyed by fingerprint, same bounded-buffer pattern as telemetry history
- [ ] Restart count and time since last restart per app
- [ ] Flap warning when a service restarts more than N times in a window
- [ ] Surface in the Navigator row and Process Inspector

**Note:** session-only by design (no disk thrash), and resolution is capped by the scan interval — a crash-and-restart inside one 4-second tick stays invisible. Makes the watchdog smarter: a service that flaps is more interesting than one merely down.

---

### 3. Workspace Profiles — *medium*

- [ ] Save the current set of running services as a named workspace
- [ ] Show which members are up and which are missing on reopen
- [ ] Arm the watchdog for a whole workspace in one click
- [ ] Migration path for the new `app-map-data.json` schema

**Scope line to hold:** AppMap *shows* what is missing, it does not start anything. Launching processes is an explicit non-goal — crossing it turns a read-only dashboard into a process manager with a much larger blast radius.

**Only worth it if** you juggle more than two projects; otherwise favorites already cover this.

---

## Situational — pick by whether you actually hit the problem

### 4. Health Endpoint Probes — *small*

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
