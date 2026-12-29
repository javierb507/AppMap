/**
 * AppMap: Docked App & Process Navigator (Radar sidebar)
 * Lists every filtered app with name, process name, PID, port, uptime and live
 * CPU/RAM bars. Driven by the global search/filters (appState.filteredApps).
 *
 * Interaction contract:
 *   - Hover row      -> highlight node on radar (laser beam), no pin
 *   - Click row      -> pin node on radar + open its tooltip (no new tab)
 *   - ↗ button       -> open the app in a new tab
 *   - Click on radar -> scroll to + highlight matching row
 * Live telemetry ticks patch rows in place; re-sorting is paused while hovered.
 */
class ProcessNavigator {
  constructor(listId) {
    this.list = document.getElementById(listId);
    this.panel = document.getElementById('radarNavigator');
    this.sortKey = localStorage.getItem('appmap_nav_sort') || 'cpu';
    this.collapsed = localStorage.getItem('appmap_nav_collapsed') === '1';
    this.isHovering = false;
    this.pendingResort = false;
    this.apps = [];
    this.renderedOrder = '';
    this.activePort = null;
    this.init();
  }

  init() {
    if (!this.list) return;

    document.querySelectorAll('#navSortPills .nav-sort-pill').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-sort') === this.sortKey);
      btn.addEventListener('click', () => {
        this.sortKey = btn.getAttribute('data-sort');
        localStorage.setItem('appmap_nav_sort', this.sortKey);
        document.querySelectorAll('#navSortPills .nav-sort-pill').forEach(b => b.classList.toggle('active', b === btn));
        this.render(this.apps, true);
      });
    });

    document.getElementById('navCollapseBtn')?.addEventListener('click', () => this.setCollapsed(!this.collapsed));
    this.setCollapsed(this.collapsed, false);

    this.list.addEventListener('mouseenter', () => { this.isHovering = true; });
    this.list.addEventListener('mouseleave', () => {
      this.isHovering = false;
      window.radar?.setExternalHover(null);
      if (this.pendingResort) {
        this.pendingResort = false;
        this.render(this.apps, true);
      }
    });

    // Event delegation: survives in-place patches and re-renders
    this.list.addEventListener('mouseover', (e) => {
      const row = e.target.closest('.nav-row');
      if (row) window.radar?.setExternalHover(Number(row.dataset.port));
    });

    this.list.addEventListener('click', (e) => {
      const row = e.target.closest('.nav-row');
      if (!row) return;
      const port = Number(row.dataset.port);
      const app = window.appState?.getAppById(row.dataset.id);
      if (!app) return;

      const action = e.target.closest('[data-nav-action]')?.getAttribute('data-nav-action');
      if (action === 'open') {
        e.stopPropagation();
        window.radar?.openAppUrl(app);
        return;
      }
      if (action === 'edit') {
        e.stopPropagation();
        window.modal?.openEditModal(app);
        return;
      }
      if (action === 'watch') {
        e.stopPropagation();
        window.watchdog?.toggleForApp(app);
        return;
      }
      if (action === 'kill') {
        e.stopPropagation();
        window.modal?.openKillModal({ pid: app.pid, port: app.port, name: app.title, cwd: app.cwd });
        return;
      }

      window.radar?.pinByPort(port);
      this.highlight(port, false);
    });
  }

  setCollapsed(collapsed, persist = true) {
    this.collapsed = collapsed;
    if (persist) localStorage.setItem('appmap_nav_collapsed', collapsed ? '1' : '0');
    this.panel?.classList.toggle('collapsed', collapsed);
    const btn = document.getElementById('navCollapseBtn');
    if (btn) {
      btn.textContent = collapsed ? '⟨' : '⟩';
      btn.title = collapsed ? 'Show App & Process Navigator' : 'Collapse Navigator';
    }
  }

  /** Then favorites are not kept on top: the first row is the oldest or newest of all. */
  get isByStart() {
    return this.sortKey === 'oldest' || this.sortKey === 'newest';
  }

  sortApps(apps) {
    const key = this.sortKey;
    if (this.isByStart) return [...apps].sort((a, b) => compareByStart(a, b, key === 'newest'));
    return [...apps].sort((a, b) => {
      if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
      if (a.isSelf !== b.isSelf) return a.isSelf ? 1 : -1; // hub last
      if (key === 'cpu') return (b.cpuPercent || 0) - (a.cpuPercent || 0) || a.port - b.port;
      if (key === 'mem') return (b.memoryMb || 0) - (a.memoryMb || 0) || a.port - b.port;
      if (key === 'name') return (a.title || '').localeCompare(b.title || '');
      return a.port - b.port;
    });
  }

  render(apps, force = false) {
    if (!this.list) return;
    this.apps = apps || [];

    const countEl = document.getElementById('navCount');
    if (countEl) countEl.textContent = this.apps.length;

    if (this.apps.length === 0) {
      this.list.innerHTML = `<div class="nav-empty">No apps match the current filters.</div>`;
      this.renderedOrder = '';
      return;
    }

    const sorted = this.sortApps(this.apps);
    const order = sorted.map(a =>
      `${a.port}:${a.pid}:${a.title}:${a.nameLabel}:${a.isFavorite}:${a.customIcon || ''}:${window.watchdog?.isWatched(a) ? 'w' : ''}`
    ).join('|');

    // Same rows in the same order -> patch telemetry only
    if (!force && order === this.renderedOrder) {
      Telemetry.patch(this.list, this.apps);
      return;
    }

    // Order changed only because metrics moved while the user is hovering -> defer
    const sameSet = order.split('|').sort().join('|') === this.renderedOrder.split('|').sort().join('|');
    if (!force && this.isHovering && sameSet) {
      this.pendingResort = true;
      Telemetry.patch(this.list, this.apps);
      return;
    }

    const scrollTop = this.list.scrollTop;
    const rows = (list) => list.map(app => this.rowHtml(app)).join('');
    const favorites = sorted.filter(a => a.isFavorite);
    const others = sorted.filter(a => !a.isFavorite);
    this.list.innerHTML = !this.isByStart && favorites.length && others.length
      ? `<h3 class="nav-heading is-favorites">Favorites</h3>${rows(favorites)}<h3 class="nav-heading">Other apps</h3>${rows(others)}`
      : rows(sorted);
    this.list.scrollTop = scrollTop;
    this.renderedOrder = order;
    if (this.activePort) this.highlight(this.activePort, false);
  }

  iconHtml(app) {
    if (app.customIcon) {
      if (/^(http|\/|data:)/.test(app.customIcon)) return `<img src="${Telemetry.escapeHtml(app.customIcon)}" alt="">`;
      return `<span>${Telemetry.escapeHtml(app.customIcon)}</span>`;
    }
    if (app.favicon) {
      const src = (app.favicon.startsWith('data:') || app.favicon.startsWith('/api/app-icon/'))
        ? app.favicon
        : `/api/favicon-proxy?url=${encodeURIComponent(app.favicon)}`;
      return `<img src="${Telemetry.escapeHtml(src)}" alt="" onerror="this.replaceWith(document.createTextNode('${window.cards?.getFrameworkIcon(app.framework, app.processName) || '🌐'}'))">`;
    }
    return `<span>${window.cards?.getFrameworkIcon(app.framework, app.processName) || '🌐'}</span>`;
  }

  rowHtml(app) {
    const e = Telemetry.escapeHtml;
    const hasM = Telemetry.hasMetrics(app);
    const tier = hasM ? Telemetry.loadTier(app) : 'none';
    const proc = app.isManual ? 'Manual entry' : `${e(app.processName || 'process')}${app.pid ? ` • PID ${app.pid}` : ''}`;
    const statusDot = app.isHttp ? (app.status === 200 ? 'ok' : 'warn') : (app.isRawTcp ? 'tcp' : (app.isOnline ? 'warn' : 'off'));
    const watched = Boolean(window.watchdog?.isWatched(app));

    const metrics = hasM ? `
      <div class="nav-metrics" data-telemetry-port="${app.port}">
        ${Telemetry.barHtml('cpu', app)}
        ${Telemetry.barHtml('mem', app)}
        <div class="nav-meta-line">
          <span class="nav-uptime" title="${Telemetry.startedTitle(app)}">⏱ <span data-tm="uptime">${app.uptimeLabel || '—'}</span></span>
          ${Telemetry.sparklineSvg(app.history?.cpu, Telemetry.tierColor(Telemetry.cpuTier(app.cpuPercent)), 70, 14, 'cpu')}
        </div>
      </div>` : `<div class="nav-metrics nav-metrics-empty">${app.isManual ? 'No process metrics (manual)' : 'Metrics unavailable'}</div>`;

    return `
      <div class="nav-row ${app.isSelf ? 'is-hub' : ''} ${app.isFavorite ? 'is-favorite' : ''}" data-port="${app.port}" data-id="${e(app.id)}" data-load-tier="${tier}" title="${e(app.title)} — ${e(app.command || '')}">
        <div class="nav-row-head">
          <div class="nav-icon">${this.iconHtml(app)}</div>
          <div class="nav-ident">
            <div class="nav-title">
              <span class="nav-status-dot ${statusDot}"></span>
              <span class="nav-title-text">${e(app.title)}</span>
              ${app.isFavorite ? '<span class="nav-fav">★</span>' : ''}
              ${watched ? '<span class="nav-watch-badge" title="Watched by the alarm">🔔</span>' : ''}
              ${app.isSelf ? '<span class="nav-hub-badge">HUB</span>' : ''}
            </div>
            <div class="nav-kind">
              <span>${e(describeApp(app))}</span>
              ${app.nameLabel ? `<span class="name-label" title="Another app has the same name">${e(app.nameLabel)}</span>` : ''}
            </div>
            <div class="nav-proc">${proc}</div>
          </div>
          <span class="nav-port">:${app.port}</span>
        </div>
        ${metrics}
        <div class="nav-actions">
          <button class="nav-act" data-nav-action="open" title="Open in new tab">↗ Open</button>
          <button class="nav-act ${watched ? 'nav-act-watched' : ''}" data-nav-action="watch" title="${watched ? 'Stop watching this service' : 'Alarm me when this stops listening'}">${watched ? '🔔' : '🔕'}</button>
          <button class="nav-act" data-nav-action="edit" title="Inspect / Edit">✏️</button>
          ${!app.isSelf && app.pid ? `<button class="nav-act nav-act-danger" data-nav-action="kill" title="Kill PID ${app.pid}">✕</button>` : ''}
        </div>
      </div>`;
  }

  /** Highlight a row; optionally scroll it into view (used when clicking on the radar). */
  highlight(port, scroll = true) {
    this.activePort = port ? Number(port) : null;
    this.list?.querySelectorAll('.nav-row').forEach(r => {
      r.classList.toggle('active', Number(r.dataset.port) === this.activePort);
    });
    if (scroll && this.activePort) {
      const row = this.list?.querySelector(`.nav-row[data-port="${this.activePort}"]`);
      row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  renderHostSummary(host) {
    if (!host) return;
    const el = document.getElementById('navHostSummary');
    if (!el) return;
    const memTier = host.hostMemoryUsagePercent >= 90 ? 'hot' : host.hostMemoryUsagePercent >= 70 ? 'warm' : 'cool';
    const loadPct = Math.min(100, (host.loadAvg1m / Math.max(1, host.cpuCores)) * 100);
    const loadTier = loadPct >= 85 ? 'hot' : loadPct >= 50 ? 'warm' : 'cool';
    el.innerHTML = `
      <div class="nav-host-row" title="Host RAM in use (all processes)">
        <span class="nav-host-label">Host RAM</span>
        <span class="tm-bar"><span class="tm-bar-fill tier-${memTier}" style="width:${host.hostMemoryUsagePercent}%"></span></span>
        <span class="nav-host-val">${(host.hostUsedMemoryMb / 1024).toFixed(1)} / ${host.hostTotalMemoryGb} GB</span>
      </div>
      <div class="nav-host-row" title="1-minute load average relative to ${host.cpuCores} cores">
        <span class="nav-host-label">Host Load</span>
        <span class="tm-bar"><span class="tm-bar-fill tier-${loadTier}" style="width:${loadPct}%"></span></span>
        <span class="nav-host-val">${host.loadAvg1m} / ${host.cpuCores} cores</span>
      </div>
      <div class="nav-host-tracked" title="Sum across listening processes (each PID counted once)">
        Tracked: <strong>${Telemetry.formatCpu(host.trackedCpuPercent)}</strong> CPU •
        <strong>${Telemetry.formatMem(host.trackedMemoryMb)}</strong> RAM •
        ${host.trackedProcessCount} processes
      </div>`;
  }
}

window.ProcessNavigator = ProcessNavigator;
