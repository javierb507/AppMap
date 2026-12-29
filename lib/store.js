const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { generatePasscode } = require('./access');
const { normalizeCommand } = require('./identity');

const DATA_FILE = process.env.APPMAP_DATA_FILE || path.join(__dirname, '..', 'app-map-data.json');

const PORT_SHIFT_NOTICE_MS = 24 * 60 * 60 * 1000;
const UNUSED_RECORD_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Accepts "homelab.local" as well as a full URL; returns null if unusable. */
function normalizeUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`);
    return ['http:', 'https:'].includes(url.protocol) && url.hostname ? url.href : null;
  } catch (_) {
    return null;
  }
}

/** http://localhost:<port>, i.e. what AppMap would open anyway. */
function isDefaultUrl(url, port) {
  return new RegExp(`^http://localhost:${Number(port)}/?$`, 'i').test(String(url).trim());
}

function hasUserData(record) {
  return Boolean(record.favorite || record.updatedAt || record.customTitle || record.customIcon ||
    record.notes || (record.tags || []).length);
}

/** The caller sent something unusable: a 400, not a server fault. */
class InvalidInputError extends Error {}

/**
 * Writes beside the file and swaps it in, so a crash half way through leaves
 * the previous version intact.
 */
function writeFileSafely(file, content) {
  let target = file;
  try { target = fs.realpathSync(file); } catch (_) { /* first save */ }
  const temp = `${target}.${process.pid}.tmp`;
  try {
    // Holds notes and the passcode, so it is readable only by its owner
    const fd = fs.openSync(temp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, content, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, target);
  } catch (err) {
    fs.rmSync(temp, { force: true });
    // A file mounted into a container, or open in another Windows program, cannot be swapped
    if (!['EBUSY', 'EPERM', 'EACCES', 'EXDEV'].includes(err.code)) throw err;
    fs.writeFileSync(target, content, { encoding: 'utf8', mode: 0o600 });
  }
}

function defaultData() {
  return {
    appRegistry: {},   // Keyed by fingerprint (stable app identity across port changes)
    customMeta: {},    // Keyed by port number or id (legacy / fallback)
    manualApps: [],    // User-added manual ports / services
    favorites: [],     // Array of port numbers or fingerprint strings
    watchlist: [],     // Watchdog targets: alarm when these stop listening
    access: null,      // { passcode, secret } for other devices; never sent with settings
    settings: {
      autoRefreshInterval: 5000,
      filterCategory: 'all',
      theme: 'dark',
      hostMode: 'auto',     // 'auto' | 'lan' | 'localhost' | 'custom'
      customHost: '',
      alarmSound: true,
      alarmNotifications: true,
      previews: true        // false: never open pages to take pictures of them
    }
  };
}

