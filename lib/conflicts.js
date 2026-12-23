/**
 * Works out which processes are leftovers and which apps lost their port.
 *
 * Leftover: a dev server still holding a port after the terminal or editor that
 * started it has closed. Conflict: an app that wanted one port and had to move
 * to another because an older process was already there.
 *
 * Everything here is pure. A process table is Map<pid, { pid, ppid, command,
 * startMs? }>; leaving a leftover out is better than calling a wanted process
 * one, because leftovers are stopped without a second question.
 */
const { tokenize, IS_WIN } = require('./platform');

// Frameworks try the next few ports up, so a larger jump was somebody's choice
const MAX_SHIFT = 20;

const RUNTIMES = new Set([
  'node', 'nodejs', 'npm', 'npx', 'pnpm', 'pnpx', 'yarn', 'bun', 'bunx', 'deno', 'tsx', 'ts-node', 'nodemon',
  'next-server', 'vite', 'esbuild', 'python', 'uvicorn', 'gunicorn', 'flask', 'ruby', 'rails', 'puma',
  'php', 'java', 'go', 'air', 'cargo', 'dotnet', 'hugo', 'make'
]);
const PACKAGE_MANAGERS = new Set(['npm', 'npx', 'pnpm', 'pnpx', 'yarn', 'bun', 'bunx']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish', 'ksh']);
const INIT_NAMES = new Set(['init', 'systemd', 'launchd']);

// These detach from their terminal on purpose
const SUPERVISORS = /\b(pm2|forever|supervisord)\b|\.vscode|vscode-server|code-server|cursor-server|extensionHost|jetbrains/i;
const CONTAINER_TOOLS = /docker|containerd|vpnkit|orbstack|colima|limactl|rootlessport|podman|gvproxy|wslrelay/i;

/** "/usr/bin/python3.11 app.py" -> "python" */
function programName(token) {
  return String(token || '')
    .split(/[\\/]/).pop()
    .toLowerCase()
    .replace(/\.(exe|cmd|c?js)$/, '')
    .replace(/-cli$/, '')
    .replace(/^python[\d.]+$/, 'python');
}

function isInit(proc) {
  if (!proc) return false;
  const [exe, ...args] = tokenize(proc.command || '');
  const name = programName(exe);
  // In a container pid 1 is whatever was started there, which says nothing
  return proc.pid === 1 ? INIT_NAMES.has(name) : name === 'systemd' && args.includes('--user');
}

/** A shell running a script, as opposed to one a person is typing into. */
function isScriptShell(command) {
  const [exe, first] = tokenize(command || '');
  if (!exe) return false;
  const name = programName(exe);
  if (name === 'cmd') return /\s\/c\b/i.test(command);
  return SHELLS.has(name) && Boolean(first) && (/^-\w*c$/.test(first) || !first.startsWith('-'));
}

function isRunner(command) {
  if (SUPERVISORS.test(command || '')) return false;
  return RUNTIMES.has(programName(tokenize(command || '')[0])) || isScriptShell(command);
}

/** A process followed by its ancestors, stopping below init. */
function ancestry(pid, table) {
  const chain = [];
  const seen = new Set();
  let proc = table.get(pid);
  while (proc && !seen.has(proc.pid) && !isInit(proc)) {
    chain.push(proc);
    seen.add(proc.pid);
    const parent = table.get(proc.ppid);
    // Windows reuses pids, so a "parent" younger than its child is a stranger
    const isStranger = parent && parent.startMs && proc.startMs && parent.startMs > proc.startMs;
    proc = isStranger ? null : parent;
  }
  return chain;
}

/**
 * The processes to stop for a leftover server, outermost first, or null when it
 * is not a leftover. Stopping only the listener would let a watcher revive it.
 */
function leftoverChain(pid, table, { isServiceManaged = () => false, isWindows = IS_WIN } = {}) {
  const chain = ancestry(pid, table);
  if (chain.length === 0) return null;
  const top = chain[chain.length - 1];
  // Windows keeps the number of the closed parent; elsewhere init adopts the child
  const lostParent = isWindows
    ? top.ppid > 0 && (!table.has(top.ppid) || table.get(top.ppid).startMs > top.startMs)
    : isInit(table.get(top.ppid));
  if (!lostParent || !chain.every(p => isRunner(p.command))) return null;
  if (isServiceManaged(top.pid)) return null;
  return chain.map(p => p.pid).reverse();
}

/** The "npm run dev" that started a server, or null if it can't be told. */
function launchCommand(pid, table) {
  for (const { command } of ancestry(pid, table)) {
    const tokens = tokenize(command || '');
    if (['node', 'nodejs'].includes(programName(tokens[0]))) tokens.shift();
    const name = programName(tokens[0]);
    if (!PACKAGE_MANAGERS.has(name) || tokens.length < 2) continue;
    const line = [name, ...tokens.slice(1)].join(' ');
    // People paste this into a terminal and the original quoting is lost
    if (/^[\w@.:=/ -]+$/.test(line)) return line;
  }
  return null;
}

/** A line to paste into a terminal, e.g. cd '/work/shop' && npm run dev */
function restartLine(cwd, command, isWindows = IS_WIN) {
  if (!cwd || !command) return null;
  if (isWindows) return /["%\r\n]/.test(cwd) ? null : `cd /d "${cwd}" && ${command}`;
  return `cd '${cwd.replace(/'/g, `'\\''`)}' && ${command}`;
}

/** Why AppMap won't stop this process, or null if it may. */
function blockedReason({ pid, command, processName, port, isSelf }) {
  const text = `${processName || ''} ${command || ''}`;
  if (isSelf || pid === process.pid) return 'This is AppMap itself.';
  if (!pid) return 'It belongs to another user of this computer, so AppMap cannot stop it.';
  if (pid <= 1 || (IS_WIN && pid === 4)) return 'It is part of the operating system.';
  if (/ControlCe/.test(text)) {
    return 'macOS uses this port for AirPlay. Turn off AirPlay Receiver in System Settings > General > AirDrop & Handoff.';
  }
  if (CONTAINER_TOOLS.test(`${processName || ''} ${tokenize(command || '')[0] || ''}`)) {
    return `A container publishes this port, and stopping this process could stop every container. Find it with: docker ps --filter publish=${port}`;
  }
  return null;
}

function explicitPort(command) {
  const match = /\s--port[=\s](\d{2,5})\b/.exec(command || '');
  return match ? Number(match[1]) : null;
}

/** The holder must have been there first to be what pushed the app away. */
function cameFirst(holder, app) {
  if (holder.uptimeSec == null || app.uptimeSec == null) return true;
  return holder.uptimeSec >= app.uptimeSec;
}

function areRelated(a, b, table) {
  if (a === b) return true;
  const chainA = ancestry(a, table);
  const chainB = ancestry(b, table);
  if (chainA.some(p => p.pid === b) || chainB.some(p => p.pid === a)) return true;
  // Workers of one program, but not two servers started from the same terminal
  return Boolean(chainA[1] && chainA[1] === chainB[1] && isRunner(chainA[1].command));
}

/**
 * @param apps scanned listeners: { port, pid, command, cwd, uptimeSec, isDevApp,
 *             isSelf, hasPortChanged, previousPort }
 * @returns Map<app port, wanted port>
 */
function findConflicts(apps, table = new Map()) {
  const listeners = apps.filter(a => a.pid && !a.isManual);
  const byPort = new Map(listeners.map(a => [a.port, a]));
  const isShift = (from, to) => to > from && to - from <= MAX_SHIFT;

  const found = new Map(); // "pid:wanted" -> app port; one process may hold several ports
  for (const app of [...listeners].sort((a, b) => a.port - b.port)) {
    if (!app.isDevApp || app.isSelf) continue;

    const twins = listeners.filter(o => o.pid !== app.pid && app.cwd && o.cwd === app.cwd &&
      o.command === app.command && isShift(o.port, app.port));
    const candidates = [
      explicitPort(app.command),
      app.hasPortChanged && isShift(app.previousPort, app.port) ? app.previousPort : null,
      ...twins.map(t => t.port).sort((a, b) => a - b)
    ];
    const wanted = candidates.find(port => {
      const holder = port && port !== app.port && byPort.get(port);
      return holder && cameFirst(holder, app) && !areRelated(holder.pid, app.pid, table);
    });
    const key = `${app.pid}:${wanted}`;
    if (wanted && !found.has(key)) found.set(key, app.port);
  }
  return new Map([...found].map(([key, port]) => [port, Number(key.split(':')[1])]));
}

module.exports = {
  ancestry,
  leftoverChain,
  launchCommand,
  restartLine,
  blockedReason,
  findConflicts
};
