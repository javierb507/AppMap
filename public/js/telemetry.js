/**
 * AppMap: Shared Telemetry Presentation Helpers
 * Centralizes heat tiers, formatting, heat bars and SVG sparklines so the
 * Navigator, Radar tooltip, Cards, Table and Inspector render identically.
 */
const Telemetry = {
  // CPU % is single-core relative (can exceed 100 on multi-core); bars clamp at 100.
  cpuTier(cpu) {
    const v = Number(cpu) || 0;
    if (v >= 70) return 'hot';
    if (v >= 25) return 'warm';
    return 'cool';
  },

  memTier(mb) {
    const v = Number(mb) || 0;
    if (v >= 1024) return 'hot';
    if (v >= 300) return 'warm';
    return 'cool';
  },

  // Worst of CPU and RAM tiers (used for radar arcs and row accents)
  loadTier(app) {
    const order = { cool: 0, warm: 1, hot: 2 };
    const c = this.cpuTier(app?.cpuPercent);
    const m = this.memTier(app?.memoryMb);
    return order[c] >= order[m] ? c : m;
  },

  tierColor(tier) {
    if (tier === 'hot') return '#f43f5e';
    if (tier === 'warm') return '#f59e0b';
    return '#10b981';
  },

  hasMetrics(app) {
    return Boolean(app && app.pid && !app.isManual);
  },

  formatCpu(cpu) {
    const v = Number(cpu) || 0;
    return `${v < 10 ? v.toFixed(1) : Math.round(v)}%`;
  },

  formatMem(mb) {
    const v = Number(mb) || 0;
    if (v >= 1024) return `${(v / 1024).toFixed(2)} GB`;
    return `${v < 10 ? v.toFixed(1) : Math.round(v)} MB`;
  },

  startedTitle(app) {
    if (app.uptimeSec == null) return 'Start time unknown';
    const started = new Date(Date.now() - app.uptimeSec * 1000);
    return `Started ${started.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
  },

  cpuBarPct(cpu) {
    return Math.max(0, Math.min(100, Number(cpu) || 0));
  },

  // RAM bar scaled so 2 GB fills the bar (dev servers rarely exceed this)
  memBarPct(mb) {
    return Math.max(0, Math.min(100, ((Number(mb) || 0) / 2048) * 100));
  },

  sparklinePoints(values, width = 64, height = 18) {
    const arr = (values || []).map(v => Number(v) || 0);
    if (arr.length < 2) return '';
    const max = Math.max(...arr, 1);
    const step = width / (arr.length - 1);
    return arr.map((v, i) => {
      const x = (i * step).toFixed(1);
      const y = (height - 1 - (v / max) * (height - 2)).toFixed(1);
      return `${x},${y}`;
    }).join(' ');
  },

  sparklineSvg(values, color, width = 64, height = 18, kind = 'cpu') {
    const pts = this.sparklinePoints(values, width, height);
    return `<svg class="tm-spark" data-tm="spark-${kind}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>
    </svg>`;
  },

  /** Compact metric row: label, bar, value. Elements are tagged for in-place patching. */
  barHtml(kind, app) {
    const isCpu = kind === 'cpu';
    const value = isCpu ? app.cpuPercent : app.memoryMb;
    const tier = isCpu ? this.cpuTier(value) : this.memTier(value);
    const pct = isCpu ? this.cpuBarPct(value) : this.memBarPct(value);
    const label = isCpu ? this.formatCpu(value) : this.formatMem(value);
    return `<div class="tm-bar-row">
      <span class="tm-bar-label">${isCpu ? 'CPU' : 'RAM'}</span>
      <span class="tm-bar"><span class="tm-bar-fill tier-${tier}" data-tm="${kind}-bar" style="width:${pct}%"></span></span>
      <span class="tm-bar-val tier-text-${tier}" data-tm="${kind}-val">${label}</span>
    </div>`;
  },

  /** Full telemetry strip used by cards and tooltips. */
  stripHtml(app, { sparkWidth = 64, bare = false } = {}) {
    if (!this.hasMetrics(app)) {
      return `<div class="tm-strip tm-empty">${app?.isManual ? 'Manual entry • no process metrics' : 'No process metrics available'}</div>`;
    }
    const cpuColor = this.tierColor(this.cpuTier(app.cpuPercent));
    const memColor = this.tierColor(this.memTier(app.memoryMb));
    return `<div class="tm-strip" ${bare ? '' : `data-telemetry-port="${app.port}"`}>
      <div class="tm-strip-bars">
        ${this.barHtml('cpu', app)}
        ${this.barHtml('mem', app)}
      </div>
      <div class="tm-strip-side">
        ${this.sparklineSvg(app.history?.cpu, cpuColor, sparkWidth, 16, 'cpu')}
        ${this.sparklineSvg(app.history?.memoryMb, memColor, sparkWidth, 16, 'mem')}
      </div>
      <div class="tm-uptime" title="${this.startedTitle(app)}" data-tm="uptime">⏱ ${app.uptimeLabel || '—'}</div>
    </div>`;
  },

  /**
   * Patch all telemetry elements for the given apps inside a root element
   * without rebuilding the DOM (preserves scroll, hover and focus).
   */
  patch(root, apps) {
    if (!root || !apps) return;
    const byPort = new Map(apps.map(a => [String(a.port), a]));
    root.querySelectorAll('[data-telemetry-port]').forEach(el => {
      const app = byPort.get(el.getAttribute('data-telemetry-port'));
      if (!app) return;
      const set = (sel, fn) => el.querySelectorAll(`[data-tm="${sel}"]`).forEach(fn);
      set('latency', n => { n.textContent = app.latencyMs ? `${app.latencyMs}ms` : '-'; });
      if (!this.hasMetrics(app)) return;
      const cpuTier = this.cpuTier(app.cpuPercent);
      const memTier = this.memTier(app.memoryMb);

      set('cpu-bar', n => { n.style.width = `${this.cpuBarPct(app.cpuPercent)}%`; n.className = `tm-bar-fill tier-${cpuTier}`; });
      set('mem-bar', n => { n.style.width = `${this.memBarPct(app.memoryMb)}%`; n.className = `tm-bar-fill tier-${memTier}`; });
      set('cpu-val', n => { n.textContent = this.formatCpu(app.cpuPercent); n.className = n.className.replace(/tier-text-\w+/, `tier-text-${cpuTier}`); });
      set('mem-val', n => { n.textContent = this.formatMem(app.memoryMb); n.className = n.className.replace(/tier-text-\w+/, `tier-text-${memTier}`); });
      set('uptime', n => { n.textContent = n.textContent.startsWith('⏱') ? `⏱ ${app.uptimeLabel || '—'}` : (app.uptimeLabel || '—'); });
      set('spark-cpu', n => {
        const line = n.querySelector('polyline');
        if (line) { line.setAttribute('points', this.sparklinePoints(app.history?.cpu, +n.getAttribute('width'), +n.getAttribute('height'))); line.setAttribute('stroke', this.tierColor(cpuTier)); }
      });
      set('spark-mem', n => {
        const line = n.querySelector('polyline');
        if (line) { line.setAttribute('points', this.sparklinePoints(app.history?.memoryMb, +n.getAttribute('width'), +n.getAttribute('height'))); line.setAttribute('stroke', this.tierColor(memTier)); }
      });
      const tierEl = el.matches('[data-load-tier]') ? el : el.closest('[data-load-tier]');
      if (tierEl) tierEl.setAttribute('data-load-tier', this.loadTier(app));
    });
  },

  escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[m]);
  }
};

window.Telemetry = Telemetry;