class Store {
  constructor() {
    this.data = defaultData();
    this.canSave = true;
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not a settings object');
        this.data = {
          ...this.data,
          ...parsed,
          appRegistry: parsed.appRegistry || {},
          customMeta: parsed.customMeta || {},
          manualApps: parsed.manualApps || [],
          favorites: parsed.favorites || [],
          watchlist: parsed.watchlist || [],
          settings: { ...this.data.settings, ...(parsed.settings || {}) }
        };
        this.migratePortKeyedData(raw);
        this.pruneUnusedRecords();
      } else {
        this.save();
      }
    } catch (err) {
      this.setAsideDamagedFile(err);
    }
  }

  /** Starts empty, but never at the cost of the file that could not be read. */
  setAsideDamagedFile(reason) {
    this.data = defaultData();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const copy = DATA_FILE.replace(/(\.json)?$/, `.damaged-${stamp}.json`);
    console.error(`[Store] Could not read ${DATA_FILE}: ${reason.message}`);
    try {
      fs.renameSync(DATA_FILE, copy);
      console.error(`[Store] Starting with empty data. Your old file is kept as ${copy}`);
    } catch (err) {
      this.canSave = false;
      console.error(`[Store] It could not be moved aside either (${err.message}), so changes will not be saved until you fix or move it and restart AppMap.`);
    }
  }

  save() {
    if (!this.canSave) return;
    try {
      writeFileSafely(DATA_FILE, JSON.stringify(this.data, null, 2));
    } catch (err) {
      console.error('[Store] Error saving data file:', err);
    }
  }

  /**
   * Older versions also filed notes and favorites under the port number, which
   * handed them to whatever app used that port next. Drop those copies when the
   * app itself has them; keep ones that belong to no known app.
   */
  migratePortKeyedData(raw) {
    const records = Object.values(this.data.appRegistry);
    const usedPort = (r, port) => r.currentPort === port || (r.portHistory || []).includes(port);
    let changed = false;

    for (const [key, meta] of Object.entries(this.data.customMeta)) {
      const owners = records.filter(r => r.updatedAt && usedPort(r, Number(key)));
      if (owners.length === 0) continue;
      // Both copies were written together, so matching times identify the owner
      const owner = owners.find(r => Math.abs(new Date(r.updatedAt) - new Date(meta.updatedAt)) < 1000);
      if (owner && meta.url && !owner.url && !isDefaultUrl(meta.url, key)) owner.url = meta.url;
      delete this.data.customMeta[key];
      changed = true;
    }

    const favorites = this.data.favorites.filter(f => {
      if (typeof f !== 'number') return true;
      const ownedByRecord = records.some(r => r.favorite && usedPort(r, f));
      const ownedByManual = this.data.manualApps
        .some(m => m.port === f && this.data.favorites.includes(`manual:${m.id}`));
      return !ownedByRecord && !ownedByManual;
    });
    if (favorites.length !== this.data.favorites.length) {
      this.data.favorites = favorites;
      changed = true;
    }

    // Projects on several ports used to "shift" on every scan; forget those shifts
    for (const r of records) {
      if (r.baseFingerprint) continue;
      r.baseFingerprint = r.fingerprint;
      r.portChangedAt = null;
      changed = true;
    }

    if (changed) {
      const backup = DATA_FILE.replace(/(\.json)?$/, '.backup.json');
      if (!fs.existsSync(backup)) fs.writeFileSync(backup, raw, { encoding: 'utf8', mode: 0o600 });
      this.save();
    }
  }

  /** Extra ports of one project (editor helpers use random ones) would pile up forever. */
  pruneUnusedRecords() {
    const cutoff = Date.now() - UNUSED_RECORD_MAX_AGE_MS;
    for (const [key, record] of Object.entries(this.data.appRegistry)) {
      if (record.baseFingerprint && record.baseFingerprint !== key && !hasUserData(record) &&
          new Date(record.lastSeenAt).getTime() < cutoff) {
        delete this.data.appRegistry[key];
      }
    }
  }

  /** Passcode other devices enter; APPMAP_PASSCODE overrides the generated one. */
  getAccess() {
    if (!this.data.access?.passcode || !this.data.access?.secret) {
      this.data.access = {
        passcode: generatePasscode(),
        secret: crypto.randomBytes(32).toString('hex')
      };
      this.save();
      // Files from older versions were readable by every user of this computer
      try { fs.chmodSync(DATA_FILE, 0o600); } catch (_) { /* not supported everywhere */ }
    }
    return { ...this.data.access, passcode: process.env.APPMAP_PASSCODE || this.data.access.passcode };
  }

  /** Stored apps that share a base fingerprint. */
  getFamily(base) {
    return Object.values(this.data.appRegistry)
      .filter(r => r.fingerprint === base || r.baseFingerprint === base);
  }

  /**
   * Tracks an app by its fingerprint, detecting when its port has changed.
   * Saves only when something changed, since this runs on every scan.
   */
  registerOrUpdateApp({ fingerprint, baseFingerprint, port, title, framework, cwd, command }) {
    if (!fingerprint) return { hasPortChanged: false, previousPort: null, record: null };

    const p = Number(port);
    const now = new Date().toISOString();
    const cleanCommand = normalizeCommand(command);
    let record = this.data.appRegistry[fingerprint];

    if (!record) {
      record = {
        fingerprint,
        baseFingerprint: baseFingerprint || fingerprint,
        name: title || `App (:${p})`,
        customTitle: '',
        customIcon: '',
        currentPort: p,
        previousPort: null,
        portHistory: [p],
        portChangedAt: null,
        favorite: this.data.favorites.includes(fingerprint),
        tags: [],
        notes: '',
        cwd: cwd || null,
        command: cleanCommand,
        framework: framework || null,
        firstSeenAt: now,
        lastSeenAt: now
      };
      this.data.appRegistry[fingerprint] = record;
      this.save();
    } else {
      record.lastSeenAt = now;
      if (framework) record.framework = framework;
      let changed = false;
      if (cwd && record.cwd !== cwd) { record.cwd = cwd; changed = true; }
      if (record.command !== cleanCommand) { record.command = cleanCommand; changed = true; }
      if (record.currentPort !== p) {
        record.previousPort = record.currentPort || null;
        record.currentPort = p;
        record.portHistory = Array.from(new Set([...(record.portHistory || []), p]));
        record.portChangedAt = now;
        changed = true;
      }
      if (changed) this.save();
    }

    const hasPortChanged = Boolean(record.previousPort && record.portChangedAt) &&
      Date.now() - new Date(record.portChangedAt).getTime() < PORT_SHIFT_NOTICE_MS;
    return {
      hasPortChanged,
      previousPort: hasPortChanged ? record.previousPort : null,
      record
    };
  }

  /**
   * What the user saved for an app. Data filed under a bare port (API calls
   * without a fingerprint) applies to whatever runs there.
   */
  getCustomMeta(key, fingerprint = null) {
    const byPort = this.data.customMeta[String(key)] || {};
    const byFp = (fingerprint && this.data.appRegistry[fingerprint]) || {};
    // Records from before customCategory mixed detected and chosen categories;
    // only ones the user saved carry updatedAt
    const chosenCategory = byFp.customCategory ?? (byFp.updatedAt ? byFp.category : '');

    return {
      title: byFp.customTitle || byPort.title || '',
      customIcon: byFp.customIcon || byPort.customIcon || '',
      category: chosenCategory || byPort.category || null,
      tags: byFp.tags?.length ? byFp.tags : (byPort.tags || []),
      notes: byFp.notes || byPort.notes || '',
      url: byFp.url || byPort.url || '',
      framework: byFp.customFramework || byPort.framework || ''
    };
  }

  setCustomMeta(key, meta, fingerprint = null) {
    const updatedAt = new Date().toISOString();
    let url = meta.url;
    if (url !== undefined) {
      // The edit form always sends the address; only a different one is a choice
      url = !url || isDefaultUrl(url, key) ? '' : normalizeUrl(url);
      if (url === null) throw new InvalidInputError('Enter a valid http:// or https:// URL');
    }

    if (fingerprint) {
      if (!this.data.appRegistry[fingerprint]) {
        this.data.appRegistry[fingerprint] = {
          fingerprint,
          baseFingerprint: fingerprint,
          currentPort: Number(key) || 0,
          portHistory: [Number(key) || 0],
          favorite: this.isFavorite(fingerprint, null),
          lastSeenAt: updatedAt
        };
      }
      const reg = this.data.appRegistry[fingerprint];
      if (meta.title !== undefined) reg.customTitle = meta.title;
      if (meta.customIcon !== undefined) reg.customIcon = meta.customIcon;
      if (meta.category !== undefined) reg.customCategory = meta.category;
      if (meta.tags !== undefined) reg.tags = meta.tags;
      if (meta.notes !== undefined) reg.notes = meta.notes;
      if (meta.framework !== undefined) reg.customFramework = meta.framework;
      if (url !== undefined) reg.url = url;
      reg.updatedAt = updatedAt;
    } else {
      const k = String(key);
      this.data.customMeta[k] = { ...(this.data.customMeta[k] || {}), ...meta, url, updatedAt };
    }

    this.save();
    return this.getCustomMeta(key, fingerprint);
  }

  deleteCustomMeta(key, fingerprint = null) {
    delete this.data.customMeta[String(key)];
    const reg = fingerprint && this.data.appRegistry[fingerprint];
    if (reg) {
      Object.assign(reg, { customTitle: '', customIcon: '', customCategory: '', customFramework: '', notes: '', tags: [], url: '' });
      delete reg.updatedAt;
    }
    this.save();
  }

  /** `identifier` is a fingerprint, or a port number for callers without one. */
  toggleFavorite(identifier, port = null) {
    const isBarePort = !Number.isNaN(Number(identifier));
    const p = Number(port ?? identifier) || null;
    const fp = isBarePort ? null : String(identifier);
    const isFav = !this.isFavorite(fp, p);

    // Unstarring must also clear a star filed under the bare port
    this.data.favorites = this.data.favorites.filter(f => f !== fp && f !== p);
    if (isFav) this.data.favorites.push(fp || p);
    if (fp && this.data.appRegistry[fp]) this.data.appRegistry[fp].favorite = isFav;

    this.save();
    return isFav;
  }

  isFavorite(fingerprint, port) {
    if (fingerprint && this.data.appRegistry[fingerprint]?.favorite) return true;
    if (fingerprint && this.data.favorites.includes(String(fingerprint))) return true;
    return Boolean(port) && this.data.favorites.includes(Number(port));
  }

  addManualApp(app) {
    const url = app.url ? normalizeUrl(app.url) : `http://localhost:${app.port}`;
    if (!url) throw new InvalidInputError('Enter a valid http:// or https:// URL');
    const parsed = new URL(url);
    const port = Number(app.port) || Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80);
    const id = 'manual_' + Date.now();
    const entry = {
      id,
      isManual: true,
      port,
      name: app.name || `Custom Service (${port})`,
      url,
      category: app.category || 'web',
      framework: app.framework || 'Custom',
      customIcon: app.customIcon || '',
      notes: app.notes || '',
      tags: app.tags || [],
      createdAt: new Date().toISOString()
    };
    this.data.manualApps.push(entry);
    this.save();
    return entry;
  }

  updateManualApp(id, meta) {
    const entry = this.data.manualApps.find(a => a.id === id);
    if (!entry) return null;
    if (meta.url) {
      const url = normalizeUrl(meta.url);
      if (!url) throw new InvalidInputError('Enter a valid http:// or https:// URL');
      entry.url = url;
    }
    if (meta.title) entry.name = meta.title;
    for (const field of ['category', 'tags', 'notes', 'customIcon']) {
      if (meta[field] !== undefined) entry[field] = meta[field];
    }
    this.save();
    return entry;
  }

  removeManualApp(id) {
    this.data.favorites = this.data.favorites.filter(f => f !== `manual:${id}`);
    this.data.manualApps = this.data.manualApps.filter(a => a.id !== id);
    this.save();
  }

  getManualApps() {
    return this.data.manualApps || [];
  }

  // ---------------------------------------------------------------------
  // Watchdog watchlist
  // ---------------------------------------------------------------------

  getWatchlist() {
    return this.data.watchlist || [];
  }

  /**
   * Arm a watch. Re-arming the same target updates it instead of duplicating,
   * so clicking the bell twice can never produce two alarms for one service.
   */
  addWatch({ label, matchType, value, graceScans }) {
    const type = ['port', 'fingerprint', 'process'].includes(matchType) ? matchType : 'port';
    const val = type === 'port' ? Number(value) : String(value || '').trim();
    if (!val && val !== 0) return null;

    const existing = (this.data.watchlist || [])
      .find(w => w.matchType === type && String(w.value) === String(val));
    if (existing) {
      existing.label = label || existing.label;
      existing.enabled = true;
      if (graceScans) existing.graceScans = Number(graceScans);
      this.save();
      return existing;
    }

    const entry = {
      id: 'watch_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      label: label || String(val),
      matchType: type,
      value: val,
      graceScans: Number(graceScans) || 2,
      enabled: true,
      createdAt: new Date().toISOString()
    };
    this.data.watchlist.push(entry);
    this.save();
    return entry;
  }

  updateWatch(id, patch = {}) {
    const entry = (this.data.watchlist || []).find(w => w.id === id);
    if (!entry) return null;
    if (typeof patch.label === 'string') entry.label = patch.label;
    if (typeof patch.enabled === 'boolean') entry.enabled = patch.enabled;
    if (patch.graceScans !== undefined) entry.graceScans = Number(patch.graceScans) || 2;
    this.save();
    return entry;
  }

  removeWatch(id) {
    const before = (this.data.watchlist || []).length;
    this.data.watchlist = (this.data.watchlist || []).filter(w => w.id !== id);
    if (this.data.watchlist.length !== before) this.save();
    return before !== this.data.watchlist.length;
  }

  updateSettings(newSettings) {
    this.data.settings = { ...this.data.settings, ...newSettings };
    this.save();
    return this.data.settings;
  }

  getSettings() {
    return this.data.settings;
  }
}

module.exports = new Store();
module.exports.Store = Store;
module.exports.normalizeUrl = normalizeUrl;
module.exports.InvalidInputError = InvalidInputError;
