/**
 * AppMap: Page Previews
 * Shows a small picture of each app's page on cards and on the radar card.
 * The server takes the pictures; this asks for those on screen and swaps them in place.
 */
class PagePreviews {
  constructor() {
    this.isAvailable = true;
    this.entries = {};          // app id -> { pid, takenAt }
    this.refreshing = new Set(); // app ids the user asked again for
    this.askedFor = '';
    this.askedAt = 0;
    this.button = document.getElementById('previewsBtn');
    this.button?.addEventListener('click', () => this.toggle());

    // Survives the re-renders of cards and radar card
    document.addEventListener('click', (e) => {
      const button = e.target.closest('[data-preview-refresh]');
      if (!button) return;
      e.preventDefault();
      const id = button.getAttribute('data-preview-refresh');
      this.refreshing.add(id);
      this.redraw();
      this.ask([id], true);
    });
  }

  get isOn() {
    return this.isAvailable && window.appState?.settings?.previews !== false;
  }

  async toggle() {
    if (!this.isAvailable) return;
    const previews = !this.isOn;
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ previews })
    }).catch(() => null);
    if (!res?.ok) return window.ui?.showToast('Could not change previews', 'danger');
    window.ui?.showToast(previews ? 'Page previews on' : 'Page previews off', 'info');
  }

  syncButton() {
    if (!this.button) return;
    this.button.classList.toggle('active', this.isOn);
    this.button.setAttribute('aria-pressed', String(this.isOn));
    this.button.disabled = !this.isAvailable;
    this.button.title = this.isAvailable
      ? 'Show a small picture of each page. AppMap opens the pages in a hidden browser to take them.'
      : 'Previews need Chrome, Edge, Brave or Chromium on the computer running AppMap';
  }

  /** Asks for pictures of the apps on screen. The server skips those that are recent. */
  want(apps) {
    this.syncButton();
    if (!this.isOn) this.askedFor = '';
    if (!this.isOn || document.hidden) return;
    const shown = apps.filter(a => a.hasPage);
    const key = shown.map(a => `${a.id}:${a.pid}:${a.status}:${a.customUrl}`).join('|');
    if (!key || (key === this.askedFor && Date.now() - this.askedAt < 60000)) return;
    this.askedFor = key;
    this.askedAt = Date.now();
    this.ask(shown.map(a => a.id));
  }

  async ask(ids, isForced = false) {
    try {
      const res = await fetch('/api/previews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, isForced })
      });
      if (res.ok) this.apply(await res.json(), false);
    } catch (_) { /* asked again within a minute */ }
  }

  /** @param isNews false for the answer to a request, which no picture has followed yet */
  apply({ isAvailable, previews }, isNews = true) {
    if (isNews) {
      for (const id of this.refreshing) {
        if (previews[id]?.triedAt !== this.entries[id]?.triedAt) this.refreshing.delete(id);
      }
    }
    const wasAvailable = this.isAvailable;
    this.isAvailable = isAvailable;
    this.entries = previews;
    this.syncButton();
    if (wasAvailable !== isAvailable) window.appState?.applyFiltersAndRender();
    else this.redraw();
  }

  redraw() {
    document.querySelectorAll('[data-preview-id]').forEach(el => {
      if (!this.isOn) return el.remove();
      const app = window.appState?.getAppById(el.getAttribute('data-preview-id'));
      if (!app) return;
      const html = this.innerHtml(app);
      if (el.previewHtml === html) return;
      el.previewHtml = html;
      el.innerHTML = html;
    });
  }

  /** @param canWait false to leave out a picture that has not been taken, as nothing will ask for it */
  html(app, canWait = true) {
    if (!this.isOn || !app.hasPage || (!canWait && !this.isCurrent(app))) return '';
    return `<div class="page-preview" data-preview-id="${Telemetry.escapeHtml(app.id)}">${this.innerHtml(app)}</div>`;
  }

  /** The picture of whatever used this port before would be misleading. */
  isCurrent(app) {
    return this.entries[app.id]?.pid === app.pid;
  }

  innerHtml(app) {
    const e = Telemetry.escapeHtml;
    const entry = this.entries[app.id];
    if (!this.isCurrent(app)) return '<span class="page-preview-note is-waiting">Taking a preview…</span>';

    const isRefreshing = this.refreshing.has(app.id);
    const refresh = `<button type="button" class="page-preview-refresh" data-preview-refresh="${e(app.id)}" title="Take a new preview" aria-label="Take a new preview" ${isRefreshing ? 'disabled' : ''}>${isRefreshing ? '…' : '↻'}</button>`;
    if (!entry.takenAt) return `<span class="page-preview-note">No preview: the page did not load</span>${refresh}`;

    const time = new Date(entry.takenAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    const src = `/api/previews/${encodeURIComponent(app.id)}?t=${entry.takenAt}`;
    return `<a href="${e(window.appState.getAppTargetUrl(app))}" target="_blank" rel="noopener noreferrer" title="Open ${e(app.title)}. Preview taken at ${e(time)}, without your sign-ins.">
      <img src="${e(src)}" alt="Preview of ${e(app.title)}">
    </a><span class="page-preview-time">${e(time)}</span>${refresh}`;
  }
}

window.PagePreviews = PagePreviews;
