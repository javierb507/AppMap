/**
 * AppMap: Open on Phone
 *
 * Shows a QR code with an address that a phone on the same network can open,
 * or explains why a phone cannot reach the app.
 */

// Networks that exist only inside this computer
const HOST_ONLY_IFACE = /^(docker|veth|br-|virbr|vmnet|vboxnet)/i;
const VPN_IFACE = /^(utun|wg|tailscale|tap|tun)/i;

function isLoopbackHost(host) {
  return /^(localhost|127\..*|\[?::1\]?)$/i.test(host);
}

function canOpenOnPhone(app) {
  return Boolean(app.isOnline && !app.isRawTcp);
}

/**
 * Addresses to offer, best first, as { url, label }. When there are none,
 * `problem` says why: 'local-only' or 'no-network'. `isSavedUrl` marks a custom
 * URL that is used exactly as the user saved it.
 */
function phoneAddresses(app, { apps = [], networkIps = [], settings = {}, pageHost = 'localhost' } = {}) {
  const saved = new URL(app.customUrl || app.localUrl);
  // A tunnel or another machine already has an address that works elsewhere
  if (!isLoopbackHost(saved.hostname)) {
    return { addresses: [{ url: saved.href, label: saved.host }], problem: null, isSavedUrl: true };
  }

  const port = Number(saved.port) || (saved.protocol === 'https:' ? 443 : 80);
  const listener = apps.find(a => !a.isManual && a.port === port) || (app.isManual ? null : app);
  if (listener?.isLoopbackOnly) return { addresses: [], problem: 'local-only', isSavedUrl: false };

  const isHttps = saved.protocol === 'https:' || Boolean(listener?.localUrl?.startsWith('https:'));
  const addresses = [];
  const add = (host, label) => {
    const bracketed = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
    let url;
    try {
      url = new URL(`${isHttps ? 'https' : 'http'}://${bracketed}:${port}${saved.pathname}${saved.search}${saved.hash}`);
    } catch (_) {
      return; // a custom host saved with a typo
    }
    if (!isLoopbackHost(url.hostname) && !addresses.some(a => a.url === url.href)) {
      addresses.push({ url: url.href, label });
    }
  };

  const boundHost = listener?.host;
  if (boundHost && !['*', '0.0.0.0', '::'].includes(boundHost)) {
    add(boundHost, boundHost);
  } else {
    if (settings.hostMode === 'custom' && settings.customHost) {
      add(settings.customHost, `${settings.customHost} (your custom host)`);
    }
    // The address this dashboard was opened with works from other devices too
    if (!isLoopbackHost(pageHost)) add(pageHost, pageHost);
    for (const { address, name } of networkIps) {
      if (HOST_ONLY_IFACE.test(name) || address.startsWith('169.254.')) continue;
      add(address, `${address} (${VPN_IFACE.test(name) ? `VPN, ${name}` : name})`);
    }
  }
  return { addresses, problem: addresses.length ? null : 'no-network', isSavedUrl: false };
}

/** How to make a server that only listens on this computer accept phones. */
function shareHint(app) {
  const text = `${app.framework || ''} ${app.command || ''}`.toLowerCase();
  if (/django|manage\.py/.test(text)) return `python manage.py runserver 0.0.0.0:${app.port}`;
  if (/flask/.test(text)) return `flask run --host 0.0.0.0 --port ${app.port}`;
  if (/vite|astro|svelte|nuxt/.test(text)) return 'npm run dev -- --host';
  if (/fastapi|uvicorn/.test(text)) return '--host 0.0.0.0';
  return null;
}

