/**
 * AppMap: Matrix Table Renderer
 * High-density tabular view with sorting and quick process actions.
 */

class TableRenderer {
  constructor(tableBodyId) {
    this.tbody = document.getElementById(tableBodyId);
    this.sortKey = 'port';
    this.sortAsc = true;
    this.renderedSignature = '';
    this.isHovering = false;
    this.pendingApps = null;
    this.initSortHeaders();

    // Pause live re-sorting while the pointer is over the table so rows don't jump under the cursor
    const table = document.getElementById('matrixTable');
    table?.addEventListener('mouseenter', () => { this.isHovering = true; });
    table?.addEventListener('mouseleave', () => {
      this.isHovering = false;
      if (this.pendingApps) {
        const apps = this.pendingApps;
        this.pendingApps = null;
        this.render(apps);
      }
    });
  }

  initSortHeaders() {
    document.querySelectorAll('.matrix-table th.sortable').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort');
        if (this.sortKey === key) {
          this.sortAsc = !this.sortAsc;
        } else {
          this.sortKey = key;
          // Resource columns default to highest first, stars to favorites first
          this.sortAsc = !['cpuPercent', 'memoryMb', 'uptimeSec', 'isFavorite'].includes(key);
        }

        // Update header UI indicators
        document.querySelectorAll('.matrix-table th.sortable').forEach(h => {
          h.textContent = h.textContent.replace(/ [▲▼]/g, '');
        });
        th.textContent += this.sortAsc ? ' ▲' : ' ▼';

        this.renderedSignature = '';
        this.pendingApps = null;
        window.appState.applyFiltersAndRender();
      });
    });
  }

  sortApps(apps) {
    if (this.sortKey === 'uptimeSec') return [...apps].sort((a, b) => compareByStart(a, b, this.sortAsc));
    return [...apps].sort((a, b) => {
      let valA = a[this.sortKey];
      let valB = b[this.sortKey];

      if (this.sortKey === 'latency') {
        valA = a.latencyMs || 9999;
        valB = b.latencyMs || 9999;
      }
      if (['cpuPercent', 'memoryMb'].includes(this.sortKey)) {
        valA = Number(valA) || 0;
        valB = Number(valB) || 0;
      }

      if (typeof valA === 'string' || typeof valB === 'string') {
        valA = String(valA ?? '');
        valB = String(valB ?? '');
        return this.sortAsc ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      return this.sortAsc ? ((valA || 0) - (valB || 0)) : ((valB || 0) - (valA || 0));
    });
  }

  render(apps) {
    if (!this.tbody) return;

    if (!apps || apps.length === 0) {
      this.tbody.innerHTML = `<tr><td colspan="15" style="text-align:center; padding: 2.5rem; color: var(--text-dim);">No applications match current filters.</td></tr>`;
      this.renderedSignature = '';
      return;
    }

    const sorted = this.sortApps(apps);
    const signature = sorted.map(a => `${a.port}:${a.pid}:${a.title}:${a.nameLabel}:${a.description}:${a.isFavorite}:${a.customIcon || ''}:${a.status}:${a.isOnline}:${a.isRawTcp}:${a.category}:${a.git?.branch || ''}`).join('|')
      + `#${window.appState?.settings?.hostMode}:${window.appState?.settings?.customHost}`;

    if (signature === this.renderedSignature) {
      Telemetry.patch(this.tbody, apps);
      return;
    }

    // Only the order changed (live metrics) while hovering -> patch values, re-sort later
    const sameSet = signature.split('#')[0].split('|').sort().join('|') === this.renderedSignature.split('#')[0].split('|').sort().join('|');
    if (this.isHovering && sameSet && this.renderedSignature) {
      this.pendingApps = apps;
      Telemetry.patch(this.tbody, apps);
      return;
    }
    this.renderedSignature = signature;

    this.tbody.innerHTML = sorted.map(app => {
      const isSelf = app.isSelf;
      const isFav = app.isFavorite;
      const targetUrl = window.appState ? window.appState.getAppTargetUrl(app) : (app.customUrl || `http://localhost:${app.port}`);

      let statusBadge = `<span class="status-badge offline">Offline</span>`;
      if (app.isHttp) {
        if (app.status === 200) {
          statusBadge = `<span class="status-badge online-200">200 OK</span>`;
        } else {
          statusBadge = `<span class="status-badge online-warn">${app.status}</span>`;
        }
      } else if (app.isRawTcp) {
        statusBadge = `<span class="status-badge raw-tcp">TCP</span>`;
      } else if (app.isOnline) {
        statusBadge = `<span class="status-badge online-warn" title="${this.escapeHtml(app.statusText)}">Slow</span>`;
      }

      // Scope Binding Badge
      const scopeBadge = app.isNetworkExposed ? `
        <span class="binding-badge badge-lan" title="Bound to ${this.escapeHtml(app.bindingLabel || '0.0.0.0')}: Accessible from any device on your LAN">
          🌐 LAN
        </span>
      ` : `
        <span class="binding-badge badge-local" title="Bound to ${this.escapeHtml(app.bindingLabel || '127.0.0.1')}: Strictly local loopback on host machine">
          🔒 Local
        </span>
      `;

      // Icon resolution
      let iconHtml = '';
      if (app.customIcon) {
        if (app.customIcon.startsWith('http') || app.customIcon.startsWith('/') || app.customIcon.startsWith('data:')) {
          iconHtml = `<img src="${this.escapeHtml(app.customIcon)}" style="width:16px; height:16px; object-fit:contain; vertical-align:middle; margin-right:6px;" alt="">`;
        } else {
          iconHtml = `<span style="margin-right:6px; font-size:1.1rem; vertical-align:middle;">${this.escapeHtml(app.customIcon)}</span>`;
        }
      } else if (app.favicon) {
        const src = (app.favicon.startsWith('data:') || app.favicon.startsWith('/api/app-icon/')) 
          ? app.favicon 
          : `/api/favicon-proxy?url=${encodeURIComponent(app.favicon)}`;
        iconHtml = `<img src="${this.escapeHtml(src)}" style="width:16px; height:16px; object-fit:contain; vertical-align:middle; margin-right:6px;" onerror="this.style.display='none';" alt="">`;
      }

      const portShiftHtml = (app.hasPortChanged && app.previousPort) 
        ? `<span class="port-shift-badge" style="font-size:0.6rem; padding:0.1rem 0.35rem; margin-left:4px;" title="${this.escapeHtml(app.portChangedText || '')}">⟵ :${app.previousPort}</span>` 
        : '';

      const hasM = Telemetry.hasMetrics(app);
      const cpuCell = hasM ? `
          <div class="td-tm-spark">
            <div style="flex:1">${Telemetry.barHtml('cpu', app)}</div>
            ${Telemetry.sparklineSvg(app.history?.cpu, Telemetry.tierColor(Telemetry.cpuTier(app.cpuPercent)), 40, 14, 'cpu')}
          </div>` : '-';
      const memCell = hasM ? Telemetry.barHtml('mem', app) : '-';

      return `
        <tr class="${isFav ? 'is-favorite' : ''}" data-port="${app.port}" data-telemetry-port="${app.port}">
          <td class="td-fav">
            <button class="btn-fav-star ${isFav ? 'active' : ''}" data-table-fav="${app.port}" data-table-fp="${this.escapeHtml(app.fingerprint || '')}" title="${isFav ? 'Remove from favorites' : 'Add to favorites'}">
              ${isFav ? '★' : '☆'}
            </button>
          </td>
          <td>${statusBadge}</td>
          <td class="td-port">:${app.port}${portShiftHtml}</td>
          <td>${scopeBadge}</td>
          <td class="td-app" title="${this.escapeHtml(app.title)}">
            ${iconHtml}
            <span style="font-weight:700;">${this.escapeHtml(app.title)}</span>
            ${app.nameLabel ? `<span class="name-label" title="Another app has the same name">${this.escapeHtml(app.nameLabel)}</span>` : ''}
            ${isSelf ? '<span class="brand-badge" style="font-size:0.65rem; margin-left:4px;">Hub</span>' : ''}
            ${app.description ? `<div class="td-app-note">${this.escapeHtml(app.description)}</div>` : ''}
          </td>
          <td><span class="framework-badge">${this.escapeHtml(app.framework || app.processName || '-')}</span></td>
          <td class="code-font" style="color:var(--neon-green);" data-tm="latency">${app.latencyMs ? `${app.latencyMs}ms` : '-'}</td>
          <td class="td-tm">${cpuCell}</td>
          <td class="td-tm">${memCell}</td>
          <td class="code-font" style="color:var(--text-muted); white-space:nowrap;">${hasM ? `<span data-tm="uptime" title="${Telemetry.startedTitle(app)}">${app.uptimeLabel || '—'}</span>` : '-'}</td>
          <td class="code-font" title="${this.escapeHtml(app.processName || '')}">${app.pid || (app.isManual ? 'Manual' : '-')}</td>
          <td class="td-cwd" title="${this.escapeHtml(app.cwd || '')}">
            ${app.cwd ? `<span class="code-font">${this.escapeHtml(app.cwdBasename || app.cwd)}</span>` : '-'}
          </td>
          <td>
            ${app.git ? `<span class="meta-chip git-chip" style="font-size:0.7rem;"> ${this.escapeHtml(app.git.branch)}</span>` : '-'}
          </td>
          <td><span class="meta-chip" style="font-size:0.7rem;">${this.escapeHtml(String(app.category || '').toUpperCase())}</span></td>
          <td class="td-actions"><div class="td-actions-row">
            <a href="${this.escapeHtml(targetUrl)}" target="_blank" class="btn-open-app" title="Launch ${this.escapeHtml(targetUrl)}" style="padding:0.25rem 0.5rem; font-size:0.75rem;">Open ↗</a>
            ${PhoneDialog.buttonHtml(app, 'btn-card-action btn-phone-compact')}
            <button class="btn-card-action" style="padding:0.25rem 0.5rem;" data-table-edit="${this.escapeHtml(app.id)}" title="Edit metadata">✏️</button>
            ${!isSelf && app.pid ? `
              <button class="btn-card-action btn-kill" style="padding:0.25rem 0.5rem;" data-table-kill="${app.pid}" data-table-port="${app.port}" data-table-name="${this.escapeHtml(app.title)}" data-table-cwd="${this.escapeHtml(app.cwd || '')}" title="Kill Process">💀</button>
            ` : ''}
          </div></td>
        </tr>
      `;
    }).join('');

    this.attachEvents();
  }

  attachEvents() {
    this.tbody.querySelectorAll('[data-table-fav]').forEach(el => {
      el.addEventListener('click', (e) => {
        const port = el.getAttribute('data-table-fav');
        const fp = el.getAttribute('data-table-fp');
        window.appState.toggleFavorite(port, fp);
      });
    });

    this.tbody.querySelectorAll('[data-table-edit]').forEach(el => {
      el.addEventListener('click', (e) => {
        const app = window.appState.getAppById(el.getAttribute('data-table-edit'));
        if (app && window.modal) {
          window.modal.openEditModal(app);
        }
      });
    });

    this.tbody.querySelectorAll('[data-table-kill]').forEach(el => {
      el.addEventListener('click', (e) => {
        const pid = el.getAttribute('data-table-kill');
        const port = el.getAttribute('data-table-port');
        const name = el.getAttribute('data-table-name');
        const cwd = el.getAttribute('data-table-cwd');
        if (window.modal) {
          window.modal.openKillModal({ pid, port, name, cwd });
        }
      });
    });
  }

  escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[m]);
  }
}

window.TableRenderer = TableRenderer;
