const test = require('node:test');
const assert = require('node:assert');
const { leftoverChain, launchCommand, restartLine, blockedReason, findConflicts } = require('../lib/conflicts');
const platform = require('../lib/platform');

const { parseSsListeners, parseProcessTable, parseCimDate, isServiceCgroup } = platform._internal;

/** rows: [pid, ppid, command, startMs?] */
const tableOf = (...rows) => new Map(rows.map(([pid, ppid, command, startMs]) => [pid, { pid, ppid, command, startMs }]));
const LAUNCHD = [1, 0, '/sbin/launchd'];
const unix = { isWindows: false };

test('a dev server whose terminal closed is a leftover, together with its launchers', () => {
  const table = tableOf(LAUNCHD,
    [50, 1, 'npm run dev'],
    [51, 50, 'sh -c vite'],
    [52, 51, 'node /work/shop/node_modules/.bin/vite']);
  assert.deepStrictEqual(leftoverChain(52, table, unix), [50, 51, 52]);
  assert.deepStrictEqual(leftoverChain(52, tableOf(LAUNCHD, [52, 1, '/usr/bin/python3.11 app.py']), unix), [52]);
});

test('a server with a living terminal, editor or supervisor is not a leftover', () => {
  const server = [60, 59, 'node server.js'];
  for (const parent of ['-zsh', '/bin/zsh -il', 'bash', 'PM2 v5.3.0: God Daemon', 'tmux', '/Applications/Code.app/Contents/MacOS/Electron',
    'node /home/me/.vscode-server/out/server-main.js', '/usr/sbin/cron -f']) {
    assert.strictEqual(leftoverChain(60, tableOf(LAUNCHD, [59, 1, parent], server), unix), null, parent);
  }
});

test('services and programs that are not dev servers are never leftovers', () => {
  const table = tableOf(LAUNCHD, [70, 1, 'node /srv/api.js'], [71, 1, '/opt/homebrew/bin/postgres -D /data']);
  assert.strictEqual(leftoverChain(70, table, { ...unix, isServiceManaged: () => true }), null);
  assert.strictEqual(leftoverChain(71, table, unix), null);
  assert.strictEqual(leftoverChain(999, table, unix), null);
  // A container's first process is not an init that adopts others
  assert.strictEqual(leftoverChain(80, tableOf([1, 0, 'sh -c npm start'], [80, 1, 'node server.js']), unix), null);
  assert.deepStrictEqual(
    leftoverChain(80, tableOf([1, 0, '/sbin/init'], [9, 1, '/usr/lib/systemd/systemd --user'], [80, 9, 'node server.js']), unix), [80]);
});

test('on Windows a leftover points at a parent that is gone or was replaced', () => {
  const win = { isWindows: true };
  const node = '"C:\\Program Files\\nodejs\\node.exe" server.js';
  assert.deepStrictEqual(leftoverChain(90, tableOf([90, 44, node, 1000]), win), [90]);
  assert.deepStrictEqual(leftoverChain(90, tableOf([44, 4, 'chrome.exe', 2000], [90, 44, node, 1000]), win), [90]);
  assert.strictEqual(leftoverChain(90, tableOf([44, 4, 'cmd.exe', 500], [90, 44, node, 1000]), win), null);
});

test('launchCommand finds the command a person typed', () => {
  const table = tableOf(LAUNCHD,
    [10, 1, '-zsh'], [11, 10, 'npm run dev'], [12, 11, 'sh -c vite'], [13, 12, 'node vite.js'],
    [21, 10, 'node /usr/local/lib/node_modules/npm/bin/npm-cli.js run start'],
    [31, 10, 'npm run dev; rm -rf /'], [41, 10, 'python app.py']);
  assert.strictEqual(launchCommand(13, table), 'npm run dev');
  assert.strictEqual(launchCommand(21, table), 'npm run start');
  assert.strictEqual(launchCommand(31, table), null);
  assert.strictEqual(launchCommand(41, table), null);
});

test('restartLine quotes the folder', () => {
  assert.strictEqual(restartLine("/work/it's $HOME", 'npm run dev', false), "cd '/work/it'\\''s $HOME' && npm run dev");
  assert.strictEqual(restartLine('C:\\my work', 'npm run dev', true), 'cd /d "C:\\my work" && npm run dev');
  assert.strictEqual(restartLine('/work', null, false), null);
});

