/**
 * The `appmap` terminal command. It asks the running AppMap for everything, so
 * names, leftovers and the rules for stopping a process match the dashboard.
 */
const http = require('http');
const os = require('os');
const path = require('path');
const { parseArgs } = require('util');
const { version } = require('../package.json');

const TIMEOUT_MS = 30 * 1000;
const APP_FOLDER = path.join(__dirname, '..');

const HELP = `Usage: appmap <command>

  appmap list            Show running apps and their ports
      -a, --all          Include system and desktop services
      --json             Print JSON for scripts
  appmap kill <port>     Stop what is using a port and check that it stays free
      -y, --yes          Do not ask before stopping it
      -f, --force        End it at once if it ignores a normal stop
  appmap open <port>     Open an app in the browser

  -h, --help             Show this help
  -v, --version          Show the version

AppMap must be running. If it is not on port 10000, set APPMAP_PORT.`;

const COMMANDS = {
  list: { run: list, takesPort: false, options: ['all', 'json'] },
  kill: { run: kill, takesPort: true, options: ['yes', 'force'] },
  open: { run: open, takesPort: true, options: [] }
};

const OPTIONS = {
  all: { type: 'boolean', short: 'a' },
  json: { type: 'boolean' },
  yes: { type: 'boolean', short: 'y' },
  force: { type: 'boolean', short: 'f' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' }
};

/** Something the user can act on; shown without a stack trace. */
class CliError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

const usageError = (message) => new CliError(`${message}\nRun "appmap --help" to see how to use it.`, 2);

function parsePort(value) {
  const port = /^\d+$/.test(value) ? Number(value) : 0;
  return port >= 1 && port <= 65535 ? port : null;
}

// -- talking to AppMap -------------------------------------------------------

function callAppMap(appMapPort, method, url, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: appMapPort, method, path: url, agent: false, timeout: TIMEOUT_MS,
      headers: body ? { 'Content-Type': 'application/json' } : {}
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('error', reject);
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => {
        let data = null;
        try { data = JSON.parse(text); } catch (_) { /* a web page, so not this API */ }
        if (typeof data?.success === 'boolean') return resolve(data);
        reject(new CliError(`Port ${appMapPort} answered, but not as this version of AppMap. ` +
          'If you just updated AppMap, restart it. If it uses another port, set APPMAP_PORT.'));
      });
    });
    req.on('timeout', () => req.destroy(new CliError(`AppMap on port ${appMapPort} did not answer in time.`)));
    req.on('error', (err) => reject(err.code === 'ECONNREFUSED'
      ? new CliError(`AppMap is not running on port ${appMapPort}. Start it with:\n  npm start --prefix "${APP_FOLDER}"\n` +
        'If it uses another port, set APPMAP_PORT.')
      : err));
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

// -- table -------------------------------------------------------------------

const WIDE = /\p{Emoji_Presentation}|\uFE0F|[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]|[\u{20000}-\u{3FFFD}]/u;
const segmenter = new Intl.Segmenter();

const cellsOf = (text) => [...segmenter.segment(text)].map(s => ({ text: s.segment, width: WIDE.test(s.segment) ? 2 : 1 }));
const widthOf = (text) => cellsOf(text).reduce((sum, cell) => sum + cell.width, 0);

/** Page titles come from whatever is listening, so they must not control the terminal. */
function clean(value) {
  return String(value ?? '').replace(/[\p{Cc}\p{Bidi_Control}]+/gu, ' ').trim();
}

function shorten(text, max, keepEnd = false) {
  if (widthOf(text) <= max) return text;
  const cells = keepEnd ? cellsOf(text).reverse() : cellsOf(text);
  const kept = [];
  let room = max - 1;
  for (const cell of cells) {
    if (cell.width > room) break;
    room -= cell.width;
    kept.push(cell.text);
  }
  return keepEnd ? `…${kept.reverse().join('')}` : `${kept.join('')}…`;
}

function tildePath(folder) {
  const home = os.homedir();
  if (!folder || (folder !== home && !folder.startsWith(home + path.sep))) return folder;
  return `~${folder.slice(home.length)}`;
}

const formatMemory = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);

