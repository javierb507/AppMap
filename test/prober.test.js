const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { probePort, probeUrl } = require('../lib/prober');
const { freePort } = require('./helpers');

function listen(handler, host) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(handler).once('error', reject).listen(0, host, () => resolve(srv));
  });
}

test('an app listening only on IPv6 localhost is online', async (t) => {
  let srv;
  try {
    srv = await listen((req, res) => res.end('<title>Six</title>'), '::1');
  } catch (err) {
    return t.skip(`no IPv6 here (${err.code})`);
  }
  t.after(() => srv.close());
  const { port } = srv.address();
  const result = await probePort(port, '::1');
  assert.ok(result.isOnline);
  assert.strictEqual(result.title, 'Six');
  assert.strictEqual(result.favicon, `http://[::1]:${port}/favicon.ico`);
});

test('a slow app is online, not offline', async (t) => {
  const srv = await listen((req, res) => setTimeout(() => res.end('late'), 400), '127.0.0.1');
  t.after(() => srv.close());
  const result = await probePort(srv.address().port, '127.0.0.1', 50);
  assert.ok(result.isOnline);
  assert.strictEqual(result.statusText, 'Slow to respond');
});

test('probeUrl tells a running service from a stopped one', async (t) => {
  const srv = await listen((req, res) => { res.statusCode = 503; res.end(); }, '127.0.0.1');
  t.after(() => srv.close());
  const up = await probeUrl(`http://127.0.0.1:${srv.address().port}/`);
  assert.deepStrictEqual([up.isOnline, up.status], [true, 503]);
  const down = await probeUrl(`http://127.0.0.1:${await freePort()}/`);
  assert.deepStrictEqual([down.isOnline, down.statusText], [false, 'Not running']);
});
