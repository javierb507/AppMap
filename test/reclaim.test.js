const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort: unusedPort, request, startAppMap } = require('./helpers');

const NEXT_PORT_SERVER = `
const http = require('http');
if (process.env.STUBBORN) process.on('SIGTERM', () => {});
const listen = (port) => http.createServer((q, s) => s.end('hi'))
  .on('error', () => listen(port + 1))
  .listen(port, '127.0.0.1', () => console.log(JSON.stringify({ port, pid: process.pid })));
listen(Number(process.env.START));
`;

// Stands in for npm: each server gets a parent of its own
const LAUNCHER = `
const path = require('path');
require('child_process').spawn(process.execPath, [path.join(__dirname, 'dev.js')], { stdio: 'inherit' })
  .on('exit', () => process.exit());
`;

/** A dev server that tries the next port up when its own is taken, as Vite does. */
function startServer(dir, start, env = {}) {
  const child = spawn(process.execPath, ['launcher.js'], {
    cwd: dir, env: { ...process.env, START: String(start), ...env }, stdio: ['ignore', 'pipe', 'inherit']
  });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.stdout.once('data', (data) => resolve(JSON.parse(data)));
  });
}

test('freeing ports on a running AppMap', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appmap-reclaim-'));
  fs.writeFileSync(path.join(dir, 'dev.js'), NEXT_PORT_SERVER);
  fs.writeFileSync(path.join(dir, 'launcher.js'), LAUNCHER);
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"shop"}');
  const appMap = await startAppMap();
  const running = [];
  const start = async (...args) => {
    const server = await startServer(dir, ...args);
    running.push(server.pid);
    return server;
  };
  t.after(() => {
    for (const pid of running) {
      try { process.kill(pid, 'SIGKILL'); } catch (_) { /* a test already stopped it */ }
    }
    appMap.stop();
  });

  const look = async (port) => (await request(appMap.port, { path: `/api/ports/${port}` })).json;
  const free = (port, body) => request(appMap.port, { method: 'POST', path: `/api/ports/${port}/free`, body });

  await t.test('bad requests are refused', async () => {
    assert.strictEqual((await request(appMap.port, { path: '/api/ports/99999' })).status, 400);
    assert.strictEqual((await free(3000, {})).status, 400);
    assert.strictEqual((await free(3000, { pids: ['1'] })).status, 400);
  });

  await t.test('a free port is reported as free', async () => {
    const port = await unusedPort();
    assert.strictEqual((await look(port)).isFree, true);
    assert.strictEqual((await free(port, { pids: [999999] })).status, 200);
  });

  await t.test('AppMap does not stop itself', async () => {
    const { holders } = await look(appMap.port);
    assert.match(holders[0].blockedReason, /AppMap/);
    const res = await free(appMap.port, { pids: [holders[0].pid], force: true });
    assert.strictEqual(res.json.code, 'BLOCKED');
  });

  await t.test('names the process, needs the right pid, then frees the port', async () => {
    const { pid, port } = await start(await unusedPort());
    const { holders } = await look(port);
    assert.deepStrictEqual(holders.map(h => h.pid), [pid]);

    assert.strictEqual((await free(port, { pids: [999999] })).json.code, 'CHANGED');
    assert.strictEqual((await look(port)).isFree, false);

    assert.deepStrictEqual((await free(port, { pids: [pid] })).json.stopped, [pid]);
    assert.strictEqual((await look(port)).isFree, true);
  });

  await t.test('a process that ignores a polite stop needs force',
    { skip: process.platform === 'win32' && 'Windows always ends it at once' }, async () => {
      const { pid, port } = await start(await unusedPort(), { STUBBORN: '1' });
      assert.strictEqual((await free(port, { pids: [pid] })).json.code, 'STILL_RUNNING');
      assert.strictEqual((await free(port, { pids: [pid], force: true })).status, 200);
      assert.strictEqual((await look(port)).isFree, true);
    });

  await t.test('a second copy that moved up is shown as blocked by the first', async () => {
    const first = await start(await unusedPort());
    await new Promise(r => setTimeout(r, 1100)); // process ages are whole seconds
    const second = await start(first.port);
    assert.ok(second.port > first.port);

    let moved;
    for (let i = 0; i < 60 && !moved?.portConflict; i++) {
      const { apps } = (await request(appMap.port, { method: 'POST', path: '/api/scan' })).json;
      moved = apps.find(a => a.port === second.port);
      if (!moved?.portConflict) await new Promise(r => setTimeout(r, 250));
    }
    assert.strictEqual(moved.portConflict.wantedPort, first.port);
    assert.strictEqual(moved.portConflict.holder.pid, first.pid);
    assert.strictEqual(moved.portConflict.holder.blockedReason, null);
  });
});
