const fs = require('fs');
const path = require('path');
const { probePort, probeUrl } = require('./prober');
const store = require('./store');
const platform = require('./platform');
const { findConflicts, launchCommand, restartLine, blockedReason } = require('./conflicts');
const { findLeftoverChain } = require('./reclaim');
const { GENERIC_TITLES, chooseName } = require('./naming');
const { assignFamily, normalizeCommand, runsTool } = require('./identity');

// Every request shows up in the app's own log, so an answer is reused for a while
const PROBE_MAX_AGE_MS = 30 * 1000;

// System processes to flag or filter
const SYSTEM_PROCESSES = new Set([
  'spotify', 'onedrive', 'megasync', 'rcvoipmed', 'antigravity', 
  'dropbox', 'google', 'steam', 'stream', 'language_tool_server'
]);

// Program names that reveal the framework, most specific first
const COMMAND_FRAMEWORKS = [
  ['Next.js', 'next', 'next-server'],
  ['Create React App', 'react-scripts'],
  ['Astro', 'astro'],
  ['Nuxt', 'nuxt', 'nuxi'],
  ['SvelteKit', 'svelte-kit'],
  ['Vite', 'vite'],
  ['FastAPI', 'uvicorn', 'fastapi'],
  ['Flask', 'flask'],
  ['Django', 'django', 'django-admin', 'manage\\.py runserver'],
  ['Streamlit', 'streamlit'],
  ['Ollama', 'ollama'],
  ['Jupyter', 'jupyter', 'jupyter-lab', 'jupyter-notebook'],
  ['Docker', 'docker', 'docker-proxy', 'dockerd', 'com\\.docker\\.backend']
];

/** A page a person could look at: not a JSON answer, and redirects usually lead to one. */
function hasPage({ isHttp, status, headers }) {
  return Boolean(isHttp) && (/html/i.test(headers?.contentType || '') || (status >= 300 && status < 400));
}

/** An app on both localhost and the network is reachable from the network. */
function widestHost(hosts) {
  return hosts.find(h => h === '*') || hosts.find(h => !isLoopbackHost(h)) || hosts[0];
}

function isLoopbackHost(host) {
  return host === '::1' || host.startsWith('127.');
}

class Scanner {
  constructor() {
    this.cachedApps = [];
    this.lastScanTime = null;
    this.isScanning = false;
    this.currentScanPromise = null;
    this.localIcons = new Map(); // port -> absoluteFilePath on disk
    this.telemetryHistory = new Map(); // pid -> { cpu: number[], memoryMb: number[] }
    this.hostResources = null;
    this.probes = new Map(); // what was probed -> { time, result }
  }

  getLocalIcon(port) {
    return this.localIcons.get(Number(port)) || null;
  }

  /**
   * Discovers listening ports and gathers system + HTTP metadata
   * @param options.isWatched false when no dashboard is open: known apps are then left alone
   * @param options.isForced  true to ask every app again
   */
  async scan(currentDashboardPort = 10000, options = {}) {
    if (this.currentScanPromise) {
      if (this.cachedApps && this.cachedApps.length > 0) {
        return this.cachedApps;
      }
      return this.currentScanPromise;
    }

    this.isScanning = true;
    this.currentScanPromise = this._executeScan(currentDashboardPort, options).finally(() => {
      this.isScanning = false;
      this.currentScanPromise = null;
    });

    return this.currentScanPromise;
  }

