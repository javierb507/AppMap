/**
 * Cross-platform system layer for AppMap.
 *
 * Provides a uniform API on macOS (darwin), Linux and Windows (win32) for:
 *   - listListeners()          -> [{ port, host, pid, command }]
 *   - getProcessCommands(pids) -> Map<pid, fullCommandLine>
 *   - getProcessNames(pids)    -> Map<pid, shortProcessName>
 *   - getProcessCwds(pids, commands) -> Map<pid, workingDirectory>
 *   - getProcessTable()        -> Map<pid, { pid, ppid, command, startMs? }>
 *   - isServiceManaged(pid)    -> true if launchd/systemd runs it as a service
 *   - isSystemPath(dir)        -> true for root/home/OS/app-install dirs
 *   - launch helpers used by actions.js
 *
 * Every external command is executed with stderr ignored and a timeout, and
 * every function degrades gracefully (returns empty results) when a tool is
 * missing, so the dashboard keeps working with partial data.
 */
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PLATFORM = process.platform; // 'darwin' | 'linux' | 'win32' | ...
const IS_WIN = PLATFORM === 'win32';
const IS_MAC = PLATFORM === 'darwin';
const IS_LINUX = PLATFORM === 'linux';

/**
 * Run a command synchronously and return stdout. Never throws: if the command
 * exits non-zero but produced output (e.g. lsof with vanished PIDs) the
 * partial stdout is returned; if the binary is missing, '' is returned.
 */
function run(file, args, timeout = 4000) {
  try {
    const defaultPaths = ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', '/opt/homebrew/bin'];
    const currentPath = process.env.PATH || '';
    const mergedPath = currentPath
      ? `${currentPath}:${defaultPaths.join(':')}`
      : defaultPaths.join(':');

    return execFileSync(file, args, {
      encoding: 'utf8',
      timeout,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: {
        ...process.env,
        PATH: mergedPath,
        LC_ALL: 'C',
        LANG: 'C'
      }
    });
  } catch (err) {
    return (err && typeof err.stdout === 'string') ? err.stdout : '';
  }
}

function runPowerShell(script, timeout = 10000) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], timeout);
}

function parseJsonArray(raw) {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    return parsed ? [parsed] : [];
  } catch (_) {
    return [];
  }
}

/** Split "host:port" / "[::1]:port" / "*:port" / "127.0.0.1%lo:53" */
function splitHostPort(addr) {
  if (!addr) return null;
  const m = String(addr).match(/^(?:\[?(.*?)\]?)(?:%[^:\]]+)?:(\d+)$/);
  if (!m) return null;
  const port = parseInt(m[2], 10);
  if (isNaN(port)) return null;
  let host = m[1] || '*';
  if (host === '0.0.0.0' || host === '::' || host === '') host = '*';
  return { host, port };
}

function stripExe(name) {
  return (name || '').replace(/\.exe$/i, '');
}

// ---------------------------------------------------------------------------
// Listening TCP ports
// ---------------------------------------------------------------------------

function parseLsofListeners(raw) {
  const listeners = [];
  for (const line of raw.split('\n')) {
    if (!line || line.startsWith('COMMAND')) continue;
    const match = line.match(/^(\S+)\s+(\d+)\s+.*?\sTCP\s+(\S+)(?:\s+\(LISTEN\))?/i);
    if (!match) continue;
    const hp = splitHostPort(match[3]);
    const pid = parseInt(match[2], 10);
    if (hp && !isNaN(pid)) {
      listeners.push({ command: match[1].replace(/\\x20/g, ' '), pid, host: hp.host, port: hp.port });
    }
  }
  return listeners;
}

function listListenersLsof() {
  return parseLsofListeners(run('lsof', ['-iTCP', '-sTCP:LISTEN', '-n', '-P'], 5000));
}

/** Linux: `ss -ltnpH` → LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=123,fd=21)) */
function listListenersSs() {
  return parseSsListeners(run('ss', ['-ltnpH'], 4000));
}

function parseSsListeners(raw) {
  const listeners = [];
  for (const line of raw.split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 4) continue;
    const hp = splitHostPort(cols[3]);
    if (!hp) continue;
    // Forked workers share one socket, so a port can list several processes
    const owners = [...line.matchAll(/\("([^"]+)",pid=(\d+)/g)]
      .map(m => ({ command: m[1], pid: parseInt(m[2], 10) }));
    if (owners.length === 0) owners.push({ command: 'unknown', pid: null });
    for (const owner of owners) listeners.push({ ...owner, host: hp.host, port: hp.port });
  }
  return listeners;
}

