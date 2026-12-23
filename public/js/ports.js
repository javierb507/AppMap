/**
 * AppMap: Port Conflict Resolver UI
 *
 * Shows which apps lost their port and which leftover servers still hold one,
 * checks any port on request, and frees it. A leftover has no terminal of its
 * own any more, so one click stops it; anything else is confirmed first.
 */
class PortResolver {
  constructor() {
    this.conflicts = [];  // apps with a portConflict
    this.leftovers = [];  // leftover servers that nobody is waiting for
    this.apps = [];
    this.hidden = new Set(JSON.parse(localStorage.getItem('appmap_hidden_conflicts') || '[]'));
    this.rendered = '';
    this.isBusy = false;

    this.panel = document.getElementById('portsPanel');
    this.banner = document.getElementById('conflictBanner');
    this.dialog = document.getElementById('portModal');
    this.init();
  }

  init() {
    const button = document.getElementById('portsBtn');
    const togglePanel = (open) => {
      this.panel.classList.toggle('hidden', !open);
      button.setAttribute('aria-expanded', String(open));
    };
    button.addEventListener('click', () => togglePanel(this.panel.classList.contains('hidden')));
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#portsPickerWrap')) togglePanel(false);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') togglePanel(false); });

    // Cards are re-rendered often, so one listener serves every "free" button
    document.addEventListener('click', (e) => {
      const free = e.target.closest('[data-free-port]');
      if (free) {
        togglePanel(false);
        this.resolve(Number(free.dataset.freePort));
      }
      const check = e.target.closest('[data-check-port]');
      if (check) {
        togglePanel(false);
        this.check(Number(check.dataset.checkPort));
      }
      const hide = e.target.closest('[data-hide-conflict]');
      if (hide) this.hide(hide.dataset.hideConflict);
    });

    const input = document.getElementById('portCheckInput');
    input.addEventListener('input', () => this.renderMatches([]));
    document.getElementById('portCheckForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      const isPort = /^\d+$/.test(text);
      const matches = isPort ? [] : findPortsByName(this.apps, text).matches;
      this.renderMatches(matches.length > 1 ? matches : []);
      if (isPort || matches.length === 1) {
        togglePanel(false);
        this.check(isPort ? Number(text) : matches[0].port);
      } else if (matches.length === 0) {
        window.ui?.showToast(`Nothing on this computer is called "${text}"`, 'danger');
      }
    });