  async _executeScan(currentDashboardPort = 10000, options = {}) {
    try {
      const probedKeys = new Set();
      const probe = (key, request, isRemote) => {
        probedKeys.add(key);
        return this.probeOnce(key, request, { ...options, isRemote });
      };

      // 1. Get listening ports (lsof on macOS, ss on Linux, Get-NetTCPConnection on Windows)
      const parsedListeners = platform.listListeners();
      const pids = Array.from(new Set(parsedListeners.map(l => l.pid).filter(Boolean)));

      // 2. Batch get full command lines + process names + live resource telemetry
      const processCommands = platform.getProcessCommands(pids);
      const processNames = platform.getProcessNames(pids);
      const processMetrics = platform.getProcessMetrics(pids);

      // Update bounded 15-sample in-memory rolling telemetry history per active PID
      const activePidSet = new Set(pids);
      for (const oldPid of this.telemetryHistory.keys()) {
        if (!activePidSet.has(oldPid)) {
          this.telemetryHistory.delete(oldPid);
        }
      }
      for (const pid of activePidSet) {
        const m = processMetrics.get(pid);
        if (!m) continue;
        let hist = this.telemetryHistory.get(pid);
        if (!hist) {
          hist = { cpu: [], memoryMb: [] };
          this.telemetryHistory.set(pid, hist);
        }
        hist.cpu.push(m.cpuPercent);
        hist.memoryMb.push(m.memoryMb);
        if (hist.cpu.length > 15) hist.cpu.shift();
        if (hist.memoryMb.length > 15) hist.memoryMb.shift();
      }

      // 3. Batch get working directories (falls back to command-line inference)
      const processCwds = platform.getProcessCwds(pids, processCommands);

      // 4. Group listeners by port to avoid duplicate port entries
      const portMap = new Map();
      for (const listener of parsedListeners) {
        if (!portMap.has(listener.port)) {
          const pid = listener.pid;
          const cwd = processCwds.get(pid) || null;
          const processName = listener.command || processNames.get(pid) || 'unknown';
          const command = processCommands.get(pid) || processName;
          const gitInfo = this.getGitInfo(cwd);
          const hosts = parsedListeners.filter(l => l.port === listener.port && l.pid === pid).map(l => l.host);

          portMap.set(listener.port, {
            port: listener.port,
            host: widestHost(hosts),
            probeHost: hosts.find(isLoopbackHost) || (listener.host === '*' ? '127.0.0.1' : listener.host),
            pid: listener.pid,
            processName,
            command,
            cwd,
            git: gitInfo,
            isSelf: listener.port === Number(currentDashboardPort)
          });
        }
      }

      // 5. Probe ports in parallel for HTTP / latency / metadata
      const entries = Array.from(portMap.values());
      const probed = await Promise.all(entries.map(async (entry) => {
        // Probe HTTP/TCP
        const { port, probeHost, pid } = entry;
        const probeResult = await probe(`${port}|${probeHost}|${pid}`, () => probePort(port, probeHost));
        
        // Read package info & generate stable fingerprint
        const packageInfo = this.getPackageInfo(entry.cwd);
        const baseFingerprint = this.generateFingerprint(entry, probeResult, packageInfo);
        return { entry, probeResult, packageInfo, baseFingerprint };
      }));

      const fingerprints = this.assignFingerprints(probed);

      const probedApps = probed.map(({ entry, probeResult, packageInfo, baseFingerprint }) => {
        const fingerprint = fingerprints.get(entry.port);

        // Check for local project icon on disk
        const localIconPath = this.findLocalIcon(entry.cwd);
        if (localIconPath) {
          this.localIcons.set(entry.port, localIconPath);
        } else {
          this.localIcons.delete(entry.port);
        }

        // Apply custom metadata from store (lookup by port and fingerprint)
        const customMeta = store.getCustomMeta(entry.port, fingerprint) || {};

        // Derived display name
        const displayName = chooseName({
          customTitle: customMeta.title,
          title: probeResult.title,
          status: probeResult.status,
          isHttp: probeResult.isHttp,
          packageName: packageInfo?.name,
          folder: entry.cwd ? path.basename(entry.cwd) : null,
          isProject: Boolean(packageInfo || entry.git),
          processName: entry.processName,
          port: entry.port
        });

        // Category determination
        const category = customMeta.category || this.determineCategory(entry, probeResult);
        const framework = customMeta.framework || probeResult.framework || this.inferFrameworkFromCommand(entry.command);
        const scheme = probeResult.protocol === 'https' ? 'https' : 'http';

        // Register/update in store registry to detect port changes and track history
        const portChangeInfo = store.registerOrUpdateApp({
          fingerprint,
          baseFingerprint,
          port: entry.port,
          title: displayName,
          framework,
          cwd: entry.cwd,
          command: entry.command
        });

        const isFavorite = store.isFavorite(fingerprint, entry.port);

        // Icon resolution hierarchy:
        // 1. User provided customIcon (emoji or image URL)
        // 2. Local icon from project disk (/api/app-icon/:port)
        // 3. Web-probed favicon
        let finalFavicon = probeResult.favicon;
        if (localIconPath) {
          finalFavicon = `/api/app-icon/${entry.port}`;
        }
        if (customMeta.customIcon && (customMeta.customIcon.startsWith('http') || customMeta.customIcon.startsWith('/') || customMeta.customIcon.startsWith('data:'))) {
          finalFavicon = customMeta.customIcon;
        }

        const proc = (entry.processName || '').toLowerCase();
        const isSystemProc = SYSTEM_PROCESSES.has(proc) || proc.includes('electron') || proc.includes('language_') || proc.includes('antigravi');
        const hasRepoCwd = Boolean(entry.cwd && !platform.isSystemPath(entry.cwd));
        const hasWebFramework = Boolean(probeResult.framework && !['unknown'].includes(probeResult.framework));

        // A real dev application is either an active web app, an active API, an AI model, has a project repo, is favorite, or is self/manual
        const isDevApp = Boolean(
          entry.isSelf ||
          entry.isManual ||
          isFavorite ||
          customMeta.title ||
          (
            !isSystemProc && (
              hasRepoCwd ||
              hasWebFramework ||
              (probeResult.isHttp && ['web', 'api', 'ai'].includes(category))
            )
          )
        );

        // Network Binding & URL Scope Classification
        const rawHost = entry.host || '127.0.0.1';
        const isLoopbackOnly = Boolean(rawHost === '127.0.0.1' || rawHost === '::1' || String(rawHost).startsWith('127.'));
        const isNetworkExposed = !isLoopbackOnly;
        let bindingLabel = '';
        if (rawHost === '*' || rawHost === '0.0.0.0' || rawHost === '::') {
          bindingLabel = '0.0.0.0 (All Interfaces)';
        } else if (isLoopbackOnly) {
          bindingLabel = '127.0.0.1 (Local Only)';
        } else {
          bindingLabel = `${rawHost} (Specific IP)`;
        }
        const bindingScope = isLoopbackOnly ? 'local' : 'lan';
        const primaryLanIp = platform.getPrimaryLanIp();
        const localUrl = `${scheme}://localhost:${entry.port}`;
        const lanUrl = isNetworkExposed ? `${scheme}://${primaryLanIp}:${entry.port}` : null;

        // Per-process live resource telemetry & bounded rolling history
        const pidMetrics = entry.pid ? processMetrics.get(entry.pid) : null;
        const pidHistory = entry.pid ? this.telemetryHistory.get(entry.pid) : null;
        const cpuPercent = pidMetrics ? pidMetrics.cpuPercent : 0;
        const memoryMb = pidMetrics ? pidMetrics.memoryMb : 0;
        const memoryPercent = pidMetrics ? pidMetrics.memoryPercent : 0;
        const uptimeSec = pidMetrics ? pidMetrics.uptimeSec : null;
        const uptimeLabel = pidMetrics ? pidMetrics.uptimeLabel : null;
        const history = {
          cpu: pidHistory ? [...pidHistory.cpu] : [],
          memoryMb: pidHistory ? [...pidHistory.memoryMb] : []
        };

        return {
          id: `port_${entry.port}`,
          port: entry.port,
          host: entry.host,
          isLoopbackOnly,
          isNetworkExposed,
          bindingScope,
          bindingLabel,
          primaryLanIp,
          localUrl,
          lanUrl,
          pid: entry.pid,
          processName: entry.processName,
          command: entry.command,
          cwd: entry.cwd,
          cwdBasename: entry.cwd ? path.basename(entry.cwd) : null,
          git: entry.git,
          isSelf: entry.isSelf,
          isDevApp,

          // Live Resource Telemetry
          cpuPercent,
          memoryMb,
          memoryPercent,
          uptimeSec,
          uptimeLabel,
          history,
          
          // Identity & Port Change Tracking
          fingerprint,
          hasPortChanged: Boolean(portChangeInfo.hasPortChanged),
          previousPort: portChangeInfo.previousPort,
          portChangedText: portChangeInfo.hasPortChanged ? `Port shifted: :${portChangeInfo.previousPort} → :${entry.port}` : null,

          // Probing info
          isHttp: probeResult.isHttp,
          isOnline: probeResult.isOnline,
          isRawTcp: probeResult.isRawTcp || false,
          hasPage: !entry.isSelf && hasPage(probeResult),
          status: probeResult.status,
          statusText: probeResult.statusText,
          latencyMs: probeResult.latencyMs,
          title: displayName,
          customTitle: customMeta.title,
          rawTitle: probeResult.title,
          description: customMeta.notes || probeResult.description || packageInfo?.description || null,
          rawDescription: probeResult.description,
          favicon: finalFavicon,
          customIcon: customMeta.customIcon || null,
          framework,
          headers: probeResult.headers,

          // Custom user overrides
          category,
          tags: customMeta.tags || [],
          notes: customMeta.notes || '',
          customUrl: store.normalizeUrl(customMeta.url) || localUrl,
          isFavorite,
          hasCustomMeta: Boolean(customMeta.title || customMeta.customIcon || customMeta.category ||
            customMeta.tags.length || customMeta.notes || customMeta.url || customMeta.framework),
          updatedAt: new Date().toISOString()
        };
      });

      this.addPortConflicts(probedApps);

      // 6. Include Manual Apps from store
      const primaryLanIp = platform.getPrimaryLanIp();
      const manualApps = await Promise.all(store.getManualApps().map(async (m) => {
        // Entries saved before validation existed may hold an unusable address
        const url = store.normalizeUrl(m.url || `http://localhost:${m.port}`);
        const hostname = url ? new URL(url).hostname : '';
        const manualIsLoopback = !url || ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
        const result = url
          ? await probe(url, () => probeUrl(url, manualIsLoopback ? 1500 : 3000), !manualIsLoopback)
          : { isHttp: false, isOnline: false, status: null, statusText: 'Invalid URL', latencyMs: 0 };
        return {
          id: m.id,
          port: m.port,
          fingerprint: `manual:${m.id}`,
          hasPortChanged: false,
          previousPort: null,
          portChangedText: null,
          host: manualIsLoopback ? '127.0.0.1' : hostname,
          isLoopbackOnly: manualIsLoopback,
          isNetworkExposed: !manualIsLoopback,
          bindingScope: manualIsLoopback ? 'local' : 'lan',
          bindingLabel: manualIsLoopback ? '127.0.0.1 (Local Only)' : 'Remote / Custom',
          primaryLanIp,
          localUrl: `http://localhost:${m.port}`,
          lanUrl: manualIsLoopback ? null : url,
          pid: null,
          processName: 'Manual Entry',
          command: m.notes || 'User defined service',
          cwd: null,
          cwdBasename: null,
          git: null,
          isSelf: false,
          isManual: true,
          isDevApp: true,
          cpuPercent: 0,
          memoryMb: 0,
          memoryPercent: 0,
          uptimeSec: null,
          uptimeLabel: null,
          history: { cpu: [], memoryMb: [] },
          isHttp: result.isHttp,
          isOnline: result.isOnline,
          isRawTcp: result.isRawTcp || false,
          hasPage: hasPage(result),
          status: result.status,
          statusText: result.statusText,
          latencyMs: result.latencyMs,
          title: m.name,
          customTitle: m.name,
          rawTitle: m.name,
          description: m.notes,
          rawDescription: m.notes,
          favicon: m.customIcon || null,
          customIcon: m.customIcon || null,
          framework: m.framework,
          category: m.category || 'web',
          tags: m.tags || [],
          notes: m.notes || '',
          customUrl: url || `http://localhost:${m.port}`,
          isFavorite: store.isFavorite(`manual:${m.id}`, m.port),
          hasCustomMeta: true,
          updatedAt: m.createdAt
        };
      }));

      for (const key of this.probes.keys()) {
        if (!probedKeys.has(key)) this.probes.delete(key);
      }

      // Combine and sort: Hub first, then favorites, then dev apps, then port ascending
      const allApps = [...probedApps, ...manualApps].sort((a, b) => {
        if (a.isSelf && !b.isSelf) return -1;
        if (!a.isSelf && b.isSelf) return 1;
        if (a.isFavorite && !b.isFavorite) return -1;
        if (!a.isFavorite && b.isFavorite) return 1;
        if (a.isDevApp && !b.isDevApp) return -1;
        if (!a.isDevApp && b.isDevApp) return 1;
        return a.port - b.port;
      });

      this.cachedApps = allApps;
      this.lastScanTime = new Date().toISOString();
      this.primaryLanIp = primaryLanIp;
      this.networkIps = platform.getNetworkIps();
      this.hostResources = platform.getHostResources(allApps);
      return allApps;
    } catch (err) {
      console.error('[Scanner] Scan error:', err);
      return this.cachedApps;
    }
  }