/** Windows: Get-NetTCPConnection (locale independent), fallback to netstat. */
function listListenersWindows() {
  const ps = runPowerShell(
    'Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | ' +
    'Select-Object LocalAddress,LocalPort,OwningProcess | ConvertTo-Json -Compress'
  );
  let listeners = parseJsonArray(ps).map(r => {
    let host = String(r.LocalAddress || '*');
    if (host === '0.0.0.0' || host === '::') host = '*';
    return { command: null, pid: Number(r.OwningProcess) || null, host, port: Number(r.LocalPort) };
  }).filter(l => l.port);

  if (listeners.length === 0) {
    // netstat state names are localized, so detect listeners by the
    // "any" foreign address (0.0.0.0:0 / [::]:0) instead of "LISTENING".
    const raw = run('netstat', ['-ano', '-p', 'TCP'], 5000) + run('netstat', ['-ano', '-p', 'TCPv6'], 5000);
    for (const line of raw.split('\n')) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 5 || !/^TCP/i.test(cols[0])) continue;
      if (!/^(0\.0\.0\.0|\[::\]):0$/.test(cols[2])) continue;
      const hp = splitHostPort(cols[1]);
      const pid = parseInt(cols[cols.length - 1], 10);
      if (hp) listeners.push({ command: null, pid: isNaN(pid) ? null : pid, host: hp.host, port: hp.port });
    }
  }
  return listeners;
}

function listListeners() {
  let listeners = [];
  if (IS_WIN) {
    listeners = listListenersWindows();
  } else if (IS_LINUX) {
    listeners = listListenersSs();
    if (listeners.length === 0) listeners = listListenersLsof();
  } else {
    listeners = listListenersLsof();
  }
  // Ignore PID 0/4 (Windows "System"/kernel) as they are not killable apps
  return listeners.filter(l => l.port > 0);
}

// ---------------------------------------------------------------------------
// Process information
// ---------------------------------------------------------------------------

let winProcCache = { time: 0, rows: [] };
const winCpuSamples = new Map(); // pid -> { ticks100ns, timeMs }
const linuxCpuSamples = new Map(); // pid -> { ticks, startTicks, timeMs, cpuPercent }

const LINUX_MS_PER_TICK = 10; // /proc counts in 1/100 s on every mainstream build
const MIN_CPU_WINDOW_MS = 1000;

function getWindowsProcesses() {
  // One PowerShell call is expensive (~0.5s); share it between name/command/metrics lookups.
  if (Date.now() - winProcCache.time < 1500) return winProcCache.rows;
  const raw = runPowerShell(
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,WorkingSetSize,KernelModeTime,UserModeTime,CreationDate | ConvertTo-Json -Compress'
  );
  winProcCache = { time: Date.now(), rows: parseJsonArray(raw) };
  return winProcCache.rows;
}

/**
 * Parse POSIX ps elapsed time format [[dd-]hh:]mm:ss into total seconds.
 */
function parseEtimeToSeconds(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const clean = raw.trim();
  if (!clean) return null;

  let days = 0;
  let timePart = clean;
  if (clean.includes('-')) {
    const parts = clean.split('-');
    days = parseInt(parts[0], 10) || 0;
    timePart = parts[1] || '0:0';
  }

  const segs = timePart.split(':').map(s => parseInt(s, 10));
  if (segs.some(isNaN)) return null;

  let hours = 0, minutes = 0, seconds = 0;
  if (segs.length === 3) {
    [hours, minutes, seconds] = segs;
  } else if (segs.length === 2) {
    [minutes, seconds] = segs;
  } else if (segs.length === 1) {
    [seconds] = segs;
  } else {
    return null;
  }

  return (days * 86400) + (hours * 3600) + (minutes * 60) + seconds;
}

/**
 * Format elapsed seconds into a concise developer-friendly label (e.g. "42s", "18m", "2h 14m", "3d 5h").
 */
