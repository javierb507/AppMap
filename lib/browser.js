/**
 * Takes pictures of web pages with a Chromium-based browser that is already installed.
 * The browser runs without a window and with an empty profile, so it never sees the
 * user's own tabs, cookies or sign-ins. It is driven through a pipe: no port is opened.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PAGE = { width: 1280, height: 800 };
const PICTURE_SCALE = 0.6; // sharp at card width on a high-density screen
const LOAD_TIMEOUT_MS = 15000;
const SETTLE_MS = 1200; // pages built by scripts keep drawing after the load event
const START_TIMEOUT_MS = 45000; // the first start after an install or reboot can be slow
const COMMAND_TIMEOUT_MS = 10000;
const IDLE_CLOSE_MS = 5000;

const MAC_APPS = ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser'];
const LINUX_COMMANDS = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser'];
const WINDOWS_PATHS = [
  ['Google', 'Chrome', 'Application', 'chrome.exe'],
  ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
  ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe']
];

/** Every place a supported browser may be, best first. */
function browserPaths(platform = process.platform, env = process.env, home = os.homedir()) {
  if (platform === 'darwin') {
    return MAC_APPS.flatMap(name => ['/Applications', path.posix.join(home, 'Applications')]
      .map(dir => path.posix.join(dir, `${name}.app`, 'Contents', 'MacOS', name)));
  }
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
    return WINDOWS_PATHS.flatMap(parts => roots.map(root => path.win32.join(root, ...parts)));
  }
  // Service managers start AppMap with a short PATH
  const dirs = [...(env.PATH || '').split(':'), '/usr/local/bin', '/usr/bin', '/snap/bin'].filter(Boolean);
  return LINUX_COMMANDS.flatMap(name => dirs.map(dir => path.posix.join(dir, name)));
}

function findBrowser() {
  if (process.env.APPMAP_BROWSER) return process.env.APPMAP_BROWSER;
  return browserPaths().find(file => fs.existsSync(file)) || null;
}

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** One running browser, spoken to with the Chrome DevTools Protocol. */
class BrowserProcess {
  constructor(executable) {
    this.profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'appmap-browser-'));
    this.nextId = 1;
    this.pending = new Map(); // command id -> { resolve, reject }
    this.listeners = new Set();
    this.isClosed = false;

    const args = [
      '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${this.profileDir}`,
      '--no-first-run', '--no-default-browser-check', '--mute-audio', '--hide-scrollbars',
      '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
      '--disable-features=MediaRouter',
      '--use-mock-keychain', '--password-store=basic', // never ask for the system keychain
      // Chromium refuses to start as root with its sandbox on
      ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])
    ];
    this.child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true });
    this.child.on('error', (err) => this.fail(err));
    this.child.on('exit', () => {
      this.fail(new Error('The browser closed'));
      fs.rm(this.profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {});
    });
    this.child.stdio[3].on('error', (err) => this.fail(err));
    this.child.stdio[4].on('error', (err) => this.fail(err));

    this.started = this.send('Browser.getVersion', {}, undefined, START_TIMEOUT_MS);
    this.started.catch(() => {}); // reported by capture

    let chunks = [];
    this.child.stdio[4].on('data', (data) => {
      let start = 0;
      for (let end = data.indexOf(0); end !== -1; end = data.indexOf(0, start)) {
        this.receive(JSON.parse(Buffer.concat([...chunks, data.subarray(start, end)]).toString('utf8')));
        chunks = [];
        start = end + 1;
      }
      chunks.push(data.subarray(start));
    });
  }

  receive(message) {
    if (!message.id) {
      for (const listener of this.listeners) listener(message);
      return;
    }
    const command = this.pending.get(message.id);
    this.pending.delete(message.id);
    if (message.error) command?.reject(new Error(message.error.message));
    else command?.resolve(message.result);
  }

  fail(err) {
    this.isClosed = true;
    for (const { reject } of this.pending.values()) reject(err);
    this.pending.clear();
  }

  send(method, params = {}, sessionId, timeoutMs = COMMAND_TIMEOUT_MS) {
    if (this.isClosed) return Promise.reject(new Error('The browser closed'));
    const id = this.nextId++;
    const answer = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.child.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    return withTimeout(answer, timeoutMs, `The browser did not answer ${method}`)
      .finally(() => this.pending.delete(id));
  }

  /** @returns {Promise<Buffer>} a JPEG of the top of the page */
  async capture(url) {
    await this.started;
    const { browserContextId } = await this.send('Target.createBrowserContext');
    let listener;
    try {
      await this.send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId });
      const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId });
      const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
      const page = (method, params) => this.send(method, params, sessionId);

      const loaded = new Promise(resolve => {
        listener = (event) => {
          if (event.sessionId !== sessionId) return;
          if (event.method === 'Page.loadEventFired') resolve();
          // An open dialog would block the page forever
          if (event.method === 'Page.javascriptDialogOpening') {
            page('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
          }
        };
      });
      await page('Page.enable');
      this.listeners.add(listener);
      await page('Emulation.setDeviceMetricsOverride', { ...PAGE, deviceScaleFactor: 1, mobile: false });
      // Self-signed certificates are normal in development
      if (url.startsWith('https:')) await page('Security.setIgnoreCertificateErrors', { ignore: true });

      const { errorText } = await page('Page.navigate', { url });
      if (errorText) throw new Error(errorText);
      // A page that never finishes loading usually still shows something
      await Promise.race([loaded, wait(LOAD_TIMEOUT_MS)]);
      await wait(SETTLE_MS);

      const { data } = await page('Page.captureScreenshot', {
        format: 'jpeg', quality: 75, clip: { x: 0, y: 0, ...PAGE, scale: PICTURE_SCALE }
      });
      return Buffer.from(data, 'base64');
    } finally {
      this.listeners.delete(listener);
      await this.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
    }
  }

  close() {
    this.isClosed = true;
    this.child.kill('SIGKILL');
  }
}

/** Starts the browser when a picture is needed and closes it soon after the last one. */
class PageCamera {
  constructor(executable = findBrowser()) {
    this.executable = executable;
    this.browser = null;
    this.idleTimer = null;
  }

  get isAvailable() {
    return Boolean(this.executable);
  }

  async capture(url) {
    clearTimeout(this.idleTimer);
    if (!this.browser || this.browser.isClosed) this.browser = new BrowserProcess(this.executable);
    try {
      return await this.browser.capture(url);
    } catch (err) {
      this.close(); // it may be stuck on this page
      throw err;
    } finally {
      this.idleTimer = setTimeout(() => this.close(), IDLE_CLOSE_MS);
      this.idleTimer.unref();
    }
  }

  close() {
    clearTimeout(this.idleTimer);
    this.browser?.close();
    this.browser = null;
  }
}

module.exports = { PageCamera, browserPaths };