  /** Marks leftover servers, and apps that had to move because of another process. */
  addPortConflicts(apps) {
    const table = platform.getProcessTable();
    for (const app of apps) {
      app.isLeftover = Boolean(!app.isSelf && app.pid && findLeftoverChain(app.pid, app.cwd, table));
      app.restartLine = restartLine(app.cwd, launchCommand(app.pid, table));
      app.portConflict = null;
    }
    const byPort = new Map(apps.map(a => [a.port, a]));
    for (const [port, wantedPort] of findConflicts(apps, table)) {
      const holder = byPort.get(wantedPort);
      byPort.get(port).portConflict = {
        wantedPort,
        holder: {
          pid: holder.pid,
          title: holder.title,
          processName: holder.processName,
          cwd: holder.cwd,
          branch: holder.git?.branch || null,
          uptimeLabel: holder.uptimeLabel,
          isLeftover: holder.isLeftover,
          blockedReason: blockedReason(holder)
        }
      };
    }
  }

  /** Gives every listening port its own stable identity. */
  assignFingerprints(probed) {
    const families = new Map();
    for (const { entry, baseFingerprint } of probed) {
      if (!families.has(baseFingerprint)) families.set(baseFingerprint, []);
      families.get(baseFingerprint).push({
        port: entry.port,
        cwd: entry.cwd,
        command: normalizeCommand(entry.command)
      });
    }
    const result = new Map();
    for (const [base, members] of families) {
      for (const [port, fingerprint] of assignFamily(base, members, store.getFamily(base))) {
        result.set(port, fingerprint);
      }
    }
    return result;
  }