function formatUptime(seconds) {
  if (seconds === null || seconds === undefined || isNaN(seconds) || seconds < 0) return null;
  const sec = Math.floor(seconds);
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

/**
 * Parse `ps -o pid=,%cpu=,rss=,etime=` output into a Map<pid, metrics>.
 */
function parsePsMetrics(raw, totalMemBytes = os.totalmem()) {
  const map = new Map();
  if (!raw) return map;
  const totalMemMb = totalMemBytes > 0 ? (totalMemBytes / (1024 * 1024)) : 16384;

  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^(\d+)\s+([\d.,]+)\s+(\d+)\s+(\S+)/);
    if (!match) continue;
    const pid = parseInt(match[1], 10);
    if (isNaN(pid)) continue;

    const cpuRaw = parseFloat(match[2].replace(',', '.'));
    const rssKb = parseInt(match[3], 10);
    const etimeStr = match[4];

    const cpuPercent = isNaN(cpuRaw) ? 0 : Math.round(cpuRaw * 10) / 10;
    const memoryMb = isNaN(rssKb) ? 0 : Math.round((rssKb / 1024) * 10) / 10;
    const memoryPercent = totalMemMb > 0 ? Math.round((memoryMb / totalMemMb) * 1000) / 10 : 0;
    const uptimeSec = parseEtimeToSeconds(etimeStr);

    map.set(pid, {
      cpuPercent,
      memoryMb,
      memoryPercent,
      uptimeSec,
      uptimeLabel: formatUptime(uptimeSec)
    });
  }
  return map;
}

/** CPU ticks used so far and the start time, from /proc/<pid>/stat. */
function parseProcStat(raw) {
  // The name in parentheses may itself hold spaces and parentheses
  const fields = String(raw || '').slice(String(raw || '').lastIndexOf(')') + 2).split(' ');
  const [utime, stime, startTicks] = [fields[11], fields[12], fields[19]].map(Number);
  return [utime, stime, startTicks].every(Number.isFinite) ? { ticks: utime + stime, startTicks } : null;
}

/**
 * CPU % since the previous sample, where 100 is one full core. Returns null
 * until there are two samples of the same process.
 */
function linuxCpuPercent(pid, stat, nowMs) {
  const prev = linuxCpuSamples.get(pid);
  const isSameProcess = prev && prev.startTicks === stat.startTicks;
  // Too short a window turns one 10 ms tick into a spike
  if (isSameProcess && nowMs - prev.timeMs < MIN_CPU_WINDOW_MS) return prev.cpuPercent;

  let cpuPercent = null;
  if (isSameProcess) {
    const usedMs = (stat.ticks - prev.ticks) * LINUX_MS_PER_TICK;
    cpuPercent = Math.max(0, Math.round((usedMs / (nowMs - prev.timeMs)) * 1000) / 10);
  }
  linuxCpuSamples.set(pid, { ...stat, timeMs: nowMs, cpuPercent });
  return cpuPercent;
}