class PhoneDialog {
  constructor() {
    this.dialog = document.getElementById('phoneModal');
    this.body = document.getElementById('phoneModalBody');
    this.copyButton = document.getElementById('phoneCopyBtn');
    this.appId = null;     // the app on screen, while the dialog is open
    this.url = null;       // the address on screen
    this.rendered = '';

    // Cards, table rows and the radar card are re-rendered often, so one listener serves them all
    document.addEventListener('click', (e) => {
      const button = e.target.closest('[data-phone-id]');
      if (button) this.open(button.dataset.phoneId);
    });
    document.getElementById('closePhoneModalBtn').addEventListener('click', () => this.dialog.close());
    document.getElementById('phoneDoneBtn').addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.dialog.close(); });
    this.dialog.addEventListener('close', () => { this.appId = null; });
    this.body.addEventListener('change', (e) => {
      if (e.target.id !== 'phoneAddressSelect') return;
      this.url = e.target.value;
      this.refresh();
      document.getElementById('phoneAddressSelect').focus();
    });
    this.copyButton.addEventListener('click', async () => {
      await navigator.clipboard.writeText(this.url);
      window.ui?.showToast(`Copied URL: ${this.url}`, 'success');
    });
  }

  static buttonHtml(app, className, label = '') {
    if (!canOpenOnPhone(app)) return '';
    return `<button type="button" class="${className}" data-phone-id="${Telemetry.escapeHtml(app.id)}" title="Open on your phone" aria-label="Open on your phone">
      <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><line x1="11" y1="18" x2="13" y2="18"/></svg>${label}
    </button>`;
  }

  open(appId) {
    this.appId = appId;
    this.url = null;
    this.rendered = '';
    this.refresh();
    if (this.rendered && !this.dialog.open) this.dialog.showModal();
  }

  /** Also runs after every scan, so a restarted server gets its code without reopening. */
  refresh() {
    const state = window.appState;
    const app = state.getAppById(this.appId);
    if (!app) return;
    const { addresses, problem, isSavedUrl } = phoneAddresses(app, {
      apps: state.apps,
      networkIps: state.networkIps,
      settings: state.settings,
      pageHost: window.location.hostname
    });
    if (!addresses.some(a => a.url === this.url)) this.url = addresses[0]?.url || null;

    const rendered = JSON.stringify([app.title, addresses, problem, this.url]);
    if (rendered === this.rendered) return;
    this.rendered = rendered;

    document.getElementById('phoneModalTitle').textContent = `Open ${app.title} on your phone`;
    this.body.innerHTML = problem ? this.problemHtml(app, problem) : this.codeHtml(app, addresses, isSavedUrl);
    // Browsers only allow copying on localhost and https pages
    this.copyButton.classList.toggle('hidden', !this.url || !navigator.clipboard);
  }

  codeHtml(app, addresses, isSavedUrl) {
    const e = Telemetry.escapeHtml;
    let code;
    try {
      code = `<div class="phone-qr">${qrSvg(this.url)}</div>`;
    } catch (_) {
      code = '<p class="kill-warning-text">This address is too long for a QR code. Copy it instead.</p>';
    }
    const picker = addresses.length > 1 ? `
      <div class="form-group">
        <label for="phoneAddressSelect">Network address</label>
        <select id="phoneAddressSelect" class="form-control">
          ${addresses.map(a => `<option value="${e(a.url)}" ${a.url === this.url ? 'selected' : ''}>${e(a.label)}</option>`).join('')}
        </select>
      </div>` : '';
    return `${code}
      <code class="port-command phone-url">${e(this.url)}</code>
      ${picker}
      ${this.notes(app, addresses, isSavedUrl).map(n => `<p class="kill-warning-text">${n}</p>`).join('')}`;
  }

  notes(app, addresses, isSavedUrl) {
    if (isSavedUrl) return ['Point your phone camera at the code. It opens the custom URL saved for this app.'];
    const notes = ['Point your phone camera at the code. The phone must be on the same network as this computer.'];
    if (app.isSelf) notes.push('Your phone will ask for the passcode, which is in the Host menu.');
    if (this.url.startsWith('https:')) {
      notes.push('Your phone may warn about the certificate, which is normal for a local HTTPS server.');
    }
    notes.push(addresses.length > 1
      ? 'If the page does not load, try another address above, or check that a firewall is not blocking the port.'
      : 'If the page does not load, check that a firewall is not blocking the port.');
    return notes;
  }

  problemHtml(app, problem) {
    if (problem === 'no-network') {
      return '<p class="kill-warning-text">This computer is not connected to a network that a phone can use. Connect it to the same Wi-Fi as your phone.</p>';
    }
    const hint = shareHint(app);
    const how = !hint ? `Start it again listening on <code>0.0.0.0</code> instead of <code>127.0.0.1</code>.`
      : hint.startsWith('--') ? 'Start it again with this option added:'
        : 'Start it again so it listens on your network, for example:';
    return `
      <p class="kill-warning-text"><strong>Your phone cannot reach this app yet.</strong> It only accepts connections from the computer it runs on.</p>
      <p class="kill-warning-text">${how}</p>
      ${hint ? `<code class="port-command">${Telemetry.escapeHtml(hint)}</code>` : ''}
      <p class="kill-warning-text">Anyone on the same network will then be able to open it. The QR code appears here once it has restarted.</p>`;
  }
}

if (typeof module !== 'undefined') module.exports = { phoneAddresses, canOpenOnPhone, shareHint };