// `drop` is the order in which columns make way on a narrow terminal
const COLUMNS = [
  { title: 'PORT', value: a => a.port || '-', right: true },
  { title: 'NAME', value: a => a.title, max: 32 },
  { title: 'TYPE', value: a => a.framework, max: 18, drop: 4 },
  { title: 'PROCESS', value: a => a.processName, max: 18, drop: 5 },
  { title: 'PID', value: a => a.pid || '-', right: true },
  { title: 'CPU', value: a => (a.pid ? `${Math.round(a.cpuPercent)}%` : '-'), right: true, drop: 3 },
  { title: 'RAM', value: a => (a.pid ? formatMemory(a.memoryMb) : '-'), right: true, drop: 2 },
  { title: 'UPTIME', value: a => a.uptimeLabel || '-', right: true, drop: 1 },
  { title: 'BRANCH', value: a => a.git?.branch, max: 24, drop: 6 },
  { title: 'FOLDER', value: a => tildePath(a.cwd), min: 12, keepEnd: true }
];

function formatTable(apps, width = Infinity) {
  let columns = COLUMNS.map(column => {
    const cells = [column.title, ...apps.map(a => shorten(clean(column.value(a)), column.max || Infinity))];
    return { ...column, cells, width: Math.max(...cells.map(widthOf)) };
  });
  const spaceBesides = (skip) => columns.filter(c => c !== skip).reduce((sum, c) => sum + c.width + 2, 0);

  const folder = columns.at(-1);
  const folderMin = Math.min(folder.min, folder.width);
  while (spaceBesides(folder) + folderMin > width && columns.some(c => c.drop)) {
    const next = columns.filter(c => c.drop).reduce((a, b) => (a.drop < b.drop ? a : b));
    columns = columns.filter(c => c !== next);
  }
  folder.width = Math.max(folderMin, Math.min(folder.width, width - spaceBesides(folder)));

  return Array.from({ length: apps.length + 1 }, (_, row) => columns.map(c => {
    const text = shorten(c.cells[row], c.width, c.keepEnd);
    const padding = ' '.repeat(c.width - widthOf(text));
    return c.right ? padding + text : text + padding;
  }).join('  ').trimEnd()).join('\n');
}

// -- commands ----------------------------------------------------------------

const toJson = (a) => ({
  port: a.port,
  title: a.title,
  url: a.customUrl,
  isHttp: a.isHttp,
  isOnline: a.isOnline,
  framework: a.framework,
  category: a.category,
  processName: a.processName,
  pid: a.pid,
  cwd: a.cwd,
  branch: a.git?.branch || null,
  cpuPercent: a.cpuPercent,
  memoryMb: a.memoryMb,
  uptimeSec: a.uptimeSec,
  isFavorite: a.isFavorite,
  isLeftover: Boolean(a.isLeftover)
});

async function fetchApps(call) {
  const { success, error, apps } = await call('GET', '/api/apps');
  if (!success) throw new CliError(clean(error));
  return apps;
}

async function list({ call, out, width, options }) {
  const found = await fetchApps(call);
  const apps = found.filter(a => options.all || a.isDevApp).sort((a, b) => a.port - b.port);
  if (options.json) {
    out(JSON.stringify(apps.map(toJson), null, 2));
    return 0;
  }
  out(formatTable(apps, width));

  const notes = [];
  for (const { title, port, portConflict } of apps.filter(a => a.portConflict)) {
    notes.push(`${clean(title)} wanted port ${portConflict.wantedPort} but got ${port}: ${clean(portConflict.holder.title)} has it.`);
  }
  const leftovers = apps.filter(a => a.isLeftover).map(a => a.port);
  if (leftovers.length > 0) {
    notes.push(`Left running after their terminal closed: ${leftovers.join(', ')}. Stop one with: appmap kill <port>`);
  }
  const hiddenCount = found.length - apps.length;
  if (hiddenCount > 0) notes.push(`${hiddenCount} system or desktop ${hiddenCount === 1 ? 'service' : 'services'} not shown. See them with: appmap list --all`);
  if (notes.length > 0) out(`\n${notes.join('\n')}`);
  return 0;
}

function describeHolder(holder) {
  const title = clean(holder.title);
  const processName = clean(holder.processName);
  const details = [
    title === processName ? null : processName,
    holder.pid && `PID ${holder.pid}`,
    holder.uptimeLabel && `up ${holder.uptimeLabel}`,
    clean(tildePath(holder.cwd)),
    holder.isLeftover && 'left running after its terminal closed'
  ].filter(Boolean);
  return title + (details.length ? ` (${details.join(', ')})` : '');
}

