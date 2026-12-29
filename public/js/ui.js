/**
 * AppMap: UI Controller
 * Manages search, scope filtering, category filtering, theme switching,
 * view modes, toasts, and stats counters.
 */

class UIController {
  constructor() {
    this.searchInput = document.getElementById('searchInput');
    this.clearSearchBtn = document.getElementById('clearSearchBtn');
    this.categoryTabs = document.getElementById('categoryTabs');
    this.viewSwitcher = document.getElementById('viewSwitcher');
    this.toastContainer = document.getElementById('toastContainer');

    this.currentView = 'radar';
    this.currentScope = 'apps'; // 'apps' (default: real dev apps) or 'all' (technical open ports)
    this.currentCategory = 'all';
    this.searchQuery = '';
    this.currentTheme = UIController.SKINS.some(s => s.id === localStorage.getItem('appmap_theme'))
      ? localStorage.getItem('appmap_theme')
      : 'dark';

    this.init();
  }

  /** `light` is true for skins with a light background (shared `.is-light` chrome). */
  static get SKINS() {
    return [
      { id: 'dark',      cls: 'dark-theme',      name: 'Cyber Obsidian', icon: '🌌', light: false, hint: 'Default neon glow' },
      { id: 'nord',      cls: 'nord-theme',      name: 'Nord Arctic',    icon: '🧊', light: false, hint: 'Muted slate, easy on the eyes' },
      { id: 'synthwave', cls: 'synthwave-theme', name: 'Synthwave',      icon: '🌆', light: false, hint: 'Magenta and cyan bloom' },
      { id: 'matrix',    cls: 'matrix-theme',    name: 'Matrix',         icon: '🖥️', light: false, hint: 'Phosphor green terminal' },
      { id: 'light',     cls: 'light-theme',     name: 'Daylight',       icon: '☀️', light: true,  hint: 'Clean white' },
      { id: 'solarized', cls: 'solarized-theme', name: 'Solarized',      icon: '📜', light: true,  hint: 'Warm paper tones' }
    ];
  }

