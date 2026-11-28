/**
 * AppMap: Service Watchdog UI
 *
 * Arms watches on running services, shows an alarm banner when a watched
 * service stops listening, and fires a browser notification plus an optional
 * tone on the transition only (never on every telemetry tick).
 *
 * A down service has no radar node by definition — it is gone from the scan —
 * so the alarm surfaces are the banner, the watch panel and the Navigator
 * badge on services that are still up.
 */
class WatchdogPanel {
  constructor() {
    this.entries = [];
    this.downCount = 0;
    this.dismissedIds = new Set(); // banner dismissals, cleared when a watch recovers
    this.audioCtx = null;
    this.init();
  }

  init() {
    const bell = document.getElementById('watchBellBtn');
    const panel = document.getElementById('watchPanel');
    if (!bell || !panel) return;

    bell.addEventListener('click', (e) => {
      e.stopPropagation();
      panel.classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!panel.classList.contains('hidden') && !e.target.closest('#watchPickerWrap')) {
        panel.classList.add('hidden');
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') panel.classList.add('hidden');
    });

    panel.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-watch-action]');
      if (!btn) return;
      const id = btn.dataset.watchId;
      const action = btn.dataset.watchAction;
      if (action === 'remove') this.removeWatch(id);
      if (action === 'toggle') this.toggleWatch(id, btn.dataset.enabled !== 'true');
    });

    document.getElementById('watchAddForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('watchAddPort');
      const port = Number(input.value);
      if (!port || port < 1 || port > 65535) {
        window.ui?.showToast('Enter a port between 1 and 65535', 'error');
        return;
      }
      this.addWatch({ matchType: 'port', value: port, label: `Port ${port}` });
      input.value = '';
    });

    document.getElementById('alarmBanner')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-watch-action]');
      if (!btn) return;
      if (btn.dataset.watchAction === 'dismiss') {
        this.dismissedIds.add(btn.dataset.watchId);
        this.renderBanner();
      }
      if (btn.dataset.watchAction === 'remove') this.removeWatch(btn.dataset.watchId);
    });
  }

  // -- server calls ---------------------------------------------------------

  async addWatch({ matchType, value, label }) {
    try {
      const res = await fetch('/api/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchType, value, label })
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Failed to arm watch');
      this.apply(data);
      this.requestNotificationPermission();
      window.ui?.showToast(`🔔 Watching ${label}`, 'success');
    } catch (err) {
      window.ui?.showToast(err.message, 'error');
    }
  }

  async removeWatch(id) {
    try {
      const res = await fetch(`/api/watchlist/${id}`, { method: 'DELETE' });
      this.apply(await res.json());
      window.ui?.showToast('Watch removed', 'info');
    } catch (err) {
      window.ui?.showToast(err.message, 'error');
    }
  }

  async toggleWatch(id, enabled) {
    try {
      const res = await fetch(`/api/watchlist/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled })
      });
      this.apply(await res.json());
    } catch (err) {
      window.ui?.showToast(err.message, 'error');
    }
  }

  /** Arm or disarm whichever watch covers this app (used by the row bell). */
  toggleForApp(app) {
    const existing = this.findForApp(app);
    if (existing) return this.removeWatch(existing.id);

    // Prefer fingerprint so a port hop doesn't raise a false alarm
    if (app.fingerprint) {
      return this.addWatch({ matchType: 'fingerprint', value: app.fingerprint, label: app.title });
    }
    return this.addWatch({ matchType: 'port', value: app.port, label: app.title || `Port ${app.port}` });
  }

  findForApp(app) {
    if (!app) return null;
    return this.entries.find(e =>
      (e.matchType === 'fingerprint' && app.fingerprint && e.value === app.fingerprint) ||
      (e.matchType === 'port' && Number(e.value) === Number(app.port)) ||
      (e.matchType === 'process' && app.processName &&
        String(e.value).toLowerCase() === app.processName.toLowerCase())
    ) || null;
  }

  isWatched(app) {
    return Boolean(this.findForApp(app));
  }

  // -- state ----------------------------------------------------------------

  apply(payload) {
    if (!payload || !Array.isArray(payload.entries)) return;

    // Only the armed set affects the app views; status changes just repaint here
    const prevKey = this.entries.map(e => `${e.matchType}:${e.value}:${e.enabled}`).join('|');
    this.entries = payload.entries;
    this.downCount = payload.downCount || 0;
    const nextKey = this.entries.map(e => `${e.matchType}:${e.value}:${e.enabled}`).join('|');

    // Once a watch recovers, a later outage should raise the banner again
    for (const e of this.entries) {
      if (e.status !== 'down') this.dismissedIds.delete(e.id);
    }

    this.renderBell();
    this.renderPanel();
    this.renderBanner();
    if (prevKey !== nextKey) window.appState?.applyFiltersAndRender();
  }

  /** Status flips pushed over SSE — notify and chime here, nowhere else. */
  handleTransitions(payload) {
    if (!payload) return;
    if (Array.isArray(payload.entries)) this.apply(payload);

    for (const t of (payload.transitions || [])) {
      if (t.to === 'down') {
        this.notify(`🔴 ${t.label} is down`, `No process is listening for ${t.matchType} ${t.value}.`);
        this.chime('down');
        window.ui?.showToast(`🔴 ${t.label} stopped listening`, 'error');
      } else if (t.to === 'up' && t.from === 'down') {
        this.notify(`🟢 ${t.label} recovered`, 'The service is listening again.');
        this.chime('up');
        window.ui?.showToast(`🟢 ${t.label} is back`, 'success');
      }
    }
  }

  // -- alerting -------------------------------------------------------------

  requestNotificationPermission() {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  }

  notify(title, body) {
    if (window.appState?.settings?.alarmNotifications === false) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      new Notification(title, { body, tag: 'appmap-watchdog', icon: '/favicon.ico' });
    } catch (_) { /* notifications can throw in some embedded contexts */ }
  }

  /** Short synthesized tone — avoids shipping an audio asset. */
  chime(kind) {
    if (window.appState?.settings?.alarmSound === false) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.audioCtx = this.audioCtx || new Ctx();
      if (this.audioCtx.state === 'suspended') this.audioCtx.resume();

      const now = this.audioCtx.currentTime;
      const notes = kind === 'down' ? [660, 440] : [520, 780];
      notes.forEach((freq, i) => {
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, now + i * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.16 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.16 + 0.15);
        osc.connect(gain).connect(this.audioCtx.destination);
        osc.start(now + i * 0.16);
        osc.stop(now + i * 0.16 + 0.16);
      });
    } catch (_) { /* autoplay policy may block until the user interacts */ }
  }

  // -- rendering ------------------------------------------------------------

  renderBell() {
    const badge = document.getElementById('watchBellCount');
    const bell = document.getElementById('watchBellBtn');
    if (badge) {
      badge.textContent = this.entries.length;
      badge.classList.toggle('hidden', this.entries.length === 0);
    }
    bell?.classList.toggle('has-alarm', this.downCount > 0);
    bell?.setAttribute('title', this.downCount > 0
      ? `${this.downCount} watched service${this.downCount > 1 ? 's' : ''} down`
      : `${this.entries.length} service(s) watched`);
  }

  renderPanel() {
    const list = document.getElementById('watchList');
    if (!list) return;
    const e = (s) => window.Telemetry ? Telemetry.escapeHtml(s) : String(s ?? '');

    if (this.entries.length === 0) {
      list.innerHTML = `<div class="watch-empty">Nothing watched yet. Click the 🔔 on any app to get alarmed when it stops listening.</div>`;
      return;
    }

    list.innerHTML = this.entries.map(w => `
      <div class="watch-item status-${w.status}">
        <span class="watch-dot" title="${w.status}"></span>
        <div class="watch-item-text">
          <div class="watch-item-name">${e(w.label)}</div>
          <div class="watch-item-meta">
            ${e(w.matchType)}: <code>${e(w.value)}</code>
            ${w.currentPort ? ` • live on :${w.currentPort}` : ''}
            ${w.status === 'down' && w.lastSeen ? ` • last seen ${this.ago(w.lastSeen)}` : ''}
          </div>
        </div>
        <button class="watch-btn" data-watch-action="toggle" data-watch-id="${w.id}" data-enabled="${w.enabled}"
                title="${w.enabled ? 'Mute this watch' : 'Unmute this watch'}">${w.enabled ? '🔔' : '🔕'}</button>
        <button class="watch-btn watch-btn-danger" data-watch-action="remove" data-watch-id="${w.id}" title="Stop watching">✕</button>
      </div>`).join('');
  }

  renderBanner() {
    const banner = document.getElementById('alarmBanner');
    if (!banner) return;
    const e = (s) => window.Telemetry ? Telemetry.escapeHtml(s) : String(s ?? '');

    const down = this.entries.filter(w => w.status === 'down' && !this.dismissedIds.has(w.id));
    if (down.length === 0) {
      banner.classList.add('hidden');
      banner.innerHTML = '';
      return;
    }

    banner.classList.remove('hidden');
    banner.innerHTML = `
      <span class="alarm-icon">🔴</span>
      <span class="alarm-title">${down.length} watched service${down.length > 1 ? 's' : ''} down</span>
      <div class="alarm-items">
        ${down.map(w => `
          <span class="alarm-item">
            <strong>${e(w.label)}</strong>
            <span class="alarm-item-meta">${e(w.matchType)} ${e(w.value)}${w.lastSeen ? ` • last seen ${this.ago(w.lastSeen)}` : ''}</span>
            <button class="alarm-item-btn" data-watch-action="dismiss" data-watch-id="${w.id}" title="Hide until it recovers">Hide</button>
            <button class="alarm-item-btn" data-watch-action="remove" data-watch-id="${w.id}" title="Stop watching">Stop watching</button>
          </span>`).join('')}
      </div>`;
  }

  ago(iso) {
    const secs = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (secs < 60) return `${secs}s ago`;
    if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
    if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
    return `${Math.floor(secs / 86400)}d ago`;
  }
}

window.WatchdogPanel = WatchdogPanel;