/** ps on Linux averages CPU over the whole life of a process, so measure it here. */
function applyLinuxCpu(metrics) {
  const nowMs = Date.now();
  for (const [pid, m] of metrics) {
    let stat = null;
    try { stat = parseProcStat(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch (_) { /* process gone */ }
    const cpuPercent = stat && linuxCpuPercent(pid, stat, nowMs);
    if (cpuPercent != null) m.cpuPercent = cpuPercent;
  }
  for (const [pid, sample] of linuxCpuSamples) {
    if (nowMs - sample.timeMs > 60 * 1000) linuxCpuSamples.delete(pid);
  }
}

/**
 * Batch retrieve per-process resource telemetry (CPU %, RAM MB, RAM %, uptime) for a list of PIDs.
 */
function getProcessMetrics(pids = []) {
  const wanted = Array.from(new Set(pids.map(Number).filter(p => p && !isNaN(p))));
  if (wanted.length === 0) return new Map();

  const totalMemBytes = os.totalmem();
  const totalMemMb = totalMemBytes > 0 ? (totalMemBytes / (1024 * 1024)) : 16384;

  if (IS_WIN) {
    const map = new Map();
    const wantedSet = new Set(wanted);
    const nowMs = Date.now();
    const cpuCores = Math.max(1, (os.cpus() || []).length || 1);

    for (const p of getWindowsProcesses()) {
      const pid = Number(p.ProcessId);
      if (!wantedSet.has(pid)) continue;

      const wsBytes = Number(p.WorkingSetSize) || 0;
      const memoryMb = Math.round((wsBytes / (1024 * 1024)) * 10) / 10;
      const memoryPercent = totalMemMb > 0 ? Math.round((memoryMb / totalMemMb) * 1000) / 10 : 0;

      // Delta CPU calculation from KernelModeTime + UserModeTime (100ns units)
      const ticks100ns = (Number(p.KernelModeTime) || 0) + (Number(p.UserModeTime) || 0);
      const prev = winCpuSamples.get(pid);
      let cpuPercent = 0;
      if (prev && nowMs > prev.timeMs && ticks100ns >= prev.ticks100ns) {
        const deltaCpuMs = (ticks100ns - prev.ticks100ns) / 1e4;
        const deltaWallMs = nowMs - prev.timeMs;
        cpuPercent = Math.min(100 * cpuCores, Math.max(0, Math.round(((deltaCpuMs / (deltaWallMs * cpuCores)) * 100) * 10) / 10));
      }
      winCpuSamples.set(pid, { ticks100ns, timeMs: nowMs });

      let uptimeSec = null;
      const startMs = parseCimDate(p.CreationDate);
      if (startMs) uptimeSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));

      map.set(pid, {
        cpuPercent,
        memoryMb,
        memoryPercent,
        uptimeSec,
        uptimeLabel: formatUptime(uptimeSec)
      });
    }

    // Prune dead PIDs from winCpuSamples
    for (const oldPid of winCpuSamples.keys()) {
      if (!wantedSet.has(oldPid)) winCpuSamples.delete(oldPid);
    }

    return map;
  }

  // macOS & Linux: single batched ps invocation for wanted PIDs
  let raw = run('ps', ['-ww', '-p', wanted.join(','), '-o', 'pid=,%cpu=,rss=,etime='], 3000);
  let parsed = parsePsMetrics(raw, totalMemBytes);

  if (parsed.size === 0) {
    raw = run('ps', ['-ww', '-eo', 'pid=,%cpu=,rss=,etime='], 3000);
    const all = parsePsMetrics(raw, totalMemBytes);
    const wantedSet = new Set(wanted);
    parsed = new Map();
    for (const [pid, m] of all.entries()) {
      if (wantedSet.has(pid)) parsed.set(pid, m);
    }
  }

  if (IS_LINUX) applyLinuxCpu(parsed);
  return parsed;
}

/**
 * Parse `vm_stat` output into reclaimable (available) bytes, or null if unparseable.
 */
function parseVmStatAvailableBytes(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const pageSize = parseInt((raw.match(/page size of (\d+) bytes/) || [])[1], 10);
  if (!pageSize) return null;
  const pages = (name) => {
    const m = raw.match(new RegExp(`^${name}:\\s+(\\d+)`, 'm'));
    return m ? parseInt(m[1], 10) : 0;
  };
  const available = pages('Pages free') + pages('Pages inactive')
    + pages('Pages speculative') + pages('Pages purgeable');
  return available > 0 ? available * pageSize : null;
}

/**
 * Bytes the host can still hand out. On macOS `os.freemem()` counts only fully
 * free pages, so it reports ~99% RAM used on an idle machine; vm_stat's
 * inactive/speculative/purgeable pages are reclaimable and belong in "free".
 */
function getAvailableMemoryBytes() {
  if (IS_MAC) {
    const available = parseVmStatAvailableBytes(run('vm_stat', [], 2000));
    if (available) return available;
  }
  return os.freemem();
}

/**
 * Compute host-level memory & CPU summary alongside PID-deduplicated tracked apps totals.
 */
