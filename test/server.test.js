const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { PASSCODE, request, startAppMap, freePort } = require('./helpers');

const REMOTE = { Host: '192.168.1.50:10000' };

test('server access and custom apps', async (t) => {
  const app = await startAppMap();
  t.after(() => app.stop());
  const call = (options) => request(app.port, options);

  await t.test('this computer needs no passcode', async () => {
    assert.strictEqual((await call({ path: '/api/health' })).status, 200);
    assert.match((await call()).text, /radarCanvas/);
    assert.strictEqual((await call({ path: '/api/access' })).json.passcode, PASSCODE);
  });

  await t.test('the build shown is the commit, not the start time', async () => {
    const committed = execFileSync('git', ['log', '-1', '--format=%h %cI'], { cwd: __dirname, encoding: 'utf8' }).trim().split(' ');
    const { commitHash, builtAt } = (await call({ path: '/api/health' })).json;
    assert.deepStrictEqual([commitHash, builtAt], [committed[0], new Date(committed[1]).toISOString()]);
  });

  await t.test('other devices see only the passcode page', async () => {
    for (const path of ['/api/apps', '/api/events', '/api/access']) {
      assert.strictEqual((await call({ path, headers: REMOTE })).status, 401, path);
    }
    const kill = await call({ method: 'POST', path: '/api/actions/kill', headers: REMOTE, body: { pid: 999999 } });
    assert.strictEqual(kill.status, 401);

    const page = await call({ headers: REMOTE });
    assert.strictEqual(page.status, 401);
    assert.match(page.text, /id="passcode"/);
    assert.ok(!page.text.includes(PASSCODE));
  });

  await t.test('the passcode signs a device in, without revealing the passcode to it', async () => {
    const wrong = await call({ method: 'POST', path: '/api/access', headers: REMOTE, body: { passcode: 'nope' } });
    assert.strictEqual(wrong.status, 401);

    const right = await call({
      method: 'POST', path: '/api/access', headers: REMOTE, body: { passcode: PASSCODE.toLowerCase() }
    });
    assert.strictEqual(right.status, 200);
    const cookie = right.headers['set-cookie'][0];
    assert.match(cookie, /HttpOnly/);
    assert.ok(!cookie.includes(PASSCODE));

    const headers = { ...REMOTE, Cookie: cookie.split(';')[0] };
    assert.strictEqual((await call({ path: '/api/health', headers })).status, 200);
    assert.strictEqual((await call({ path: '/api/access', headers })).status, 403);
  });

  await t.test('changes requested by other websites are refused', async () => {
    const local = `localhost:${app.port}`;
    const post = (headers) => call({
      method: 'POST', path: '/api/settings', headers: { Host: local, ...headers }, body: { theme: 'dark' }
    });
    assert.strictEqual((await post({ Origin: 'http://evil.example' })).status, 403);
    assert.strictEqual((await post({ Origin: 'http://localhost:3000' })).status, 403);
    assert.strictEqual((await post({ Origin: 'null' })).status, 403);
    assert.strictEqual((await post({ Origin: `http://${local}` })).status, 200);
  });

  await t.test('the favicon proxy only reaches this computer', async () => {
    for (const url of ['http://localhost.evil.example/x', 'http://localhost@evil.example/x', 'nonsense']) {
      const res = await call({ path: `/api/favicon-proxy?url=${encodeURIComponent(url)}` });
      assert.strictEqual(res.status, 400, url);
    }
  });

  await t.test('the favicon proxy lets go of an app that never stops sending', async () => {
    let appClosed;
    const closed = new Promise(resolve => { appClosed = resolve; });
    const endless = http.createServer((req, res) => {
      if (req.url !== '/endless.ico') return res.end();
      const timer = setInterval(() => res.write('x'), 20);
      res.on('close', () => { clearInterval(timer); appClosed(true); });
    });
    await new Promise(resolve => endless.listen(0, '127.0.0.1', resolve));
    try {
      const url = `http://127.0.0.1:${endless.address().port}/endless.ico`;
      const req = http.get({ host: '127.0.0.1', port: app.port, path: `/api/favicon-proxy?url=${encodeURIComponent(url)}` });
      req.on('error', () => {});
      await new Promise(resolve => req.on('response', resolve));
      req.destroy();
      const timeout = new Promise(resolve => setTimeout(resolve, 3000, false).unref());
      assert.ok(await Promise.race([closed, timeout]));
    } finally {
      endless.closeAllConnections();
      endless.close();
    }
  });

  await t.test('previews are given only for known apps, and to signed-in devices', async () => {
    const ask = (body, headers) => call({ method: 'POST', path: '/api/previews', body, headers });
    assert.strictEqual((await ask({ ids: ['port_1'] }, REMOTE)).status, 401);
    assert.strictEqual((await ask({})).status, 400);
    assert.deepStrictEqual((await ask({ ids: ['port_1', 'http://example.com'] })).json.previews, {});
    assert.strictEqual((await call({ path: '/api/previews/port_1' })).status, 404);
  });

  await t.test('custom apps accept a bare hostname, report real status and can be edited and removed', async () => {
    const add = (body) => call({ method: 'POST', path: '/api/apps/manual', body });
    assert.strictEqual((await add({ name: 'bad', port: 1, url: 'not a url' })).status, 400);
    assert.strictEqual((await add({ name: 'bad', port: 1, url: 'javascript:alert(1)' })).status, 400);

    const deadPort = await freePort();
    const { app: entry } = (await add({ name: 'dead', port: deadPort, url: `localhost:${deadPort}/x` })).json;
    assert.strictEqual(entry.url, `http://localhost:${deadPort}/x`);

    const find = async () => (await call({ method: 'POST', path: '/api/scan' })).json.apps.find(a => a.id === entry.id);
    // A scan may already be running with the older list
    const eventually = async (check) => {
      for (let i = 0; i < 120; i++) {
        const found = await find();
        if (check(found)) return found;
        await new Promise(r => setTimeout(r, 250));
      }
      throw new Error('condition not reached');
    };
    const shown = await eventually(Boolean);
    assert.strictEqual(shown.isOnline, false);
    assert.strictEqual(shown.status, null);

    const edited = await call({
      method: 'POST', path: `/api/apps/${deadPort}/meta`,
      body: { title: 'renamed', notes: 'hi', fingerprint: shown.fingerprint }
    });
    assert.strictEqual(edited.status, 200);
    assert.strictEqual((await eventually(a => a.title === 'renamed')).notes, 'hi');

    await call({ method: 'DELETE', path: `/api/apps/manual/${entry.id}` });
    await eventually(a => !a);
  });
});
