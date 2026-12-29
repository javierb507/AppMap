/**
 * Keeps one small picture of each app's page. Pictures are taken one at a time, only
 * for apps a dashboard asks about, and are held in memory: nothing is written to disk.
 */
const MAX_AGE_MS = 10 * 60 * 1000;
// An app that keeps changing its answer is not photographed on every scan
const MIN_AGE_MS = 30 * 1000;

/** Where the app's page is, seen from this computer. */
function pageUrl(app) {
  if (app.isManual) return app.customUrl;
  const isSpecificAddress = app.isNetworkExposed && !['*', '0.0.0.0', '::'].includes(app.host);
  const base = new URL(app.localUrl);
  if (isSpecificAddress) base.hostname = app.host.includes(':') ? `[${app.host}]` : app.host;
  try {
    const custom = new URL(app.customUrl);
    // A saved path such as /dashboard is the page the user cares about
    if (custom.origin === new URL(app.localUrl).origin) return new URL(custom.pathname + custom.search + custom.hash, base).href;
  } catch (_) { /* no usable custom address */ }
  return base.href;
}

class Previews {
  /**
   * @param options.capture  (url) => Promise<Buffer>
   * @param options.onChange called after each picture or failed attempt
   */
  constructor({ capture, onChange = () => {}, now = Date.now }) {
    this.capture = capture;
    this.onChange = onChange;
    this.now = now;
    this.entries = new Map(); // app id -> { pid, source, takenAt, image, triedAt }
    this.queue = new Map();   // app id -> app
    this.isRunning = false;
    this.clearCount = 0;
  }

  /** Queues the apps whose picture is missing or out of date. */
  request(apps, { isForced = false } = {}) {
    for (const app of apps) {
      if (app.hasPage && (isForced || this.isDue(app))) this.queue.set(app.id, app);
    }
    if (!this.isRunning) this.run();
  }

  isDue(app) {
    const entry = this.entries.get(app.id);
    if (!entry || entry.pid !== app.pid) return true;
    const age = this.now() - entry.triedAt;
    return age > MAX_AGE_MS || (age > MIN_AGE_MS && entry.source !== this.sourceOf(app));
  }

  sourceOf(app) {
    return `${app.status} ${pageUrl(app)}`;
  }

  async run() {
    this.isRunning = true;
    while (this.queue.size > 0) {
      const [id, app] = this.queue.entries().next().value;
      this.queue.delete(id);
      const { clearCount } = this;
      const image = await this.capture(pageUrl(app)).catch(() => null);
      if (clearCount !== this.clearCount) continue; // turned off meanwhile
      const known = this.entries.get(id);
      const isSameProcess = known?.pid === app.pid;
      this.entries.set(id, {
        pid: app.pid,
        source: this.sourceOf(app),
        triedAt: this.now(),
        image: image || (isSameProcess ? known.image : null),
        takenAt: image ? this.now() : (isSameProcess ? known.takenAt : null)
      });
      this.onChange();
    }
    this.isRunning = false;
  }

  /** Forgets apps that are gone. */
  prune(apps) {
    const ids = new Set(apps.map(a => a.id));
    for (const map of [this.entries, this.queue]) {
      for (const id of map.keys()) if (!ids.has(id)) map.delete(id);
    }
  }

  clear() {
    this.clearCount++;
    this.entries.clear();
    this.queue.clear();
  }

  imageOf(id) {
    return this.entries.get(id)?.image || null;
  }

  /** What a dashboard needs to know: app id -> which process, when tried, and when taken (null: failed). */
  snapshot() {
    return Object.fromEntries([...this.entries].map(([id, { pid, triedAt, takenAt }]) => [id, { pid, triedAt, takenAt }]));
  }
}

module.exports = { Previews, pageUrl, MAX_AGE_MS, MIN_AGE_MS };