function getHostResources(trackedApps = []) {
  const totalBytes = os.totalmem() || 0;
  const freeBytes = getAvailableMemoryBytes() || 0;
  const usedBytes = Math.max(0, totalBytes - freeBytes);

  const hostTotalMemoryMb = Math.round(totalBytes / (1024 * 1024));
  const hostTotalMemoryGb = Math.round((totalBytes / (1024 * 1024 * 1024)) * 10) / 10;
  const hostUsedMemoryMb = Math.round(usedBytes / (1024 * 1024));
  const hostFreeMemoryMb = Math.round(freeBytes / (1024 * 1024));
  const hostMemoryUsagePercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;

  const cpus = os.cpus() || [];
  const cpuCores = Math.max(1, cpus.length || 1);
  const cpuModel = cpus[0]?.model ? cpus[0].model.trim() : '';
  const loadAvg = os.loadavg ? os.loadavg() : [0, 0, 0];
  const loadAvg1m = Math.round((loadAvg[0] || 0) * 100) / 100;

  // Deduplicate by PID so multi-port processes are never double-counted
  const seenPids = new Set();
  let trackedCpuSum = 0;
  let trackedMemSumMb = 0;
  let devAppsCpuSum = 0;
  let devAppsMemSumMb = 0;

  for (const app of (trackedApps || [])) {
    if (!app || !app.pid || seenPids.has(app.pid)) continue;
    seenPids.add(app.pid);
    const cpu = Number(app.cpuPercent) || 0;
    const mem = Number(app.memoryMb) || 0;
    trackedCpuSum += cpu;
    trackedMemSumMb += mem;
    if (app.isDevApp) {
      devAppsCpuSum += cpu;
      devAppsMemSumMb += mem;
    }
  }

  const trackedCpuPercent = Math.round(trackedCpuSum * 10) / 10;
  const trackedMemoryMb = Math.round(trackedMemSumMb * 10) / 10;
  const trackedMemoryPercent = hostTotalMemoryMb > 0
    ? Math.round((trackedMemoryMb / hostTotalMemoryMb) * 1000) / 10
    : 0;

  return {
    hostTotalMemoryMb,
    hostTotalMemoryGb,
    hostUsedMemoryMb,
    hostFreeMemoryMb,
    hostMemoryUsagePercent,
    cpuCores,
    cpuModel,
    loadAvg1m,
    hostUptimeSec: Math.floor(os.uptime ? os.uptime() : 0),
    hostUptimeLabel: formatUptime(os.uptime ? os.uptime() : 0),
    trackedProcessCount: seenPids.size,
    trackedCpuPercent,
    trackedMemoryMb,
    trackedMemoryPercent,
    devAppsCpuPercent: Math.round(devAppsCpuSum * 10) / 10,
    devAppsMemoryMb: Math.round(devAppsMemSumMb * 10) / 10
  };
}

function getProcessCommands(pids = []) {
  const map = new Map();
  const wanted = new Set(pids.filter(Boolean));

  if (IS_WIN) {
    for (const p of getWindowsProcesses()) {
      const pid = Number(p.ProcessId);
      if (wanted.size && !wanted.has(pid)) continue;
      map.set(pid, p.CommandLine || p.Name || '');
    }
    return map;
  }

  if (IS_LINUX) {
    for (const pid of wanted) {
      try {
        const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean).join(' ');
        if (cmd) map.set(pid, cmd);
      } catch (_) { /* process gone or not ours */ }
    }
    if (map.size === wanted.size && wanted.size > 0) return map;
  }

  const output = run('ps', ['-ww', '-eo', 'pid=,args='], 3000);
  for (const line of output.split('\n')) {
    const match = line.trim().match(/^(\d+)\s+(.+)$/);
    if (!match) continue;
    const pid = parseInt(match[1], 10);
    if (wanted.size && !wanted.has(pid)) continue;
    if (!map.has(pid)) map.set(pid, match[2]);
  }
  return map;
}

function getProcessNames(pids = []) {
  const map = new Map();
  if (!IS_WIN) return map; // lsof/ss already supply names on Unix
  const wanted = new Set(pids.filter(Boolean));
  for (const p of getWindowsProcesses()) {
    const pid = Number(p.ProcessId);
    if (wanted.has(pid)) map.set(pid, stripExe(p.Name));
  }
  return map;
}

/** Every process with its parent, for telling who started what. */
function getProcessTable() {
  if (IS_WIN) {
    return new Map(getWindowsProcesses().map(p => {
      const pid = Number(p.ProcessId);
      return [pid, {
        pid,
        ppid: Number(p.ParentProcessId) || 0,
        command: p.CommandLine || p.Name || '',
        startMs: parseCimDate(p.CreationDate)
      }];
    }));
  }
  return parseProcessTable(run('ps', ['-ww', '-eo', 'pid=,ppid=,args='], 3000));
}

