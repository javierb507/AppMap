const express = require('express');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const scanner = require('./lib/scanner');
const store = require('./lib/store');
const actions = require('./lib/actions');
const platform = require('./lib/platform');
const { inspectPort, freePort, ReclaimError } = require('./lib/reclaim');
const versionInfo = require('./lib/version');
const { PageCamera } = require('./lib/browser');
const { Previews } = require('./lib/previews');
const { Watchdog } = require('./lib/watchdog');
const { AccessControl, isLocalRequest, isCrossSiteRequest } = require('./lib/access');

const app = express();
const watchdog = new Watchdog();
const camera = new PageCamera();
const previews = new Previews({
  capture: (url) => camera.capture(url),
  onChange: () => broadcastSse('previews_changed', previewState())
});
const PORT = parseInt(process.env.PORT, 10) || 10000;

const access = new AccessControl(store.getAccess());

app.use((req, res, next) => {
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!['GET', 'HEAD'].includes(req.method) && isCrossSiteRequest(req)) {
    return res.status(403).json({ success: false, error: 'Requests from other websites are not allowed' });
  }
  next();
});

app.use(express.json());

app.post('/api/access', (req, res) => {
  const { ok, retryAfterSec } = access.tryPasscode(req.socket.remoteAddress, req.body?.passcode);
  if (ok) {
    res.setHeader('Set-Cookie', access.cookieHeader());
    return res.json({ success: true });
  }
  if (retryAfterSec) {
    res.setHeader('Retry-After', String(retryAfterSec));
    return res.status(429).json({ success: false, error: `Too many attempts. Try again in ${retryAfterSec} seconds.` });
  }
  res.status(401).json({ success: false, error: 'That passcode is not right. Check it and try again.' });
});

// Everything below, static files included, needs this computer or a passcode
app.use((req, res, next) => {
  if (access.isAllowed(req)) return next();
  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ success: false, error: 'Passcode required' });
  }
  res.setHeader('Cache-Control', 'no-store');
  res.status(401).sendFile(path.join(__dirname, 'lib', 'login.html'));
});

// Shown only on this computer, for typing into another device
app.get('/api/access', (req, res) => {
  if (!isLocalRequest(req)) return res.status(403).json({ success: false, error: 'Only available on the computer running AppMap' });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, passcode: access.passcode });
});

app.use(express.static(path.join(__dirname, 'public')));

// Store connected SSE clients for real-time live events
const sseClients = new Set();

/**
 * Fold a fresh scan into the watchdog and announce any status flips.
 * Only transitions are broadcast separately so clients notify on change
 * rather than on every 4-second tick.
 */
function evaluateWatchdog(apps) {
  const result = watchdog.evaluate(store.getWatchlist(), apps);
  if (result.transitions.length > 0) {
    broadcastSse('watchdog_changed', {
      transitions: result.transitions.map(t => ({
        id: t.entry.id,
        label: t.entry.label,
        matchType: t.entry.matchType,
        value: t.entry.value,
        from: t.from,
        to: t.to
      })),
      downCount: result.downCount,
      entries: result.entries
    });
  }
  return result;
}

