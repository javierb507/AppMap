const test = require('node:test');
const assert = require('node:assert');
const { tempDataFile } = require('./helpers');

process.env.APPMAP_DATA_FILE = tempDataFile();
const platform = require('../lib/platform');
const scanner = require('../lib/scanner');
const { runsTool } = require('../lib/identity');

/** Asks through probeOnce and says whether the app was really contacted. */
async function asks(key, result, options = {}) {
  let asked = false;
  await scanner.probeOnce(key, async () => { asked = true; return result; }, options);
  return asked;
}

test('apps are asked again only when somebody could notice', async (t) => {
  let now = 1e12;
  t.mock.method(Date, 'now', () => now);
  const ok = { isHttp: true, status: 200 };
  const starting = { isHttp: false, isOnline: true, status: null };
  const closed = { isWatched: false };

  assert.ok(await asks('ok', ok));
  assert.ok(await asks('starting', starting));
  now += 4000;
  assert.ok(!await asks('ok', ok), 'a good answer is reused');
  assert.ok(await asks('starting', starting), 'an app that is starting is retried');
  assert.ok(await asks('ok', ok, { isForced: true }), 'Rescan always asks');

  now += 31000;
  assert.ok(!await asks('ok', ok, closed), 'nobody is looking');
  assert.ok(await asks('starting', starting, closed));
  assert.ok(await asks('ok', ok), 'a dashboard is open again');

  assert.ok(await asks('remote', starting, { isRemote: true }));
  now += 4000;
  assert.ok(!await asks('remote', starting, { isRemote: true }));
});

test('an app on localhost and on the network is shown as reachable from the network', async (t) => {
  const listener = (port, host) => ({ port, host, pid: process.pid, command: 'node' });
  t.mock.method(platform, 'listListeners', () => [
    listener(1, '127.0.0.1'), listener(1, '192.168.1.5'),
    listener(2, '::1'), listener(2, '*'),
    listener(3, '127.0.0.1'), listener(3, '::1')
  ]);
  const apps = await scanner.scan(10000);
  const shown = Object.fromEntries(apps.map(a => [a.port, [a.host, a.isLoopbackOnly]]));
  assert.deepStrictEqual(shown, { 1: ['192.168.1.5', false], 2: ['*', false], 3: ['127.0.0.1', true] });
});

test('a tool is recognized as a program, not inside other names', () => {
  for (const command of ['node /work/shop/node_modules/vite/bin/vite.js', 'node /w/node_modules/.bin/vite --port 3000',
    'node C:\\w\\node_modules\\vite\\bin\\vite.js', 'vite']) {
    assert.strictEqual(scanner.inferFrameworkFromCommand(command), 'Vite', command);
  }
  assert.strictEqual(scanner.inferFrameworkFromCommand('next-server (v15.1.0)'), 'Next.js');
  assert.strictEqual(scanner.inferFrameworkFromCommand('python manage.py runserver'), 'Django');
  assert.strictEqual(scanner.inferFrameworkFromCommand('/usr/bin/python3 -m uvicorn main:app'), 'FastAPI');
  assert.strictEqual(scanner.inferFrameworkFromCommand('node /work/invite-next/server.js'), 'Node Server');
  assert.ok(!runsTool('node /work/nextcloud/context.js', 'next'));
});
