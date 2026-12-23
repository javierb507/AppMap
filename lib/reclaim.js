/**
 * Finds what holds a port right now and frees it. Always asks the system again
 * instead of trusting the last scan, since pids are reused.
 */
const net = require('net');
const platform = require('./platform');
const actions = require('./actions');
const { ancestry, leftoverChain, launchCommand, restartLine, blockedReason } = require('./conflicts');

const GRACE_MS = 4000;
const FORCE_MS = 2500;
const RESTART_WATCH_MS = 700;

/** `code` tells the dashboard what to offer next. */
class ReclaimError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function holderPids(port) {
  return [...new Set(platform.listListeners().filter(l => l.port === port).map(l => l.pid))];
}

/** Other users' processes are hidden from listings but still answer. */
function answers(port, host) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (result) => { socket.destroy(); resolve(result); };
    socket.setTimeout(500, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/**
 * A leftover is a dev server from a project folder, never a background service.
 * Temporary folders count too: coding agents often run throwaway servers there.
 */
function findLeftoverChain(pid, cwd, table) {
  if (!cwd || (platform.isSystemPath(cwd) && !platform.isTempPath(cwd))) return null;
  return leftoverChain(pid, table, { isServiceManaged: platform.isServiceManaged });
}

async function inspectPort(port, ownPort) {
  const listeners = platform.listListeners().filter(l => l.port === port);
  const pids = [...new Set(listeners.map(l => l.pid).filter(Boolean))];
  const commands = platform.getProcessCommands(pids);
  const names = platform.getProcessNames(pids);
  const cwds = platform.getProcessCwds(pids, commands);
  const metrics = platform.getProcessMetrics(pids);
  const table = pids.length ? platform.getProcessTable() : new Map();

  const holders = pids.map(pid => {
    const processName = listeners.find(l => l.pid === pid).command || names.get(pid) || 'unknown';
    const command = commands.get(pid) || processName;
    const cwd = cwds.get(pid) || null;
    const chain = findLeftoverChain(pid, cwd, table);
    return {
      pid,
      processName,
      command,
      cwd,
      uptimeLabel: metrics.get(pid)?.uptimeLabel || null,
      isLeftover: Boolean(chain),
      restartLine: restartLine(cwd, launchCommand(pid, table)),
      blockedReason: blockedReason({ pid, command, processName, port, isSelf: port === ownPort }),
      stopPids: chain || [pid]
    };
  });

  const isHidden = listeners.some(l => !l.pid) ||
    (holders.length === 0 && (await answers(port, '127.0.0.1') || await answers(port, '::1')));
  if (isHidden) {
    holders.push({
      pid: null, processName: 'unknown', command: null, cwd: null, uptimeLabel: null,
      isLeftover: false, restartLine: null, blockedReason: blockedReason({ pid: null, port }), stopPids: []
    });
  }
  return { port, isFree: holders.length === 0, holders, table };
}

async function signal(pids, name) {
  for (const pid of pids) {
    try {
      await actions.killProcess(pid, name);
    } catch (err) {
      if (/EPERM|denied/i.test(err.message)) {
        throw new ReclaimError('NOT_ALLOWED', `This computer does not let AppMap stop process ${pid}. It may belong to another user.`);
      }
      // Already gone, often because its parent took it along
    }
  }
}

/** Waits until none of `pids` holds the port; returns the ones that still do. */
async function waitForRelease(port, pids, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const left = holderPids(port).filter(pid => pids.includes(pid));
    if (left.length === 0 || Date.now() > deadline) return left;
    await sleep(200);
  }
}

/**
 * @param pids  the holders the user was shown; anything else is left alone
 * @param force stop at once if a polite request is ignored
 */
async function freePort({ port, pids, force = false, ownPort }) {
  const { holders, table } = await inspectPort(port, ownPort);
  if (holders.length === 0) return { port, stopped: [] };

  const blocked = holders.find(h => h.blockedReason);
  if (blocked) throw new ReclaimError('BLOCKED', blocked.blockedReason);

  // Workers come and go under the same parent; anyone else needs a new yes
  const isAgreed = (pid) => ancestry(pid, table).some(p => pids.includes(p.pid)) || pids.includes(pid);
  if (!holders.every(h => isAgreed(h.pid))) {
    throw new ReclaimError('CHANGED', `Something else is using port ${port} now. Check it again before freeing it.`);
  }

  const held = holders.map(h => h.pid);
  const depth = (pid) => ancestry(pid, table).length;
  const targets = [...new Set(holders.flatMap(h => h.stopPids))].sort((a, b) => depth(a) - depth(b));
  await signal(targets, 'SIGTERM');
  let left = await waitForRelease(port, held, GRACE_MS);

  if (left.length > 0 && (force || holders.every(h => h.isLeftover))) {
    await signal([...new Set([...targets, ...left])], 'SIGKILL');
    left = await waitForRelease(port, held, FORCE_MS);
  }
  if (left.length > 0) {
    throw new ReclaimError('STILL_RUNNING', `Process ${left.join(', ')} was asked to stop but still holds port ${port}.`);
  }

  await sleep(RESTART_WATCH_MS);
  const revived = holderPids(port);
  if (revived.length > 0) {
    throw new ReclaimError('RESTARTED', `Port ${port} was freed, but process ${revived.join(', ')} took it again straight away. ` +
      'Something is restarting it, so stop it from there (its terminal, editor or service manager).');
  }
  return { port, stopped: held };
}

module.exports = { inspectPort, freePort, findLeftoverChain, ReclaimError };