function broadcastSse(eventType, data) {
  const payload = `event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch (_) {
      sseClients.delete(client);
    }
  }
}

// ----------------------------------------------------
// API ROUTES
// ----------------------------------------------------

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    time: new Date().toISOString(),
    port: PORT,
    platform: platform.PLATFORM,
    fileManager: platform.fileManagerName(),
    primaryLanIp: platform.getPrimaryLanIp(),
    networkIps: platform.getNetworkIps(),
    hostResources: scanner.hostResources || platform.getHostResources(scanner.cachedApps),
    watchdog: watchdog.snapshot(store.getWatchlist()),
    settings: store.getSettings(),
    ...versionInfo
  });
});

// App Version info endpoint
app.get('/api/version', (req, res) => {
  res.json({
    success: true,
    ...versionInfo
  });
});

// Settings endpoints
app.get('/api/settings', (req, res) => {
  res.json({
    success: true,
    settings: store.getSettings(),
    primaryLanIp: platform.getPrimaryLanIp(),
    networkIps: platform.getNetworkIps()
  });
});

app.post('/api/settings', (req, res) => {
  try {
    const updated = store.updateSettings(req.body || {});
    broadcastSse('settings_changed', updated);
    if (updated.previews === false) {
      previews.clear();
      broadcastSse('previews_changed', previewState());
    }
    res.json({
      success: true,
      settings: updated,
      primaryLanIp: platform.getPrimaryLanIp(),
      networkIps: platform.getNetworkIps()
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get all applications & current scan
app.get('/api/apps', async (req, res) => {
  try {
    const apps = await scanner.scan(PORT);
    res.json({
      success: true,
      port: PORT,
      timestamp: scanner.lastScanTime,
      primaryLanIp: scanner.primaryLanIp || platform.getPrimaryLanIp(),
      networkIps: scanner.networkIps || platform.getNetworkIps(),
      hostResources: scanner.hostResources || platform.getHostResources(apps),
      watchdog: watchdog.snapshot(store.getWatchlist()),
      settings: store.getSettings(),
      count: apps.length,
      apps
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Force immediate rescan
app.post('/api/scan', async (req, res) => {
  try {
    await scanner.currentScanPromise; // it may be reusing older answers
    const apps = await scanner.scan(PORT, { isForced: true });
    const primaryLanIp = scanner.primaryLanIp || platform.getPrimaryLanIp();
    const networkIps = scanner.networkIps || platform.getNetworkIps();
    const hostResources = scanner.hostResources || platform.getHostResources(apps);
    const watch = evaluateWatchdog(apps);
    broadcastSse('apps_updated', {
      apps,
      count: apps.length,
      timestamp: scanner.lastScanTime,
      primaryLanIp,
      networkIps,
      hostResources,
      watchdog: watch,
      topologyChanged: true
    });
    res.json({
      success: true,
      timestamp: scanner.lastScanTime,
      primaryLanIp,
      networkIps,
      hostResources,
      watchdog: watch,
      count: apps.length,
      apps
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Save custom metadata for an app/port
app.post('/api/apps/:port/meta', (req, res) => {
  try {
    const port = req.params.port;
    const { title, category, tags, notes, url, framework, customIcon, fingerprint } = req.body;
    const meta = { title, category, tags, notes, url, framework, customIcon };
    const manualId = manualIdOf(fingerprint);
    const updated = manualId
      ? store.updateManualApp(manualId, meta)
      : store.setCustomMeta(port, meta, fingerprint);
    if (!updated) return res.status(404).json({ success: false, error: 'Custom app not found' });

    // Notify clients
    broadcastSse('meta_changed', { port, fingerprint, meta: updated });

    res.json({ success: true, meta: updated });
  } catch (err) {
    res.status(errorStatus(err)).json({ success: false, error: err.message });
  }
});

/** Custom apps are identified as "manual:<id>". */
function manualIdOf(fingerprint) {
  const match = /^manual:(.+)$/.exec(fingerprint || '');
  return match ? match[1] : null;
}

function errorStatus(err) {
  return err instanceof store.InvalidInputError ? 400 : 500;
}

// Clear custom metadata
app.delete('/api/apps/:port/meta', (req, res) => {
  try {
    const port = req.params.port;
    const { fingerprint } = req.query || {};
    store.deleteCustomMeta(port, fingerprint);
    broadcastSse('meta_changed', { port, fingerprint, meta: null });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Toggle favorite (supports fingerprint or port)
app.post('/api/apps/:port/favorite', (req, res) => {
  try {
    const port = req.params.port;
    const { fingerprint } = req.body || {};
    const isFav = store.toggleFavorite(fingerprint || port, port);
    broadcastSse('favorite_toggled', { port: Number(port), fingerprint, isFavorite: isFav });
    res.json({ success: true, isFavorite: isFav, port: Number(port), fingerprint });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Previews: a small picture of each app's page
// ---------------------------------------------------------------------------

function previewState() {
  return { isAvailable: camera.isAvailable, previews: previews.snapshot() };
}

app.get('/api/previews', (req, res) => {
  res.json({ success: true, ...previewState() });
});

// A dashboard says which apps it is showing; pictures follow as previews_changed events
app.post('/api/previews', (req, res) => {
  const { ids, isForced } = req.body || {};
  if (!Array.isArray(ids)) return res.status(400).json({ success: false, error: 'A list of app ids is required' });
  if (camera.isAvailable && store.getSettings().previews !== false) {
    previews.request(scanner.cachedApps.filter(a => ids.includes(a.id)), { isForced: isForced === true });
  }
  res.json({ success: true, ...previewState() });
});

app.get('/api/previews/:id', (req, res) => {
  const image = previews.imageOf(req.params.id);
  if (!image) return res.status(404).send('No preview');
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=600'); // the address changes with each picture
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.send(image);
});

// Add manual app entry
// ---------------------------------------------------------------------------
// Watchdog: alarm when a watched service stops listening
// ---------------------------------------------------------------------------

app.get('/api/watchlist', (req, res) => {
  res.json({ success: true, ...watchdog.snapshot(store.getWatchlist()) });
});

app.post('/api/watchlist', (req, res) => {
  try {
    const { label, matchType, value, graceScans } = req.body || {};
    if (value === undefined || value === null || value === '') {
      return res.status(400).json({ success: false, error: 'A target value is required' });
    }
    const entry = store.addWatch({ label, matchType, value, graceScans });
    if (!entry) return res.status(400).json({ success: false, error: 'Invalid watch target' });

    const snapshot = evaluateWatchdog(scanner.cachedApps || []);
    broadcastSse('watchlist_changed', snapshot);
    res.json({ success: true, watch: entry, ...snapshot });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/watchlist/:id', (req, res) => {
  try {
    const entry = store.updateWatch(req.params.id, req.body || {});
    if (!entry) return res.status(404).json({ success: false, error: 'Watch not found' });

    const snapshot = evaluateWatchdog(scanner.cachedApps || []);
    broadcastSse('watchlist_changed', snapshot);
    res.json({ success: true, watch: entry, ...snapshot });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.delete('/api/watchlist/:id', (req, res) => {
  try {
    const removed = store.removeWatch(req.params.id);
    const snapshot = evaluateWatchdog(scanner.cachedApps || []);
    broadcastSse('watchlist_changed', snapshot);
    res.json({ success: true, removed, ...snapshot });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/apps/manual', (req, res) => {
  try {
    const { port, name, url, category, framework, notes, tags } = req.body;
    if (!port && !url) {
      return res.status(400).json({ success: false, error: 'Port or URL is required' });
    }

    const entry = store.addManualApp({
      port: Number(port) || 0,
      name,
      url,
      category,
      framework,
      notes,
      tags: Array.isArray(tags) ? tags : (tags ? tags.split(',').map(t => t.trim()) : [])
    });

    broadcastSse('manual_added', entry);
    res.json({ success: true, app: entry });
  } catch (err) {
    res.status(errorStatus(err)).json({ success: false, error: err.message });
  }
});

// Remove manual app entry
app.delete('/api/apps/manual/:id', (req, res) => {
  try {
    const id = req.params.id;
    store.removeManualApp(id);
    broadcastSse('manual_removed', { id });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Kill process
app.post('/api/actions/kill', async (req, res) => {
  try {
    const { pid, signal } = req.body;
    if (!pid) return res.status(400).json({ success: false, error: 'PID is required' });

    const result = await actions.killProcess(pid, signal || 'SIGTERM');
    
    // Trigger immediate rescan after short delay to let process terminate
    setTimeout(async () => {
      const apps = await scanner.scan(PORT);
      broadcastSse('apps_updated', { apps, count: apps.length, timestamp: scanner.lastScanTime });
    }, 600);

    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

function parsePort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

// What is using this port right now?
app.get('/api/ports/:port', async (req, res) => {
  const port = parsePort(req.params.port);
  if (!port) return res.status(400).json({ success: false, error: 'Enter a port between 1 and 65535' });
  try {
    const { isFree, holders } = await inspectPort(port, PORT);
    const titleOf = (pid) => scanner.cachedApps.find(a => a.port === port && a.pid === pid)?.title || null;
    res.json({
      success: true,
      port,
      isFree,
      holders: holders.map(({ stopPids, ...holder }) => ({ ...holder, title: titleOf(holder.pid) || holder.processName }))
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Stop what holds a port and confirm that the port is free
app.post('/api/ports/:port/free', async (req, res) => {
  const port = parsePort(req.params.port);
  const { pids, force } = req.body || {};
  if (!port || !Array.isArray(pids) || pids.length === 0 || !pids.every(Number.isInteger)) {
    return res.status(400).json({ success: false, error: 'A port and the pids to stop are required' });
  }
  try {
    const { stopped } = await freePort({ port, pids, force: force === true, ownPort: PORT });
    res.json({ success: true, port, stopped });
  } catch (err) {
    const isExpected = err instanceof ReclaimError;
    res.status(isExpected ? 409 : 500).json({ success: false, code: isExpected ? err.code : null, error: err.message });
  }
  // A scan already under way still lists the old process
  await scanner.currentScanPromise;
  const apps = await scanner.scan(PORT);
  broadcastSse('apps_updated', { apps, count: apps.length, timestamp: scanner.lastScanTime });
});

// Open URL in default browser
app.post('/api/actions/open-url', async (req, res) => {
  try {
    const { url } = req.body;
    const result = await actions.openUrl(url);
    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Open folder in the OS file manager, terminal or IDE
app.post('/api/actions/open-folder', async (req, res) => {
  try {
    const { path: folderPath, app: targetApp } = req.body;
    const result = await actions.openFolder(folderPath, targetApp || 'FileManager');
    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// An SVG opened directly could otherwise run its scripts as AppMap
const ICON_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";

// Serve local project icons discovered on disk by scanner
app.get('/api/app-icon/:port', (req, res) => {
  try {
    const port = parseInt(req.params.port, 10);
    const iconPath = scanner.getLocalIcon(port);
    if (!iconPath || !fs.existsSync(iconPath)) {
      return res.status(404).send('Icon not found');
    }
    const ext = path.extname(iconPath).toLowerCase();
    const mimeTypes = {
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.ico': 'image/x-icon',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp'
    };
    res.setHeader('Content-Type', mimeTypes[ext] || 'application/octet-stream');
    res.setHeader('Content-Security-Policy', ICON_CSP);
    res.setHeader('Cache-Control', 'public, max-age=600');
    fs.createReadStream(iconPath).pipe(res);
  } catch (_) {
    res.status(500).send('Error');
  }
});

// Proxy favicon to bypass CORS / SSL issues on localhost dev ports
app.get('/api/favicon-proxy', (req, res) => {
  const targetUrl = req.query.url;
  if (!targetUrl) return res.status(400).send('Missing url parameter');
  if (targetUrl.startsWith('data:')) {
    return res.redirect(targetUrl);
  }
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch (_) {
    return res.status(400).send('Invalid url parameter');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) {
    return res.status(400).send('Invalid url parameter');
  }

  try {
    let finished = false;

    const proxyReq = (parsed.protocol === 'https:' ? https : http).get(parsed, { timeout: 1500, rejectUnauthorized: false }, (remoteRes) => {
      if (finished || res.headersSent) return;
      finished = true;
      if (remoteRes.statusCode === 200) {
        // Never relay a page or script under AppMap's own address
        const type = String(remoteRes.headers['content-type'] || '');
        res.set('Content-Type', type.startsWith('image/') ? type : 'image/x-icon');
        res.set('Content-Security-Policy', ICON_CSP);
        res.set('Cache-Control', 'public, max-age=300');
        remoteRes.pipe(res);
      } else {
        res.status(404).send('Not found');
      }
    });

    // An app may answer every path with a stream that never ends
    res.on('close', () => proxyReq.destroy());

    proxyReq.on('error', () => {
      if (finished || res.headersSent) return;
      finished = true;
      res.status(404).send('Failed to fetch favicon');
    });

    proxyReq.on('timeout', () => {
      if (finished || res.headersSent) return;
      finished = true;
      proxyReq.destroy();
      res.status(408).send('Timeout');
    });
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).send('Error');
    }
  }
});

// SSE endpoint for live reactive updates
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  sseClients.add(res);

  // Send initial handshake
  res.write(`event: connected\ndata: ${JSON.stringify({ port: PORT, time: Date.now() })}\n\n`);

  req.on('close', () => {
    sseClients.delete(res);
  });
});

// Background periodic scanner (every 4 seconds)
let previousPortsSignature = '';
setInterval(async () => {
  try {
    const apps = await scanner.scan(PORT, { isWatched: sseClients.size > 0 });
    const signature = apps.map(a => `${a.port}:${a.pid}:${a.isOnline}:${a.isFavorite}:${a.fingerprint}:${a.hasPortChanged}:${a.customIcon || ''}`).join('|');
    const topologyChanged = signature !== previousPortsSignature;
    previousPortsSignature = signature;

    const watch = evaluateWatchdog(apps);
    previews.prune(apps);

    if (topologyChanged || sseClients.size > 0) {
      broadcastSse('apps_updated', {
        apps,
        count: apps.length,
        timestamp: scanner.lastScanTime,
        primaryLanIp: scanner.primaryLanIp || platform.getPrimaryLanIp(),
        networkIps: scanner.networkIps || platform.getNetworkIps(),
        hostResources: scanner.hostResources || platform.getHostResources(apps),
        watchdog: watch,
        topologyChanged
      });
    }
  } catch (err) {
    console.error('[Background Scanner Error]:', err.message);
  }
}, 4000);

// Fallback to index.html for SPA (Express 5 compatible)
app.use((req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start Server
app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n========================================================`);
  console.log(`  🚀 AppMap Localhost Hub running on http://localhost:${PORT}`);
  console.log(`  📡 Platform: ${platform.PLATFORM} • dashboard ready on port ${PORT}`);
  console.log(`  🔑 Passcode for other devices: ${access.passcode}`);
  console.log(`========================================================\n`);
});