function parseProcessTable(raw) {
  const table = new Map();
  for (const line of raw.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(.+)$/);
    if (match) table.set(Number(match[1]), { pid: Number(match[1]), ppid: Number(match[2]), command: match[3].trim() });
  }
  return table;
}

/** PowerShell 5 writes dates as "/Date(1700000000000)/", PowerShell 7 as ISO. */
function parseCimDate(value) {
  const ticks = /Date\((\d+)/.exec(String(value || ''));
  const ms = ticks ? Number(ticks[1]) : Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * True when launchd or systemd runs this process as a service. Such a process
 * has no terminal either, but somebody set it up to run that way.
 */
function isServiceManaged(pid) {
  if (IS_MAC) {
    return run('launchctl', ['list'], 2000).split('\n').some(line => line.split('\t')[0] === String(pid));
  }
  if (IS_LINUX) {
    try {
      return isServiceCgroup(fs.readFileSync(`/proc/${pid}/cgroup`, 'utf8'));
    } catch (_) {
      return true; // cannot tell, so assume it is wanted
    }
  }
  return false;
}

/** Desktops also start terminals as units, named "app-<something>.service". */
function isServiceCgroup(raw) {
  return raw.split('\n').some(line => {
    const unit = line.trim().split('/').pop();
    return unit.endsWith('.service') && !unit.startsWith('app-');
  });
}

// ---------------------------------------------------------------------------
// Working directories
// ---------------------------------------------------------------------------

function getCwdsLsof(pids) {
  const map = new Map();
  for (let i = 0; i < pids.length; i += 40) {
    const chunk = pids.slice(i, i + 40).join(',');
    const output = run('lsof', ['-a', '-p', chunk, '-d', 'cwd', '-Fn'], 4000);
    let currentPid = null;
    for (const line of output.split('\n')) {
      if (line.startsWith('p')) currentPid = parseInt(line.substring(1), 10);
      else if (line.startsWith('n') && currentPid) map.set(currentPid, line.substring(1));
    }
  }
  return map;
}

function getCwdsProc(pids) {
  const map = new Map();
  for (const pid of pids) {
    try {
      map.set(pid, fs.readlinkSync(`/proc/${pid}/cwd`));
    } catch (_) { /* permission denied for other users' processes */ }
  }
  return map;
}

/** Tokenize a command line honoring double/single quotes. */
function tokenize(cmd) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(cmd)) !== null) tokens.push(m[1] ?? m[2] ?? m[3]);
  return tokens;
}

const PROJECT_MARKERS = ['package.json', '.git', 'pyproject.toml', 'requirements.txt', 'go.mod', 'Cargo.toml', 'deno.json'];