async function kill({ call, out, ask, port, options }) {
  const { success, error, isFree, holders } = await call('GET', `/api/ports/${port}`);
  if (!success) throw new CliError(clean(error));
  if (isFree) {
    out(`Port ${port} is already free.`);
    return 0;
  }

  out(`Port ${port} is used by ${holders.map(describeHolder).join(' and ')}.`);
  const blocked = holders.find(h => h.blockedReason);
  if (blocked) throw new CliError(clean(blocked.blockedReason));

  // Same rule as the dashboard: only a leftover is stopped without asking
  if (!options.yes && !holders.every(h => h.isLeftover)) {
    if (!ask) throw new CliError('Nothing was stopped. To stop it without being asked, add --yes.');
    if (!await ask('It may have unsaved work. Stop it?')) throw new CliError('Nothing was stopped.');
  }

  const pids = holders.map(h => h.pid);
  const free = (force) => call('POST', `/api/ports/${port}/free`, { pids, force });
  let result = await free(Boolean(options.force));
  if (result.code === 'STILL_RUNNING' && !options.force) {
    const isForceOk = ask && await ask(`${clean(result.error)} Force it? It will not be able to save anything.`);
    if (!isForceOk) throw new CliError(`${clean(result.error)}${ask ? '' : ' To end it at once, add --force.'}`);
    result = await free(true);
  }
  if (!result.success) throw new CliError(clean(result.error));

  out(`Port ${port} is free.`);
  const restartLine = holders.find(h => h.restartLine)?.restartLine;
  if (restartLine) out(`To start it again: ${clean(restartLine)}`);
  return 0;
}

async function open({ call, out, port }) {
  const matches = (await fetchApps(call)).filter(a => a.port === port);
  // A saved custom app can share its port with the process that serves it
  const app = matches.find(a => a.isOnline) || matches[0];
  if (!app) throw new CliError(`Nothing is running on port ${port}. See what is with: appmap list`);

  const { success, error } = await call('POST', '/api/actions/open-url', { url: app.customUrl });
  if (!success) throw new CliError(`Could not open ${clean(app.customUrl)}: ${clean(error)}`);
  out(`Opening ${clean(app.title)} at ${clean(app.customUrl)}`);
  return 0;
}

// -- entry point -------------------------------------------------------------

function parseCommand(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (err) {
    throw usageError(err.message.split('. ')[0]);
  }
  const { values, positionals: [name, ...args] } = parsed;
  if (values.help || values.version || !name) return { values };

  if (!Object.hasOwn(COMMANDS, name)) throw usageError(`There is no "${clean(name)}" command.`);
  const command = COMMANDS[name];
  const unusable = Object.keys(values).find(option => !command.options.includes(option));
  if (unusable) throw usageError(`--${unusable} does not work with "appmap ${name}".`);
  if (args.length !== (command.takesPort ? 1 : 0)) {
    throw usageError(command.takesPort ? `Give one port, like: appmap ${name} 3000` : `"appmap ${name}" takes no port.`);
  }
  const port = command.takesPort ? parsePort(args[0]) : null;
  if (command.takesPort && !port) throw usageError(`"${clean(args[0])}" is not a port. Use a number between 1 and 65535.`);
  return { command, values, port };
}

/**
 * @param io.ask    asks a yes/no question, or null when nobody is there to answer
 * @param io.width  terminal columns
 * @param io.port   where AppMap runs
 * @returns the exit code: 0 done, 1 not done, 2 wrong usage
 */
async function run(argv, { out, err, ask = null, width = Infinity, port: appMapPort }) {
  try {
    const { command, values, port } = parseCommand(argv);
    if (values.version) {
      out(version);
      return 0;
    }
    if (!command) {
      out(HELP);
      return values.help ? 0 : 2;
    }
    if (!parsePort(String(appMapPort))) throw usageError(`APPMAP_PORT is "${clean(appMapPort)}", which is not a port.`);
    const call = (...args) => callAppMap(Number(appMapPort), ...args);
    return await command.run({ call, out, ask, width, port, options: values });
  } catch (error) {
    err(error.message);
    return error.exitCode || 1;
  }
}

module.exports = { run, formatTable, widthOf };
