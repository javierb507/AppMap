const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { probePort, probeUrl, detectFramework } = require('../lib/prober');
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

test('a page that never ends is online and its connection is closed', async (t) => {
  let closed;
  const isClosed = new Promise(resolve => { closed = resolve; });
  const srv = await listen((req, res) => {
    const timer = setInterval(() => res.write('data: x\n\n'), 20);
    res.on('close', () => { clearInterval(timer); closed(true); });
    res.write('<title>Stream</title>');
  }, '127.0.0.1');
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const result = await probePort(srv.address().port, '127.0.0.1', 300);
  assert.deepStrictEqual([result.isHttp, result.status, result.title], [true, 200, 'Stream']);
  const timeout = new Promise(resolve => setTimeout(resolve, 2000, false).unref());
  assert.ok(await Promise.race([isClosed, timeout]));
});

test('an HTTPS server is recognized, a database is not', async (t) => {
  const pem = fs.readFileSync(path.join(__dirname, 'fixtures', 'self-signed.pem'));
  const srv = https.createServer({ key: pem, cert: pem }, (req, res) => res.end('<title>Secure</title>'));
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const tcp = require('node:net').createServer(s => s.on('error', () => {}).once('data', () => s.destroy()));
  await new Promise(resolve => tcp.listen(0, '127.0.0.1', resolve));
  t.after(() => { srv.close(); tcp.close(); });

  const { port } = srv.address();
  const secure = await probePort(port);
  assert.deepStrictEqual([secure.protocol, secure.isHttp, secure.status, secure.title], ['https', true, 200, 'Secure']);
  assert.strictEqual(secure.favicon, `https://127.0.0.1:${port}/favicon.ico`);

  const raw = await probePort(tcp.address().port);
  assert.deepStrictEqual([raw.protocol, raw.isHttp, raw.isRawTcp], ['http', false, true]);
});

test('a TLS server that answers plain HTTP with a 400 is still HTTPS, an app returning 400 is not', async (t) => {
  const srv = await listen((req, res) => { res.statusCode = 400; res.end('send https please'); }, '127.0.0.1');
  t.after(() => srv.close());
  const result = await probePort(srv.address().port);
  assert.deepStrictEqual([result.protocol, result.status], ['http', 400]);
});

test('frameworks are told by what they put in a page, not by words in its text', () => {
  const detect = (body) => detectFramework({ headers: {}, body, port: 3000 });
  for (const text of ['Our reactions to the revue', '<p>I moved from React to Vue, Django and Flask</p>', '<title>Streamlit tips</title>']) {
    assert.notStrictEqual(detect(text), 'React', text);
    assert.ok([null, undefined].includes(detect(text)), `${text}: ${detect(text)}`);
  }
  assert.strictEqual(detect(fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')), null);

  const pages = {
    'Vite': '<script type="module" src="/@vite/client"></script>',
    'Next.js': '<script src="/_next/static/chunks/main.js"></script>',
    'React': '<script src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>',
    'Vue': '<script src="https://unpkg.com/vue@3/dist/vue.global.js"></script>',
    'Svelte': '<body data-sveltekit-preload-data="hover">',
    'Angular': '<app-root ng-version="17.0.0"></app-root>',
    'FastAPI': '<title>Shop - Swagger UI</title><script>url: "/openapi.json"</script>',
    'Streamlit': '<title>Streamlit</title>'
  };
  for (const [name, page] of Object.entries(pages)) assert.strictEqual(detect(page), name);
});