    document.getElementById('closePortModalBtn').addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.dialog.close(); });
  }

  // -- state ----------------------------------------------------------------

  static keyOf(app) {
    return `${app.pid}:${app.portConflict.wantedPort}:${app.portConflict.holder.pid}`;
  }

  setApps(apps) {
    this.apps = apps;
    this.conflicts = apps.filter(a => a.portConflict);
    const blocking = new Set(this.conflicts.map(a => a.portConflict.wantedPort));
    this.leftovers = apps.filter(a => a.isLeftover && !blocking.has(a.port));

    const rendered = JSON.stringify([
      this.conflicts.map(a => [a.port, a.title, a.portConflict]),
      this.leftovers.map(a => [a.port, a.pid, a.title, a.uptimeLabel])
    ]);
    if (rendered === this.rendered) return;
    this.rendered = rendered;
    this.render();
  }

  hide(key) {
    // Keys hold process ids, so forget the ones that ended
    const current = new Set(this.conflicts.map(PortResolver.keyOf));
    this.hidden = new Set([...this.hidden, key].filter(k => current.has(k)));
    localStorage.setItem('appmap_hidden_conflicts', JSON.stringify([...this.hidden]));
    this.render();
  }

  // -- actions --------------------------------------------------------------

  async lookUp(port) {
    const res = await fetch(`/api/ports/${port}`);
    const data = await res.json();
    if (!data.success) throw new Error(data.error);
    return data;
  }

  /** Runs one action at a time and shows whatever goes wrong. */
  async run(action) {
    if (this.isBusy) return;
    this.isBusy = true;
    try {
      await action();
    } catch (err) {
      window.ui?.showToast(err.message, 'danger', 6000);
    } finally {
      this.isBusy = false;
    }
  }

  check(port) {
    return this.run(async () => {
      const { isFree, holders } = await this.lookUp(port);
      if (isFree) window.ui?.showToast(`Port ${port} is free`, 'success');
      else this.showHolders(port, holders);
    });
  }

  resolve(port) {
    return this.run(async () => {
      const { isFree, holders } = await this.lookUp(port);
      if (isFree) {
        window.ui?.showToast(`Port ${port} is already free`, 'success');
        await window.appState?.triggerRescan();
      } else if (holders.every(h => h.isLeftover && !h.blockedReason)) {
        await this.free(port, holders);
      } else {
        this.showHolders(port, holders);
      }
    });
  }

  async free(port, holders, force = false) {
    // Read before freeing: the next scan no longer lists this conflict
    const waiting = this.conflicts.find(a => a.portConflict.wantedPort === port);
    window.ui?.showToast(`Freeing port ${port}…`, 'info');
    const res = await fetch(`/api/ports/${port}/free`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pids: holders.map(h => h.pid), force })
    });
    const data = await res.json();
    if (data.success) this.showFreed(port, holders, waiting);
    else this.showFailure(port, holders, data);
  }

  // -- dialog ---------------------------------------------------------------

  /** buttons: [{ label, className, onClick }]; without onClick it only closes. */
  openDialog({ title, body, buttons }) {
    document.getElementById('portModalTitle').textContent = title;
    document.getElementById('portModalBody').innerHTML = body;
    document.getElementById('portModalFooter').replaceChildren(...buttons.map(({ label, className, onClick }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `btn ${className}`;
      button.textContent = label;
      button.addEventListener('click', () => {
        this.dialog.close();
        if (onClick) this.run(onClick);
      });
      return button;
    }));
    if (!this.dialog.open) this.dialog.showModal();
  }

  holderHtml(holder) {
    const e = Telemetry.escapeHtml;
    const rows = [
      ['App', holder.title],
      ['Process', holder.pid ? `${holder.processName} (PID ${holder.pid})` : 'Hidden from AppMap'],
      ['Folder', holder.cwd],
      ['Running for', holder.uptimeLabel],
      ['Started by', holder.isLeftover ? 'A terminal or editor that has closed' : null]
    ].filter(([, value]) => value);
    return `<div class="kill-process-card port-holder">
      ${rows.map(([k, v]) => `<div class="kill-info-row"><span class="k">${k}:</span> <span class="v">${e(v)}</span></div>`).join('')}
    </div>`;
  }

  showHolders(port, holders) {
    const blocked = holders.find(h => h.blockedReason);
    const cards = holders.map(h => this.holderHtml(h)).join('');
    if (blocked) {
      this.openDialog({
        title: `Port ${port} is in use`,
        body: `${cards}<p class="kill-warning-text">${Telemetry.escapeHtml(blocked.blockedReason)}</p>`,
        buttons: [{ label: 'Close', className: 'btn-secondary' }]
      });
      return;
    }
    const question = holders.every(h => h.isLeftover)
      ? 'This looks like a leftover server. Stop it to free the port?'
      : 'This process may still be in use. Stopping it can lose work it has not saved.';
    this.openDialog({
      title: `Port ${port} is in use`,
      body: `${cards}<p class="kill-warning-text">${question}</p>`,
      buttons: [
        { label: 'Cancel', className: 'btn-secondary' },
        { label: `Stop it and free ${port}`, className: 'btn-danger', onClick: () => this.free(port, holders) }
      ]
    });
  }

  showFailure(port, holders, { code, error }) {
    const buttons = [{ label: 'Close', className: 'btn-secondary' }];
    if (code === 'STILL_RUNNING') {
      buttons.push({ label: 'Force stop', className: 'btn-danger', onClick: () => this.free(port, holders, true) });
    }
    const hint = code === 'STILL_RUNNING' ? ' Force stop ends it at once, without letting it save anything.' : '';
    this.openDialog({
      title: `Port ${port} is not free yet`,
      body: `<p class="kill-warning-text">${Telemetry.escapeHtml(error + hint)}</p>`,
      buttons
    });
  }

  showFreed(port, holders, waiting) {
    const e = Telemetry.escapeHtml;
    const line = waiting ? waiting.restartLine : holders.find(h => h.restartLine)?.restartLine;
    const next = waiting
      ? `<strong>${e(waiting.title)}</strong> is still on port ${waiting.port}. Stop it in its terminal and start it again to move it back to ${port}.`
      : `Start your server again to use port ${port}.`;
    const folder = waiting ? waiting.cwd : holders[0].cwd;
    const where = line ? `<code class="port-command">${e(line)}</code>` : (folder ? `<p class="kill-warning-text">Folder: <code>${e(folder)}</code></p>` : '');

    const buttons = [{ label: 'Done', className: 'btn-secondary' }];
    // Browsers only allow copying on localhost and https pages
    if (line && navigator.clipboard) {
      buttons.push({
        label: 'Copy restart command',
        className: 'btn-primary',
        onClick: async () => {
          await navigator.clipboard.writeText(line);
          window.ui?.showToast('Restart command copied', 'success');
        }
      });
    }
    this.openDialog({ title: `✅ Port ${port} is free`, body: `<p class="kill-warning-text">${next}</p>${where}`, buttons });
  }

  // -- rendering ------------------------------------------------------------

  static describe(holder) {
    const kind = holder.isLeftover ? 'leftover ' : '';
    return `${kind}${holder.processName}, PID ${holder.pid}${holder.uptimeLabel ? `, up ${holder.uptimeLabel}` : ''}`;
  }

  freeButton(port, blockedReason, className) {
    return blockedReason
      ? `<button class="${className}" data-free-port="${port}">Why?</button>`
      : `<button class="${className}" data-free-port="${port}">Free ${port}</button>`;
  }

  render() {
    const e = Telemetry.escapeHtml;
    const total = this.conflicts.length + this.leftovers.length;

    const badge = document.getElementById('portsCount');
    badge.textContent = total;
    badge.classList.toggle('hidden', total === 0);
    document.getElementById('portsBtn').classList.toggle('has-conflict', this.conflicts.length > 0);

    document.getElementById('portsList').innerHTML = total === 0
      ? '<div class="watch-empty">No port conflicts or leftover servers.</div>'
      : [
        ...this.conflicts.map(a => {
          const { wantedPort, holder } = a.portConflict;
          return this.itemHtml(`${e(a.title)} wanted ${wantedPort}, got ${a.port}`,
            `Blocked by ${e(holder.title)} (${e(PortResolver.describe(holder))})`, wantedPort, holder.blockedReason);
        }),
        ...this.leftovers.map(a => this.itemHtml(`${e(a.title)} on ${a.port}`,
          `Its terminal has closed (${e(PortResolver.describe(a))})`, a.port, null))
      ].join('');

    const shown = this.conflicts.filter(a => !this.hidden.has(PortResolver.keyOf(a)));
    this.banner.classList.toggle('hidden', shown.length === 0);
    this.banner.innerHTML = shown.length === 0 ? '' : `
      <span class="alarm-title">⚠️ Port conflict</span>
      <div class="alarm-items">
        ${shown.map(a => {
    const { wantedPort, holder } = a.portConflict;
    return `<span class="alarm-item">
            <span>Port <strong>${wantedPort}</strong> is blocked by <strong>${e(holder.title)}</strong></span>
            <span class="alarm-item-meta">${e(PortResolver.describe(holder))}</span>
            <span><strong>${e(a.title)}</strong> moved to ${a.port}</span>
            ${this.freeButton(wantedPort, holder.blockedReason, 'alarm-item-btn conflict-free-btn')}
            <button class="alarm-item-btn" data-hide-conflict="${PortResolver.keyOf(a)}">Hide</button>
          </span>`;
  }).join('')}
      </div>`;
  }

  /** Several apps can share a name, so let the person pick one. */
  renderMatches(apps) {
    const e = Telemetry.escapeHtml;
    const list = document.getElementById('portMatches');
    list.classList.toggle('hidden', apps.length === 0);
    list.innerHTML = apps.map(a => this.rowHtml(`${e(a.title)} on ${a.port}`,
      e(a.pid ? PortResolver.describe(a) : a.processName),
      `<button type="button" class="alarm-item-btn" data-check-port="${a.port}">Check</button>`)).join('');
  }

  itemHtml(name, meta, port, blockedReason) {
    return this.rowHtml(name, meta, this.freeButton(port, blockedReason, 'alarm-item-btn conflict-free-btn'));
  }

  rowHtml(name, meta, button) {
    return `<div class="watch-item">
      <div class="watch-item-text">
        <div class="watch-item-name" title="${name}">${name}</div>
        <div class="watch-item-meta" title="${meta}">${meta}</div>
      </div>
      ${button}
    </div>`;
  }
}

window.PortResolver = PortResolver;