function findProjectRoot(startDir, maxDepth = 6) {
  let dir = startDir;
  for (let i = 0; i < maxDepth && dir; i++) {
    if (PROJECT_MARKERS.some(f => fs.existsSync(path.join(dir, f)))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * Windows has no cheap way to read another process' CWD, so infer the project
 * directory from script paths in the command line, e.g.
 *   node C:\work\shop\node_modules\vite\bin\vite.js   -> C:\work\shop
 *   python C:\work\api\main.py                         -> C:\work\api
 * Also used as a fallback on Unix when lsof//proc gives nothing.
 */
function inferCwdFromCommand(command) {
  if (!command) return null;
  const tokens = tokenize(command).slice(1); // skip the executable itself
  for (const raw of tokens) {
    const tok = raw.replace(/^--?[\w-]+=/, ''); // --config=C:\x\vite.config.js
    if (!path.isAbsolute(tok)) continue;
    // Anything inside node_modules belongs to the project that owns node_modules
    const nm = tok.split(/[\\/]node_modules[\\/]/)[0];
    if (nm !== tok && fs.existsSync(nm)) return nm;
    try {
      const stat = fs.statSync(tok);
      const dir = stat.isDirectory() ? tok : path.dirname(tok);
      if (isSystemPath(dir)) continue;
      return findProjectRoot(dir) || dir;
    } catch (_) { /* not a path on disk */ }
  }
  return null;
}

function getProcessCwds(pids = [], commands = new Map()) {
  const list = pids.filter(Boolean);
  let map = new Map();
  if (list.length === 0) return map;

  if (IS_LINUX) map = getCwdsProc(list);
  else if (IS_MAC) map = getCwdsLsof(list);

  // Fill gaps (always on Windows) using the command line heuristic
  for (const pid of list) {
    const current = map.get(pid);
    if (!current || isSystemPath(current)) {
      const inferred = inferCwdFromCommand(commands.get(pid));
      if (inferred) map.set(pid, inferred);
      else if (current && path.parse(path.resolve(current)).root === path.resolve(current)) map.delete(pid);
    }
  }
  return map;
}

// ---------------------------------------------------------------------------
// Path classification
// ---------------------------------------------------------------------------

const HOME = path.resolve(os.homedir());

function systemPrefixes() {
  if (IS_WIN) {
    const env = process.env;
    return [
      env.SystemRoot || 'C:\\Windows',
      env.ProgramFiles || 'C:\\Program Files',
      env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
      env.ProgramData || 'C:\\ProgramData',
      env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs') : null,
      env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Microsoft') : null
    ].filter(Boolean).map(p => path.resolve(p).toLowerCase());
  }
  if (IS_MAC) return ['/Applications', '/System', '/Library', '/usr', '/private', '/opt/homebrew/Cellar'];
  return ['/usr', '/opt', '/snap', '/var/lib', '/bin', '/sbin', '/lib', '/etc', '/run', '/proc'];
}
const SYSTEM_PREFIXES = systemPrefixes();

/**
 * True when a directory is not a meaningful project folder: filesystem root,
 * the user home, or an OS / application install location.
 */
function isSystemPath(dir) {
  if (!dir) return true;
  const resolved = path.resolve(dir);
  if (path.parse(resolved).root === resolved) return true;
  const cmp = IS_WIN ? resolved.toLowerCase() : resolved;
  if (cmp === (IS_WIN ? HOME.toLowerCase() : HOME)) return true;
  return SYSTEM_PREFIXES.some(prefix => cmp === prefix || cmp.startsWith(prefix + path.sep));
}

/** macOS keeps temporary folders under /private, which is otherwise a system path. */
function isTempPath(dir) {
  return /^\/private\/(tmp|var\/folders)\/./.test(dir || '');
}

// ---------------------------------------------------------------------------
// Launchers (no shell → no quoting/injection issues)
// ---------------------------------------------------------------------------

function launch(file, args = [], options = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: false, ...options });
    } catch (err) {
      return reject(err);
    }
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

async function launchFirst(candidates) {
  let lastErr = new Error('No launcher available');
  for (const [file, args, options] of candidates) {
    try {
      await launch(file, args, options);
      return file;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

function openUrl(url) {
  if (IS_WIN) return launch('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
  if (IS_MAC) return launch('open', [url]);
  return launchFirst([['xdg-open', [url]], ['gio', ['open', url]], ['sensible-browser', [url]]]);
}

function openInFileManager(dir) {
  if (IS_WIN) return launch('explorer.exe', [dir]);
  if (IS_MAC) return launch('open', [dir]);
  return launchFirst([['xdg-open', [dir]], ['gio', ['open', dir]]]);
}

function openTerminal(dir) {
  if (IS_WIN) {
    return launchFirst([
      ['wt.exe', ['-d', dir]],
      ['cmd.exe', ['/c', 'start', '', 'cmd.exe', '/K'], { cwd: dir }]
    ]);
  }
  if (IS_MAC) return launch('open', ['-a', 'Terminal', dir]);
  return launchFirst([
    ['x-terminal-emulator', [], { cwd: dir }],
    ['gnome-terminal', [`--working-directory=${dir}`]],
    ['konsole', ['--workdir', dir]],
    ['xfce4-terminal', [`--working-directory=${dir}`]],
    ['xterm', [], { cwd: dir }]
  ]);
}

/** Open with a specific editor/app; falls back to the file manager. */
async function openWithApp(dir, appName) {
  const name = (appName || '').toLowerCase();
  if (name === 'terminal') return openTerminal(dir);
  if (name === 'vscode' || name === 'code') {
    // `code` is a .cmd shim on Windows, which requires a shell to run
    return launch('code', [dir], IS_WIN ? { shell: true } : {});
  }
  if (IS_MAC && appName && !['finder', 'filemanager', 'explorer'].includes(name)) {
    const macApps = { iterm: 'iTerm', sublime: 'Sublime Text', antigravity: 'Antigravity' };
    return launch('open', ['-a', macApps[name] || appName, dir]);
  }
  return openInFileManager(dir);
}

/**
 * Terminate a process. Windows has no POSIX signals, so taskkill is used
 * (with /T to include child processes such as Vite's esbuild workers).
 */
function killProcess(pid, force = false) {
  if (IS_WIN) {
    const args = ['/PID', String(pid), '/T'];
    if (force) args.push('/F');
    try {
      execFileSync('taskkill', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 5000 });
    } catch (err) {
      // Console apps often refuse a graceful taskkill; escalate once.
      if (force) throw new Error((err.stderr || err.message || '').toString().trim());
      execFileSync('taskkill', [...args, '/F'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 5000 });
    }
    return;
  }
  process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
}

function fileManagerName() {
  if (IS_WIN) return 'Explorer';
  if (IS_MAC) return 'Finder';
  return 'File Manager';
}

// ---------------------------------------------------------------------------
// Network Interfaces & LAN IP Discovery
// ---------------------------------------------------------------------------

const VIRTUAL_IFACE_PATTERNS = [
  /^utun/i, /^docker/i, /^veth/i, /^wg/i, /^tailscale/i,
  /^br-/i, /^virbr/i, /^tap/i, /^tun/i, /^vmnet/i, /^vboxnet/i
];

function isPrivateIpv4(ip) {
  if (!ip || typeof ip !== 'string') return false;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(isNaN)) return false;
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  return false;
}

function getNetworkIps() {
  const ifaces = os.networkInterfaces();
  const list = [];

  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!addrs) continue;
    for (const info of addrs) {
      // We focus on non-internal IPv4 addresses for LAN access
      if (info.family === 'IPv4' || info.family === 4) {
        if (!info.internal) {
          const isVirtual = VIRTUAL_IFACE_PATTERNS.some(re => re.test(name));
          const isPrivate = isPrivateIpv4(info.address);
          list.push({
            name,
            address: info.address,
            netmask: info.netmask,
            mac: info.mac,
            isPrivate,
            isVirtual
          });
        }
      }
    }
  }

  // Sort: physical private LAN first (e.g. en0, eth0, wlan0), then other physical, then virtual
  list.sort((a, b) => {
    if (!a.isVirtual && b.isVirtual) return -1;
    if (a.isVirtual && !b.isVirtual) return 1;
    if (a.isPrivate && !b.isPrivate) return -1;
    if (!a.isPrivate && b.isPrivate) return 1;
    // Prefer typical primary interface names: en0, eth0, wlan0
    const aPrimary = /^(en0|eth0|wlan0|Wi-Fi|Ethernet)$/i.test(a.name);
    const bPrimary = /^(en0|eth0|wlan0|Wi-Fi|Ethernet)$/i.test(b.name);
    if (aPrimary && !bPrimary) return -1;
    if (!aPrimary && bPrimary) return 1;
    return a.name.localeCompare(b.name);
  });

  return list;
}

function getPrimaryLanIp() {
  const ips = getNetworkIps();
  // First choice: non-virtual private IP
  const primary = ips.find(i => !i.isVirtual && i.isPrivate) ||
                  ips.find(i => !i.isVirtual) ||
                  ips.find(i => i.isPrivate) ||
                  ips[0];
  return primary ? primary.address : '127.0.0.1';
}

module.exports = {
  PLATFORM,
  IS_WIN,
  IS_MAC,
  IS_LINUX,
  listListeners,
  getProcessCommands,
  getProcessNames,
  getProcessCwds,
  getProcessMetrics,
  getHostResources,
  getProcessTable,
  isServiceManaged,
  tokenize,
  formatUptime,
  inferCwdFromCommand,
  isSystemPath,
  isTempPath,
  openUrl,
  openInFileManager,
  openWithApp,
  killProcess,
  fileManagerName,
  getNetworkIps,
  getPrimaryLanIp,
  // exported for tests
  _internal: {
    splitHostPort,
    parseLsofListeners,
    parseSsListeners,
    parseProcessTable,
    parseCimDate,
    isServiceCgroup,
    tokenize,
    isPrivateIpv4,
    parseEtimeToSeconds,
    formatUptime,
    parsePsMetrics,
    parseProcStat,
    linuxCpuPercent,
    parseVmStatAvailableBytes
  }
};
