const test = require('node:test');
const assert = require('node:assert');
const { phoneAddresses, canOpenOnPhone, shareHint } = require('../public/js/phone');

const networkIps = [
  { name: 'en0', address: '192.168.1.42' },
  { name: 'utun3', address: '100.90.1.2' },
  { name: 'docker0', address: '172.17.0.1' }
];

function detected(overrides = {}) {
  const port = overrides.port || 5173;
  return {
    port, host: '*', isLoopbackOnly: false, isOnline: true,
    localUrl: `http://localhost:${port}`, customUrl: `http://localhost:${port}`, ...overrides
  };
}

const urls = (app, context = {}) => phoneAddresses(app, { apps: [app], networkIps, ...context }).addresses.map(a => a.url);

test('offers each network address, without ones that exist only on this computer', () => {
  assert.deepStrictEqual(urls(detected()), ['http://192.168.1.42:5173/', 'http://100.90.1.2:5173/']);
});

test('an app bound to one address is only offered there', () => {
  assert.deepStrictEqual(urls(detected({ host: '192.168.1.42' })), ['http://192.168.1.42:5173/']);
  assert.deepStrictEqual(urls(detected({ host: 'fd00::1' })), ['http://[fd00::1]:5173/']);
});

test('explains why a phone cannot reach an app', () => {
  const local = detected({ host: '127.0.0.1', isLoopbackOnly: true });
  assert.strictEqual(phoneAddresses(local, { apps: [local], networkIps }).problem, 'local-only');
  assert.strictEqual(phoneAddresses(detected(), { networkIps: [] }).problem, 'no-network');
});

test('HTTPS servers and saved paths are kept', () => {
  const app = detected({ localUrl: 'https://localhost:5173', customUrl: 'http://localhost:5173/admin?x=1#top' });
  assert.strictEqual(urls(app)[0], 'https://192.168.1.42:5173/admin?x=1#top');
});

test('a tunnel is used as saved, even for an app that only listens locally', () => {
  const app = detected({ isLoopbackOnly: true, host: '127.0.0.1', customUrl: 'https://demo.ngrok.app/x' });
  assert.deepStrictEqual(urls(app), ['https://demo.ngrok.app/x']);
});

test('the custom host comes first, then the address the dashboard was opened with', () => {
  const settings = { hostMode: 'custom', customHost: 'mac.local' };
  assert.deepStrictEqual(urls(detected(), { settings, pageHost: '100.90.1.2' }).slice(0, 3),
    ['http://mac.local:5173/', 'http://100.90.1.2:5173/', 'http://192.168.1.42:5173/']);
  assert.strictEqual(urls(detected(), { settings: { hostMode: 'custom', customHost: 'not a host' } })[0],
    'http://192.168.1.42:5173/');
});

test('a custom app follows the server that listens on its port', () => {
  const manual = detected({ isManual: true, host: '127.0.0.1', isLoopbackOnly: true, customUrl: 'http://localhost:5173/docs' });
  assert.strictEqual(urls(manual, { apps: [manual, detected()] })[0], 'http://192.168.1.42:5173/docs');
  const local = detected({ host: '127.0.0.1', isLoopbackOnly: true });
  assert.strictEqual(phoneAddresses(manual, { apps: [manual, local], networkIps }).problem, 'local-only');
});

test('databases and stopped apps get no phone button', () => {
  assert.strictEqual(canOpenOnPhone(detected()), true);
  assert.strictEqual(canOpenOnPhone(detected({ isRawTcp: true })), false);
  assert.strictEqual(canOpenOnPhone(detected({ isOnline: false })), false);
});

test('the restart hint matches the framework', () => {
  assert.strictEqual(shareHint({ framework: 'Vite', port: 5173 }), 'npm run dev -- --host');
  assert.strictEqual(shareHint({ framework: 'Django', port: 8000 }), 'python manage.py runserver 0.0.0.0:8000');
  assert.strictEqual(shareHint({ command: 'node server.js', port: 3000 }), null);
});