  /**
   * Reuses the last answer from the same process where possible. Apps that did
   * not answer properly are usually starting up, so an open dashboard asks those
   * again on every scan. Remote addresses are never asked that often.
   */
  async probeOnce(key, request, { isWatched = true, isForced = false, isRemote = false }) {
    const cached = this.probes.get(key);
    if (cached && !isForced) {
      const { result } = cached;
      const isSettled = result.isRawTcp || (result.isHttp && result.status < 500);
      if (isSettled && !isWatched) return result;
      const maxAgeMs = isSettled || isRemote || !isWatched ? PROBE_MAX_AGE_MS : 0;
      if (Date.now() - cached.time < maxAgeMs) return result;
    }
    const result = await request();
    this.probes.set(key, { time: Date.now(), result });
    return result;
  }

  /**
   * Safely reads git repo and branch info by checking directory files
   */
  getGitInfo(cwd) {
    if (!cwd) return null;

    try {
      const gitDir = path.join(cwd, '.git');
      if (!fs.existsSync(gitDir)) return null;

      let branch = null;
      let headFile = '';

      const stat = fs.statSync(gitDir);
      if (stat.isDirectory()) {
        const headPath = path.join(gitDir, 'HEAD');
        if (fs.existsSync(headPath)) {
          headFile = fs.readFileSync(headPath, 'utf8').trim();
        }
      } else if (stat.isFile()) {
        // Submodule or worktree
        const content = fs.readFileSync(gitDir, 'utf8').trim();
        const gitDirRef = content.replace(/^gitdir:\s*/, '');
        const realHead = path.resolve(cwd, gitDirRef, 'HEAD');
        if (fs.existsSync(realHead)) {
          headFile = fs.readFileSync(realHead, 'utf8').trim();
        }
      }

      if (headFile.startsWith('ref: refs/heads/')) {
        branch = headFile.replace('ref: refs/heads/', '');
      } else if (headFile.length >= 7) {
        branch = headFile.substring(0, 7); // detached commit sha
      }

      return {
        repoName: path.basename(cwd),
        branch: branch || 'detached'
      };
    } catch (_) {
      return null;
    }
  }