test('AppMap refuses to stop itself, containers, AirPlay and other users’ processes', () => {
  const reason = (o) => blockedReason({ pid: 500, port: 5000, processName: 'node', command: 'node a.js', ...o });
  assert.strictEqual(reason({}), null);
  assert.strictEqual(reason({ command: 'node docker-dashboard.js' }), null);
  assert.match(reason({ isSelf: true }), /AppMap/);
  assert.match(reason({ pid: null }), /another user/);
  assert.match(reason({ pid: 1 }), /operating system/);
  assert.match(reason({ processName: 'com.docke', command: '/Applications/Docker.app/Contents/MacOS/com.docker.backend' }), /publish=5000/);
  assert.match(reason({ processName: 'ControlCe' }), /AirPlay/);
});

const app = (port, pid, extra = {}) => ({
  port, pid, command: `node ${pid}.js`, cwd: `/work/${pid}`, uptimeSec: 10, isDevApp: true, ...extra
});
const conflicts = (...args) => [...findConflicts(...args)];

test('findConflicts reports an app that moved because an older process had its port', () => {
  const moved = app(3001, 2, { hasPortChanged: true, previousPort: 3000 });
  assert.deepStrictEqual(conflicts([app(3000, 1, { uptimeSec: 500 }), moved]), [[3001, 3000]]);
  // The port is free, was taken afterwards, or the move was not a framework's next-port search
  assert.deepStrictEqual(conflicts([moved]), []);
  assert.deepStrictEqual(conflicts([app(3000, 1, { uptimeSec: 2 }), moved]), []);
  assert.deepStrictEqual(conflicts([app(3000, 1), app(8000, 2, { hasPortChanged: true, previousPort: 3000 })]), []);
  assert.deepStrictEqual(conflicts([app(3001, 1), app(3000, 2, { hasPortChanged: true, previousPort: 3001 })]), []);
});

test('findConflicts reports an older copy of the same server', () => {
  const same = { cwd: '/work/shop', command: 'node vite.js' };
  const copies = [app(5173, 1, { ...same, uptimeSec: 900 }), app(5174, 2, same)];
  assert.deepStrictEqual(conflicts(copies), [[5174, 5173]]);
  assert.deepStrictEqual(conflicts([copies[0], app(5174, 2, { ...same, cwd: '/work/other' })]), []);
  // Two workers of one parent belong together
  assert.deepStrictEqual(conflicts(copies, tableOf([9, 8, 'node run.js'], [1, 9, 'x'], [2, 9, 'x'])), []);
  assert.deepStrictEqual(conflicts(copies, tableOf([9, 8, '-zsh'], [1, 9, 'x'], [2, 9, 'x'])), [[5174, 5173]]);
});

test('findConflicts reports an app that is not on the port its command asks for', () => {
  const holder = app(3000, 1, { uptimeSec: 500 });
  const vite = { command: 'node vite --port 3000' };
  assert.deepStrictEqual(conflicts([holder, app(3001, 2, vite), app(24678, 2, vite)]), [[3001, 3000]]);
  assert.deepStrictEqual(conflicts([app(3000, 2, vite), app(24678, 2, vite)]), []);
});

test('ss, ps, cgroup and Windows date output is understood', () => {
  const ss = 'LISTEN 0 2048 0.0.0.0:8000 0.0.0.0:* users:(("gunicorn",pid=11,fd=5),("gunicorn",pid=12,fd=5))\n' +
    'LISTEN 0 128 127.0.0.1:631 0.0.0.0:*';
  assert.deepStrictEqual(parseSsListeners(ss).map(l => [l.port, l.pid]), [[8000, 11], [8000, 12], [631, null]]);
  assert.deepStrictEqual(parseProcessTable('  12   1 npm run dev  \nbad').get(12), { pid: 12, ppid: 1, command: 'npm run dev' });
  assert.strictEqual(parseCimDate('/Date(1700000000000)/'), 1700000000000);
  assert.strictEqual(parseCimDate('2023-11-14T22:13:20.000Z'), 1700000000000);
  assert.strictEqual(parseCimDate(undefined), null);
  assert.strictEqual(isServiceCgroup('0::/system.slice/api.service\n'), true);
  assert.strictEqual(isServiceCgroup('0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-term-12.scope\n'), false);
  assert.strictEqual(isServiceCgroup('0::/user.slice/user@1000.service/app.slice/app-org.kde.konsole@1.service\n'), false);
});