  init() {
    // 1. Skin Management
    this.applyTheme(this.currentTheme);
    this.buildSkinMenu();

    // 2. Scope Filter (Dev Apps Focus vs Technical All Ports)
    const scopeToggle = document.getElementById('scopeToggle');
    if (scopeToggle) {
      scopeToggle.querySelectorAll('.scope-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          scopeToggle.querySelectorAll('.scope-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this.currentScope = btn.getAttribute('data-scope');
          window.appState.applyFiltersAndRender();
        });
      });
    }

    // 3. Search Bar Interactions
    if (this.searchInput) {
      this.searchInput.addEventListener('input', (e) => {
        this.searchQuery = e.target.value.trim().toLowerCase();
        this.clearSearchBtn?.classList.toggle('hidden', !this.searchQuery);
        window.appState.applyFiltersAndRender();
      });

      this.clearSearchBtn?.addEventListener('click', () => {
        this.searchInput.value = '';
        this.searchQuery = '';
        this.clearSearchBtn?.classList.add('hidden');
        this.searchInput.focus();
        window.appState.applyFiltersAndRender();
      });

      // Global keyboard shortcut '/' to focus search
      window.addEventListener('keydown', (e) => {
        if (e.key === '/' && document.activeElement !== this.searchInput && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
          e.preventDefault();
          this.searchInput.focus();
          this.searchInput.select();
        }
      });
    }

    // 4. Category Filter Tabs
    if (this.categoryTabs) {
      this.categoryTabs.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this.categoryTabs.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this.currentCategory = btn.getAttribute('data-category');
          window.appState.applyFiltersAndRender();
        });
      });
    }

    // 5. View Switcher (Radar, Grid, Table)
    if (this.viewSwitcher) {
      this.viewSwitcher.querySelectorAll('.view-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this.switchView(btn.getAttribute('data-view'));
        });
      });
    }

    // 6. Force Rescan Button
    const scanBtn = document.getElementById('btnScanNow');
    const spinIcon = document.getElementById('scanSpinIcon');
    if (scanBtn) {
      scanBtn.addEventListener('click', async () => {
        spinIcon?.classList.add('spinning');
        document.getElementById('scanBtnText').textContent = 'Scanning...';
        await window.appState.triggerRescan();
        spinIcon?.classList.remove('spinning');
        document.getElementById('scanBtnText').textContent = 'Rescan';
        this.showToast('Port scan refreshed', 'success');
      });
    }

    // 7. Reset Filter Button in Empty State
    document.getElementById('emptyResetFilterBtn')?.addEventListener('click', () => {
      this.searchQuery = '';
      if (this.searchInput) this.searchInput.value = '';
      this.clearSearchBtn?.classList.add('hidden');
      window.startedFilter?.reset();
      this.showAllCategories('apps');
    });
    document.getElementById('hiddenMatchesBtn')?.addEventListener('click', () => this.showAllCategories('all'));

    // 8. Refresh Interval Selector
    const intervalSelect = document.getElementById('refreshIntervalSelect');
    if (intervalSelect) {
      intervalSelect.addEventListener('change', (e) => {
        const ms = parseInt(e.target.value, 10);
        window.appState.setAutoRefreshInterval(ms);
        this.showToast(ms > 0 ? `Auto-refresh set to ${ms / 1000}s` : 'Auto-refresh paused', 'info');
      });
    }
  }

  showAllCategories(scope) {
    this.currentScope = scope;
    this.currentCategory = 'all';
    document.querySelectorAll('#scopeToggle .scope-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-scope') === scope);
    });
    this.categoryTabs?.querySelectorAll('.tab-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-category') === 'all');
    });
    window.appState.applyFiltersAndRender();
  }

  /** Search results that the chosen tabs leave out. */
  showHiddenMatches(count) {
    const button = document.getElementById('hiddenMatchesBtn');
    if (!button) return;
    button.classList.toggle('hidden', count === 0);
    button.textContent = `${count} more outside these tabs. Show all`;
  }

  buildSkinMenu() {
    const btn = document.getElementById('themeToggleBtn');
    const menu = document.getElementById('skinMenu');
    if (!btn || !menu) return;

    menu.innerHTML = UIController.SKINS.map(s => `
      <button class="skin-option" role="menuitemradio" data-skin="${s.id}" aria-checked="false">
        <span class="skin-swatch skin-swatch-${s.id}" aria-hidden="true"></span>
        <span class="skin-option-text">
          <span class="skin-option-name">${s.icon} ${s.name}</span>
          <span class="skin-option-hint">${s.hint}</span>
        </span>
        <span class="skin-check">✓</span>
      </button>`).join('');

    const close = () => { menu.classList.add('hidden'); btn.setAttribute('aria-expanded', 'false'); };
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = menu.classList.toggle('hidden');
      btn.setAttribute('aria-expanded', open ? 'false' : 'true');
    });
    menu.addEventListener('click', (e) => {
      const opt = e.target.closest('.skin-option');
      if (!opt) return;
      const skin = UIController.SKINS.find(s => s.id === opt.dataset.skin);
      this.currentTheme = opt.dataset.skin;
      this.applyTheme(this.currentTheme);
      close();
      this.showToast(`${skin.icon} ${skin.name} skin applied`, 'info');
    });
    document.addEventListener('click', (e) => {
      if (!menu.classList.contains('hidden') && !e.target.closest('#skinPicker')) close();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

    this.syncSkinMenu();
  }

  syncSkinMenu() {
    document.querySelectorAll('#skinMenu .skin-option').forEach(o => {
      const on = o.dataset.skin === this.currentTheme;
      o.classList.toggle('active', on);
      o.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  applyTheme(theme) {
    const skin = UIController.SKINS.find(s => s.id === theme) || UIController.SKINS[0];
    localStorage.setItem('appmap_theme', skin.id);

    // Swap skin classes, then the shared light-family flag the CSS and canvas read
    document.body.classList.remove(...UIController.SKINS.map(s => s.cls));
    document.body.classList.add(skin.cls);
    document.body.classList.toggle('is-light', skin.light);

    const icon = document.getElementById('themeToggleIcon');
    const label = document.getElementById('themeToggleLabel');
    if (icon) icon.textContent = skin.icon;
    if (label) label.textContent = skin.name;
    this.syncSkinMenu();

    // Canvas colors are read per frame, but ring geometry is cached in resize()
    if (window.radar) {
      window.radar.readThemeColors?.();
      window.radar.resize();
    }
  }

  switchView(viewName) {
    this.currentView = viewName;

    // Update switcher buttons
    this.viewSwitcher.querySelectorAll('.view-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-view') === viewName);
    });

    // Update view panels
    document.getElementById('radarView')?.classList.toggle('active', viewName === 'radar');
    document.getElementById('gridView')?.classList.toggle('active', viewName === 'grid');
    document.getElementById('tableView')?.classList.toggle('active', viewName === 'table');

    // If switched to radar, trigger canvas resize and unpin
    if (viewName === 'radar' && window.radar) {
      window.radar.unpin();
      window.radar.resize();
    }
    window.appState?.askForPreviews();
  }

  updateMetrics(stats) {
    document.getElementById('valTotalPorts').textContent = stats.devAppsCount || stats.total || 0;
    document.getElementById('valWebApps').textContent = stats.web || 0;
    document.getElementById('valApis').textContent = stats.api || 0;
    document.getElementById('valAi').textContent = stats.ai || 0;

    // Update scope counts
    const scopeApps = document.getElementById('scopeAppsCount');
    const scopeAll = document.getElementById('scopeAllCount');
    if (scopeApps) scopeApps.textContent = stats.devAppsCount || 0;
    if (scopeAll) scopeAll.textContent = stats.total || 0;

    // Update tab count chips
    document.getElementById('countAll').textContent = (this.currentScope === 'apps' ? stats.devAppsCount : stats.total) || 0;
    document.getElementById('countWeb').textContent = stats.web || 0;
    document.getElementById('countApi').textContent = stats.api || 0;
    document.getElementById('countAi').textContent = stats.ai || 0;
    document.getElementById('countFav').textContent = stats.fav || 0;
  }

  updateLastScannedTime(isoString) {
    const el = document.getElementById('lastScannedText');
    if (el && isoString) {
      const date = new Date(isoString);
      el.textContent = `Last scanned: ${date.toLocaleTimeString()}`;
    }
  }

  showToast(message, type = 'info', duration = 3000) {
    if (!this.toastContainer) return;

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    
    let icon = 'ℹ️';
    if (type === 'success') icon = '✅';
    if (type === 'danger') icon = '⚠️';

    toast.innerHTML = `<span>${icon}</span> <span>${this.escapeHtml(message)}</span>`;
    this.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(12px) scale(0.95)';
      setTimeout(() => toast.remove(), 250);
    }, duration);
  }

  escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[m]);
  }
}

window.UIController = UIController;