  /**
   * Reads package.json in working directory if available
   */
  getPackageInfo(cwd) {
    if (!cwd) return null;
    try {
      const p = path.join(cwd, 'package.json');
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, 'utf8');
        const parsed = JSON.parse(raw);
        return {
          name: parsed.name || null,
          description: parsed.description || null
        };
      }
    } catch (_) {}
    return null;
  }

  /**
   * Looks for local icon or logo files on disk in the project directory
   */
  findLocalIcon(cwd) {
    if (!cwd) return null;
    const candidates = [
      path.join(cwd, 'public', 'favicon.svg'),
      path.join(cwd, 'public', 'favicon.png'),
      path.join(cwd, 'public', 'favicon.ico'),
      path.join(cwd, 'public', 'vite.svg'),
      path.join(cwd, 'public', 'logo.svg'),
      path.join(cwd, 'public', 'logo.png'),
      path.join(cwd, 'client', 'public', 'favicon.svg'),
      path.join(cwd, 'client', 'public', 'favicon.png'),
      path.join(cwd, 'static', 'favicon.png'),
      path.join(cwd, 'static', 'favicon.ico'),
      path.join(cwd, 'app', 'favicon.ico'),
      path.join(cwd, 'src', 'favicon.ico'),
      path.join(cwd, 'favicon.png'),
      path.join(cwd, 'favicon.ico')
    ];

    for (const file of candidates) {
      if (fs.existsSync(file)) {
        return file;
      }
    }

    try {
      const pubDir = path.join(cwd, 'public');
      if (fs.existsSync(pubDir)) {
        const files = fs.readdirSync(pubDir);
        for (const f of files) {
          if (/logo.*\.(png|svg|webp|ico)$/i.test(f)) {
            return path.join(pubDir, f);
          }
        }
      }
    } catch (_) {}

    return null;
  }

  /**
   * Computes a stable fingerprint to identify an app across port changes
   */
  generateFingerprint(entry, probeResult, packageInfo) {
    // 1. Project package identity
    if (packageInfo && packageInfo.name) {
      return `pkg:${packageInfo.name}`;
    }

    // 2. Project directory on disk (if real repo/codebase, not root, home or OS/app install dir)
    const resolvedCwd = entry.cwd ? path.resolve(entry.cwd) : '';
    const isGenericDir = !resolvedCwd || platform.isSystemPath(resolvedCwd);

    if (!isGenericDir) {
      // Normalize case on Windows so C:\Work and c:\work share a fingerprint
      return `cwd:${platform.IS_WIN ? resolvedCwd.toLowerCase() : resolvedCwd}`;
    }

    // 3. Webpage title if meaningful
    const title = (probeResult?.title || '').trim();
    if (title && !GENERIC_TITLES.has(title.toLowerCase())) {
      return `web:${title.toLowerCase()}`;
    }

    // 4. Command identity
    if (entry.command) {
      const cleanCmd = normalizeCommand(entry.command);
      if (cleanCmd.length > 5 && !cleanCmd.includes('/Applications/')) {
        return `cmd:${cleanCmd.slice(0, 80)}`;
      }
    }

    // 5. Port fallback
    return `port:${entry.port}`;
  }

  /**
   * Infer framework from process command
   */
  inferFrameworkFromCommand(command) {
    if (!command) return null;
    const cmd = command.toLowerCase();

    const tool = COMMAND_FRAMEWORKS.find(([, ...names]) => runsTool(command, ...names));
    if (tool) return tool[0];
    if (cmd.includes('node') && cmd.includes('server')) return 'Node Server';
    if (cmd.includes('python')) return 'Python Script';

    return null;
  }

  /**
   * Categorize application based on process name, port, framework and probe
   */
  determineCategory(entry, probe) {
    const cmd = (entry.command || '').toLowerCase();
    const proc = (entry.processName || '').toLowerCase();
    const port = entry.port;

    // AI & Local LLMs
    if (
      port === 11434 ||
      proc.includes('ollama') ||
      cmd.includes('ollama') ||
      cmd.includes('langchain') ||
      cmd.includes('transformers') ||
      cmd.includes('torch') ||
      (probe.title && probe.title.toLowerCase().includes('ollama'))
    ) {
      return 'ai';
    }

    // Databases
    if (
      [5432, 6379, 27017, 3306, 9200, 5672, 8529, 7474].includes(port) ||
      proc.includes('postgres') ||
      proc.includes('redis') ||
      proc.includes('mongod') ||
      proc.includes('mysqld')
    ) {
      return 'db';
    }

    // Web App (Vite, Next, React, static server, port 3000, 5173, etc.)
    if (
      probe.framework === 'Vite' ||
      probe.framework === 'Next.js' ||
      probe.framework === 'React' ||
      probe.framework === 'Astro' ||
      probe.framework === 'Vue' ||
      probe.framework === 'Svelte' ||
      runsTool(cmd, 'vite', 'next', 'next-server', 'webpack', 'webpack-dev-server') ||
      (port >= 3000 && port <= 3999 && probe.isHttp && probe.status === 200) ||
      (port >= 5170 && port <= 5190 && probe.isHttp)
    ) {
      return 'web';
    }

    // API / Backend (FastAPI, Flask, Express, Django, etc.)
    if (
      probe.framework === 'FastAPI' ||
      probe.framework === 'Express' ||
      probe.framework === 'Flask' ||
      probe.framework === 'Django' ||
      runsTool(cmd, 'uvicorn', 'gunicorn', 'flask', 'django', 'django-admin', 'manage\\.py runserver') ||
      (port >= 8000 && port <= 8999 && probe.isHttp)
    ) {
      return 'api';
    }

    // System / Background / Desktop Apps
    if (SYSTEM_PROCESSES.has(proc) || proc.includes('electron') || proc.includes('language_')) {
      return 'system';
    }

    // Default heuristics based on HTTP status
    if (probe.isHttp && probe.status) {
      return 'web';
    }

    return 'tools';
  }
}

module.exports = new Scanner();
