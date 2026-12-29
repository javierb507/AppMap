const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { Previews, pageUrl, MAX_AGE_MS, MIN_AGE_MS } = require('../lib/previews');
const { PageCamera, browserPaths } = require('../lib/browser');

const page = (more = {}) => ({
  id: 'port_3000', pid: 1, status: 200, hasPage: true, host: '127.0.0.1',
  localUrl: 'http://localhost:3000', customUrl: 'http://localhost:3000', ...more
});

function setup() {
  const taken = [];
  const clock = { time: 1000 };
  const state = { isBroken: false };
  const previews = new Previews({
    now: () => clock.time,
    capture: async (url) => {
      taken.push(url);
      if (state.isBroken) throw new Error('did not load');
      return Buffer.from(`picture ${taken.length}`);
    }
  });
  const ask = async (app, options) => {
    previews.request([app], options);
    while (previews.isRunning) await new Promise(setImmediate);
    return taken.length;
  };
  return { previews, taken, clock, state, ask };
}

test('a picture is reused until it is old, the process restarts or the answer changes', async () => {
  const { clock, ask } = setup();
  assert.strictEqual(await ask(page()), 1);
  assert.strictEqual(await ask(page()), 1);
  assert.strictEqual(await ask(page({ pid: 2 })), 2);
  assert.strictEqual(await ask(page({ pid: 2, status: 500 })), 2, 'too soon after the last one');
  clock.time += MIN_AGE_MS + 1;
  assert.strictEqual(await ask(page({ pid: 2, status: 500 })), 3);
  assert.strictEqual(await ask(page({ pid: 2, status: 500 }), { isForced: true }), 4);
  clock.time += MAX_AGE_MS + 1;
  assert.strictEqual(await ask(page({ pid: 2, status: 500 })), 5);
});

test('apps without a page are never opened', async () => {
  const { ask } = setup();
  assert.strictEqual(await ask(page({ hasPage: false }), { isForced: true }), 0);
});

test('a failed attempt keeps the old picture only for the same process', async () => {
  const { previews, state, ask } = setup();
  await ask(page());
  state.isBroken = true;
  await ask(page(), { isForced: true });
  assert.strictEqual(String(previews.imageOf('port_3000')), 'picture 1');
  await ask(page({ pid: 2 }));
  assert.strictEqual(previews.imageOf('port_3000'), null);
  assert.deepStrictEqual(previews.snapshot(), { port_3000: { pid: 2, triedAt: 1000, takenAt: null } });
  previews.prune([]);
  assert.deepStrictEqual(previews.snapshot(), {});
});

test('the page opened is the saved path, on an address the app listens on', () => {
  const url = (more) => pageUrl(page(more));
  assert.strictEqual(url(), 'http://localhost:3000/');
  assert.strictEqual(url({ customUrl: 'http://localhost:3000/dashboard?x=1' }), 'http://localhost:3000/dashboard?x=1');
  assert.strictEqual(url({ customUrl: 'https://demo.example.com/' }), 'http://localhost:3000/');
  assert.strictEqual(url({ host: '*', isNetworkExposed: true }), 'http://localhost:3000/');
  assert.strictEqual(url({ host: '192.168.1.5', isNetworkExposed: true }), 'http://192.168.1.5:3000/');
});

test('browsers are looked for in the usual places of each system', () => {
  assert.strictEqual(browserPaths('darwin', {}, '/Users/x')[0], '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  assert.ok(browserPaths('win32', { ProgramFiles: 'C:\\Program Files' }).includes('C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'));
  assert.ok(browserPaths('linux', { PATH: '/opt/bin' }).includes('/opt/bin/chromium'));
});

const camera = new PageCamera();
test('the browser takes a picture even if the page opens a dialog', { skip: !camera.isAvailable && 'no browser installed' }, async (t) => {
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<script>alert("hi")</script><h1>Hello</h1>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { camera.close(); server.closeAllConnections(); server.close(); });
  const image = await camera.capture(`http://127.0.0.1:${server.address().port}/`);
  assert.deepStrictEqual([...image.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  await assert.rejects(camera.capture('http://127.0.0.1:1/'));
});
